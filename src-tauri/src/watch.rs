//! Watches Claude Code sessions started anywhere else by reading the ends of their transcripts.
//! The transcript format is undocumented, so anything unfamiliar is skipped.
use crate::{event::{ran, slim, tests_failed}, Owned};
use serde_json::{json, Value};
use std::{collections::HashMap, fs::File, io::{Read, Seek, SeekFrom}, path::{Path, PathBuf}, time::{Duration, SystemTime}};
use tauri::{AppHandle, Emitter, Manager};

const QUIET: Duration = Duration::from_secs(600);
// Transcripts are mostly bookkeeping, so it takes a few megabytes to reach back a few messages.
const BACKLOG: u64 = 4 << 20;
const LONGEST: usize = 6000;

#[derive(Default)]
struct Tail { at: u64, name: String }

pub fn start(app: AppHandle) {
    let root = std::env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from)
        .or_else(|| Some(std::env::home_dir()?.join(".claude"))).unwrap_or_default().join("projects");
    std::thread::spawn(move || {
        let mut tails: HashMap<String, Tail> = HashMap::new();
        loop {
            let live = recent(&root);
            tails.retain(|id, _| {
                let keep = live.iter().any(|(i, _)| i == id) && !owned(&app, id);
                if !keep { let _ = app.emit("gone", id); }
                keep
            });
            for (id, path) in live {
                if owned(&app, &id) { continue; }
                let replay = !tails.contains_key(&id);
                let t = tails.entry(id.clone()).or_default();
                let Ok(text) = more(&path, t, replay) else { continue };
                let (mut events, mut folder) = (vec![], None);
                for line in text.lines() { parse(line, &mut events, &mut folder, &mut t.name); }
                if replay || !events.is_empty() {
                    let _ = app.emit("seen", json!({ "session": id, "replay": replay, "name": t.name, "folder": folder, "events": events }));
                }
            }
            std::thread::sleep(Duration::from_secs(2));
        }
    });
}

fn owned(app: &AppHandle, id: &str) -> bool { app.state::<Owned>().0.lock().unwrap().contains(id) }

fn recent(root: &Path) -> Vec<(String, PathBuf)> {
    let list = |p: &Path| std::fs::read_dir(p).into_iter().flatten().flatten();
    list(root).flat_map(|d| list(&d.path())).filter_map(|f| {
        let p = f.path();
        if p.extension()? != "jsonl" { return None; }
        let age = SystemTime::now().duration_since(f.metadata().ok()?.modified().ok()?).unwrap_or_default();
        (age < QUIET).then(|| Some((p.file_stem()?.to_str()?.to_string(), p.clone())))?
    }).collect()
}

/// Reads whole new lines only; a half-written line waits for the next pass.
fn more(path: &Path, t: &mut Tail, first: bool) -> std::io::Result<String> {
    let mut f = File::open(path)?;
    let len = f.metadata()?.len();
    if len < t.at { t.at = 0; }
    let skip = first && len > BACKLOG;
    if skip { t.at = len - BACKLOG; }
    f.seek(SeekFrom::Start(t.at))?;
    let mut buf = vec![];
    f.take(len - t.at).read_to_end(&mut buf)?;
    let Some(end) = buf.iter().rposition(|&b| b == b'\n') else { return Ok(String::new()) };
    t.at += end as u64 + 1;
    let start = if skip { buf.iter().position(|&b| b == b'\n').unwrap_or(0) + 1 } else { 0 };
    Ok(String::from_utf8_lossy(&buf[start.min(end + 1)..=end]).into_owned())
}

