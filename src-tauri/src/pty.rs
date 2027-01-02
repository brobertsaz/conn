//! Real terminals: one pseudo-terminal per tab.
use crate::{hooks::{settings, Hooks}, Owned};
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde_json::json;
use std::{collections::HashMap, io::{Read, Write}, path::PathBuf, process::{Command, Stdio}, sync::{Mutex, OnceLock}};
use tauri::{ipc::{Channel, InvokeResponseBody}, AppHandle, Emitter, Manager, State};

struct Pty {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
}

#[derive(Default)]
pub struct Ptys(Mutex<HashMap<u32, Pty>>);

type Res<T = ()> = Result<T, String>;
fn err(e: impl std::fmt::Display) -> String { e.to_string() }

fn shell() -> String {
    std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into())
}

fn home() -> PathBuf {
    std::env::home_dir().unwrap_or_else(|| "/".into())
}

/// Apps opened from Finder get almost no environment, so borrow the login shell's.
fn login_env() -> &'static HashMap<String, String> {
    static ENV: OnceLock<HashMap<String, String>> = OnceLock::new();
    ENV.get_or_init(|| {
        let mut env: HashMap<_, _> = std::env::vars().collect();
        const MARK: &str = "__CONN_ENV__";
        let out = Command::new(shell()).args(["-ilc", &format!("printf {MARK}; /usr/bin/env -0")])
            .current_dir(home()).stdin(Stdio::null()).stderr(Stdio::null()).output();
        if let Ok(out) = out {
            let text = String::from_utf8_lossy(&out.stdout);
            if let Some((_, vars)) = text.split_once(MARK) {
                env.extend(vars.split('\0').filter_map(|v| v.split_once('=')).map(|(k, v)| (k.into(), v.into())));
            }
        }
        env
    })
}

fn find_claude() -> Res<PathBuf> {
    let path = login_env().get("PATH").cloned().unwrap_or_default();
    std::env::split_paths(&path).chain([home().join(".local/bin")])
        .map(|d| d.join("claude")).find(|p| p.is_file())
        .ok_or_else(|| "Claude Code isn't installed, or isn't on your PATH.".into())
}

fn spawn(app: AppHandle, id: u32, mut cmd: CommandBuilder, cols: u16, rows: u16, out: Channel<InvokeResponseBody>) -> Res {
    cmd.env_clear();
    for (k, v) in login_env() { cmd.env(k, v); }
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    cmd.env("TERM_PROGRAM", "Conn");
    if !login_env().contains_key("LANG") { cmd.env("LANG", "en_US.UTF-8"); }
    let hooks = app.state::<Hooks>();
    cmd.env("CONN_TOKEN", &hooks.token);
    cmd.env("CONN_AGENT", id.to_string());

    let pair = native_pty_system().openpty(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 }).map_err(err)?;
    let mut child = pair.slave.spawn_command(cmd).map_err(err)?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().map_err(err)?;
    let writer = pair.master.take_writer().map_err(err)?;
    app.state::<Ptys>().0.lock().unwrap().insert(id, Pty { master: pair.master, writer, killer: child.clone_killer() });
    std::thread::spawn(move || {
        // shortcut: no flow control, so a runaway `yes` can outrun the screen; add acks if that bites.
        let mut buf = vec![0; 64 << 10];
        while let Ok(n @ 1..) = reader.read(&mut buf) {
            if out.send(InvokeResponseBody::Raw(buf[..n].to_vec())).is_err() { break; }
        }
        let code = child.wait().map_or(1, |s| s.exit_code());
        app.state::<Ptys>().0.lock().unwrap().remove(&id);
        let _ = app.emit("exit", json!({ "agent": id, "code": code }));
    });
    Ok(())
}

#[tauri::command(async)]
pub fn open_shell(app: AppHandle, id: u32, cols: u16, rows: u16, out: Channel<InvokeResponseBody>) -> Res {
    let mut cmd = CommandBuilder::new(shell());
    cmd.arg("-l");
    cmd.cwd(home());
    spawn(app, id, cmd, cols, rows, out)
}

#[tauri::command(async)]
pub fn launch_agent(app: AppHandle, id: u32, folder: String, task: String, asks: bool, cols: u16, rows: u16, out: Channel<InvokeResponseBody>) -> Res {
    let dir = match folder.strip_prefix('~') {
        Some(rest) => home().join(rest.trim_start_matches('/')),
        None => PathBuf::from(&folder),
    };
    if !dir.is_dir() { return Err(format!("There's no folder at {folder}")); }
    let data = app.path().app_data_dir().map_err(err)?;
    std::fs::create_dir_all(&data).map_err(err)?;
    let file = data.join("hooks.json");
    std::fs::write(&file, settings(app.state::<Hooks>().port).to_string()).map_err(err)?;

    let session = uuid::Uuid::new_v4().to_string();
    app.state::<Owned>().0.lock().unwrap().insert(session.clone());
    let mut cmd = CommandBuilder::new(find_claude()?);
    cmd.arg("--settings");
    cmd.arg(file);
    cmd.args(["--session-id", &session]);
    // Overrides a default of auto mode, which decides by itself and so never asks.
    if asks { cmd.args(["--permission-mode", "default"]); }
    if !task.trim().is_empty() { cmd.args(["--", task.trim()]); }
    cmd.cwd(dir);
    spawn(app, id, cmd, cols, rows, out)
}

#[tauri::command]
pub fn pty_write(ptys: State<Ptys>, id: u32, data: String) -> Res {
    match ptys.0.lock().unwrap().get_mut(&id) {
        Some(p) => p.writer.write_all(data.as_bytes()).map_err(err),
        None => Ok(()),
    }
}

#[tauri::command]
pub fn pty_resize(ptys: State<Ptys>, id: u32, cols: u16, rows: u16) -> Res {
    match ptys.0.lock().unwrap().get(&id) {
        Some(p) => p.master.resize(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 }).map_err(err),
        None => Ok(()),
    }
}

#[tauri::command]
pub fn pty_close(ptys: State<Ptys>, id: u32) {
    if let Some(mut p) = ptys.0.lock().unwrap().remove(&id) { let _ = p.killer.kill(); }
}
