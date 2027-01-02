//! A loopback HTTP server that Claude Code's hooks post to.
//! Written on a plain socket because a permission request is held open until someone answers,
//! and we must notice when Claude hangs up because it was answered in the terminal instead.
use crate::{event::{ran, slim, tests_failed}, Owned};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, ErrorKind, Read, Write},
    net::{TcpListener, TcpStream},
    sync::{atomic::{AtomicU32, Ordering}, mpsc, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};

const MAX_BODY: usize = 32 << 20;

pub struct Hooks {
    pub port: u16,
    pub token: String,
    pending: Mutex<HashMap<u32, mpsc::Sender<bool>>>,
    next: AtomicU32,
}

pub fn start(app: &AppHandle) -> std::io::Result<()> {
    let server = TcpListener::bind(("127.0.0.1", 0))?;
    app.manage(Hooks {
        port: server.local_addr()?.port(),
        token: uuid::Uuid::new_v4().to_string(),
        pending: Mutex::default(),
        next: AtomicU32::new(1),
    });
    let app = app.clone();
    std::thread::spawn(move || {
        for s in server.incoming().flatten() {
            let app = app.clone();
            std::thread::spawn(move || {
                let _ = handle(&app, s);
            });
        }
    });
    Ok(())
}

/// Settings passed to `claude --settings`. They apply to that one session only.
pub fn settings(port: u16) -> Value {
    let hook = |timeout: u32| {
        json!([{ "hooks": [{
            "type": "http", "url": format!("http://127.0.0.1:{port}/"), "timeout": timeout,
            "headers": { "Authorization": "$CONN_TOKEN", "X-Conn-Agent": "$CONN_AGENT" },
            "allowedEnvVars": ["CONN_TOKEN", "CONN_AGENT"]
        }]}])
    };
    let mut h = serde_json::Map::new();
    for e in ["UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure", "Stop", "StopFailure", "Interrupt", "SessionEnd"] {
        h.insert(e.into(), hook(5));
    }
    h.insert("PermissionRequest".into(), hook(86400));
    json!({ "hooks": h })
}

struct Request { token: String, agent: u32, body: Value }

fn read(s: &TcpStream) -> std::io::Result<Request> {
    let bad = || std::io::Error::from(ErrorKind::InvalidData);
    let mut r = BufReader::new(s);
    let (mut len, mut token, mut agent) = (0, String::new(), 0);
    let mut head = (&mut r).take(64 << 10);
    let mut line = String::new();
    head.read_line(&mut line)?;
    loop {
        line.clear();
        if head.read_line(&mut line)? == 0 { return Err(bad()); }
        let Some((k, v)) = line.trim().split_once(':') else { break };
        let v = v.trim();
        match k.to_ascii_lowercase().as_str() {
            "content-length" => len = v.parse().map_err(|_| bad())?,
            "authorization" => token = v.into(),
            "x-conn-agent" => agent = v.parse().map_err(|_| bad())?,
            _ => {}
        }
    }
    if len > MAX_BODY { return Err(bad()); }
    let mut body = vec![0; len];
    r.read_exact(&mut body)?;
    Ok(Request { token, agent, body: serde_json::from_slice(&body).map_err(|_| bad())? })
}