fn parse(line: &str, out: &mut Vec<Value>, folder: &mut Option<String>, name: &mut String) {
    let Ok(d) = serde_json::from_str::<Value>(line) else { return };
    if d["isSidechain"] == true || d["isMeta"] == true || d["isCompactSummary"] == true { return; }
    if let Some(c) = d["cwd"].as_str() { *folder = Some(c.into()); }
    let content = &d["message"]["content"];
    let blocks = content.as_array().map(Vec::as_slice).unwrap_or_default();
    match d["type"].as_str() {
        Some("custom-title") => *name = d["customTitle"].as_str().unwrap_or_default().into(),
        Some("user") => {
            let mut text = content.as_str();
            for b in blocks {
                match b["type"].as_str() {
                    Some("tool_result") => {
                        let kind = if b["is_error"] == true { "PostToolUseFailure" } else { "PostToolUse" };
                        out.push(json!({ "kind": kind, "use": b["tool_use_id"], "ran": b["is_error"] != true || ran(&b["content"]), "failed": tests_failed(&d["toolUseResult"]).or(tests_failed(&b["content"])) }));
                    }
                    Some("text") => text = text.or(b["text"].as_str()),
                    _ => {}
                }
            }
            // Text that opens with a tag was added by Claude Code, not typed.
            if let Some(t) = text.filter(|t| !t.trim_start().starts_with('<')) {
                let kind = if t.starts_with("[Request interrupted") { "Interrupt" } else { "UserPromptSubmit" };
                out.push(json!({ "kind": kind, "prompt": clip(t) }));
            }
        }
        Some("assistant") => {
            for b in blocks {
                match b["type"].as_str() {
                    Some("tool_use") => out.push(json!({ "kind": "PreToolUse", "use": b["id"], "tool": b["name"], "input": slim(&b["input"]) })),
                    Some("text") => out.push(json!({ "kind": "Said", "text": clip(b["text"].as_str().unwrap_or_default()) })),
                    _ => {}
                }
            }
            if d["message"]["stop_reason"] == "end_turn" { out.push(json!({ "kind": "Stop" })); }
        }
        // A message typed while Claude was still working.
        Some("attachment") if d["attachment"]["type"] == "queued_command" && d["attachment"]["origin"]["kind"] == "human" => {
            let p = &d["attachment"]["prompt"];
            let text = p.as_str().or_else(|| p.as_array()?.iter().find_map(|b| b["text"].as_str()));
            if let Some(t) = text { out.push(json!({ "kind": "Asked", "prompt": clip(t) })); }
        }
        _ => {}
    }
}

fn clip(s: &str) -> String {
    let mut out: String = s.chars().take(LONGEST).collect();
    if out.len() < s.len() { out.push('…'); }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn kinds(line: Value) -> Vec<String> {
        let mut out = vec![];
        parse(&line.to_string(), &mut out, &mut None, &mut String::new());
        out.iter().map(|e| e["kind"].as_str().unwrap().into()).collect()
    }

    #[test]
    fn understands_a_turn() {
        assert_eq!(kinds(json!({"type":"user","message":{"content":"fix it"}})), ["UserPromptSubmit"]);
        assert_eq!(kinds(json!({"type":"assistant","message":{"stop_reason":"tool_use","content":[{"type":"tool_use","id":"1","name":"Read","input":{}}]}})), ["PreToolUse"]);
        assert_eq!(kinds(json!({"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"1","is_error":true}]}})), ["PostToolUseFailure"]);
        assert_eq!(kinds(json!({"type":"assistant","message":{"stop_reason":"end_turn","content":[]}})), ["Stop"]);
    }

    #[test]
    fn follows_the_conversation() {
        assert_eq!(kinds(json!({"type":"assistant","message":{"stop_reason":"end_turn","content":[{"type":"text","text":"done"}]}})), ["Said", "Stop"]);
        let queued = |by: &str| kinds(json!({"type":"attachment","attachment":{"type":"queued_command","prompt":"why?","origin":{"kind":by}}}));
        assert_eq!(queued("human"), ["Asked"]);
        assert!(queued("task-notification").is_empty());
    }

    #[test]
    fn skips_subagents_injected_text_and_junk() {
        assert!(kinds(json!({"type":"user","isSidechain":true,"message":{"content":"x"}})).is_empty());
        assert!(kinds(json!({"type":"user","message":{"content":"<system-reminder>x"}})).is_empty());
        assert!(kinds(json!({"type":"something-new"})).is_empty());
        parse("{half", &mut vec![], &mut None, &mut String::new());
    }

    #[test]
    fn waits_for_half_written_lines() {
        let p = std::env::temp_dir().join(format!("conn-{}.jsonl", uuid::Uuid::new_v4()));
        let mut f = File::create(&p).unwrap();
        let mut t = Tail::default();
        write!(f, "one\ntw").unwrap();
        assert_eq!(more(&p, &mut t, true).unwrap(), "one\n");
        write!(f, "o\n").unwrap();
        assert_eq!(more(&p, &mut t, false).unwrap(), "two\n");
        assert_eq!(more(&p, &mut t, false).unwrap(), "");
        std::fs::remove_file(p).unwrap();
    }
}