fn reply(mut s: &TcpStream, status: &str, body: &str) -> std::io::Result<()> {
    write!(s, "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())
}

fn handle(app: &AppHandle, s: TcpStream) -> std::io::Result<()> {
    s.set_read_timeout(Some(Duration::from_secs(5)))?;
    let hooks = app.state::<Hooks>();
    let Request { token, agent, body } = read(&s)?;
    if token != hooks.token {
        return reply(&s, "403 Forbidden", "");
    }
    let text = |k: &str| body[k].as_str().unwrap_or_default().to_string();
    let (kind, tool) = (text("hook_event_name"), text("tool_name"));
    // /clear starts a new session id, so keep claiming whatever id this agent reports.
    app.state::<Owned>().0.lock().unwrap().insert(text("session_id"));
    let mut ev = json!({
        "agent": agent, "kind": kind, "tool": tool, "input": slim(&body["tool_input"]), "failed": tests_failed(&body["tool_response"]),
        "ran": kind != "PostToolUseFailure" || ran(&body["error"]),
        "sub": body["agent_id"].is_string(),
        "prompt": text("prompt").chars().take(400).collect::<String>(),
    });
    // These need an answer typed in the terminal, not a yes or no from us.
    let asks = tool == "AskUserQuestion" || tool == "ExitPlanMode";
    if kind != "PermissionRequest" || asks {
        let _ = app.emit("hook", ev);
        return reply(&s, "200 OK", "");
    }

    let id = hooks.next.fetch_add(1, Ordering::Relaxed);
    let (tx, rx) = mpsc::channel();
    hooks.pending.lock().unwrap().insert(id, tx);
    // Tools with no field we know how to show still get shown in full.
    if ev["input"].as_object().is_some_and(|o| o.is_empty()) {
        ev["input"]["description"] = body["tool_input"].to_string().chars().take(4000).collect::<String>().into();
    }
    ev["request"] = id.into();
    let _ = app.emit("hook", ev);
    let answer = wait(&s, &rx);
    hooks.pending.lock().unwrap().remove(&id);
    let _ = app.emit("answered", json!({ "agent": agent, "request": id }));
    let decision = match answer {
        Some(true) => json!({ "behavior": "allow" }),
        Some(false) => json!({ "behavior": "deny", "message": "Denied from Conn by the user." }),
        None => return Ok(()),
    };
    reply(&s, "200 OK", &json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": decision } }).to_string())
}

/// Waits for an answer from the window, or None if Claude closes the connection first.
fn wait(s: &TcpStream, rx: &mpsc::Receiver<bool>) -> Option<bool> {
    s.set_nonblocking(true).ok()?;
    let answer = loop {
        match rx.recv_timeout(Duration::from_millis(200)) {
            Ok(a) => break a,
            Err(mpsc::RecvTimeoutError::Disconnected) => return None,
            Err(_) => match s.peek(&mut [0]) {
                Err(e) if e.kind() == ErrorKind::WouldBlock => {}
                _ => return None,
            },
        }
    };
    s.set_nonblocking(false).ok()?;
    Some(answer)
}

#[tauri::command]
pub fn answer(hooks: tauri::State<Hooks>, request: u32, allow: bool) -> bool {
    hooks.pending.lock().unwrap().remove(&request).is_some_and(|tx| tx.send(allow).is_ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pair() -> (TcpStream, TcpStream) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let c = TcpStream::connect(l.local_addr().unwrap()).unwrap();
        (c, l.accept().unwrap().0)
    }

    #[test]
    fn reads_a_hook_post() {
        let (mut c, s) = pair();
        write!(c, "POST / HTTP/1.1\r\nauthorization: t\r\nX-Conn-Agent: 7\r\nContent-Length: 7\r\n\r\n{{\"a\":1}}").unwrap();
        let r = read(&s).unwrap();
        assert_eq!((r.token.as_str(), r.agent, &r.body["a"]), ("t", 7, &json!(1)));
    }

    #[test]
    fn refuses_an_oversized_body() {
        let (mut c, s) = pair();
        write!(c, "POST / HTTP/1.1\r\nContent-Length: 99999999999\r\n\r\n").unwrap();
        assert!(read(&s).is_err());
    }

    #[test]
    fn a_hang_up_is_not_an_approval() {
        let (c, s) = pair();
        let (_tx, rx) = mpsc::channel();
        drop(c);
        assert_eq!(wait(&s, &rx), None);
    }

    #[test]
    fn passes_the_answer_back() {
        let (_c, s) = pair();
        let (tx, rx) = mpsc::channel();
        tx.send(false).unwrap();
        assert_eq!(wait(&s, &rx), Some(false));
    }
}
