//! Trims tool inputs to what the screen shows, so whole files never cross into the web view.
use serde_json::{json, Map, Value};

const KEEP: [&str; 9] = ["file_path", "command", "description", "pattern", "url", "query", "status", "taskId", "subject"];

pub fn slim(input: &Value) -> Value {
    let mut out = Map::new();
    for k in KEEP {
        if let Some(Value::String(s)) = input.get(k) {
            out.insert(k.into(), s.chars().take(4000).collect::<String>().into());
            if s.chars().count() > 4000 {
                out.insert("cut".into(), true.into());
            }
        }
    }
    let lines = |k: &str| input.get(k).and_then(Value::as_str).map_or(0, |s| s.lines().count());
    let (added, removed) = (lines("new_string") + lines("content"), lines("old_string"));
    if added + removed > 0 {
        out.insert("added".into(), added.into());
        out.insert("removed".into(), removed.into());
    }
    // Plan tools differ in name but agree on a list of steps with a status.
    if let Some(list) = input.get("todos").or(input.get("items")).and_then(Value::as_array) {
        let done = list.iter().filter(|t| t["status"] == "completed").count();
        out.insert("plan".into(), json!([done, list.len()]));
    }
    Value::Object(out)
}

/// Whether a command's output reports failing tests, or None if it has no totals.
/// The exit code alone is not enough: `npm test; echo done` succeeds even when the tests fail.
pub fn tests_failed(result: &Value) -> Option<bool> {
    // Undocumented, so only a bonus: Claude Code's own note that a command hid a failure.
    if result["hiddenRunFailure"] == "tests" { return Some(true); }
    let mut verdict = None;
    let texts = match result {
        Value::String(s) => vec![s.as_str()],
        Value::Array(a) => a.iter().filter_map(|b| b["text"].as_str()).collect(),
        _ => ["stdout", "stderr"].iter().filter_map(|k| result[k].as_str()).collect(),
    };
    for line in texts.iter().flat_map(|t| t.lines()) {
        if let Some(n) = failures(&plain(line)) { verdict = Some(verdict == Some(true) || n > 0); }
    }
    verdict
}

/// Whether a failed command ran at all. One that was refused permission has no exit code, and proves nothing about the tests.
pub fn ran(error: &Value) -> bool {
    let text = error.as_str().or_else(|| error.as_array()?.iter().find_map(|b| b["text"].as_str()));
    text.is_some_and(|t| t.trim_start().starts_with("Exit code"))
}

/// Reads a totals line such as "# fail 1", "Tests: 1 failed, 2 passed" or "3 examples, 0 failures".
fn failures(line: &str) -> Option<u64> {
    let w: Vec<&str> = line.split_whitespace().collect();
    if let ["#" | "\u{2139}", "fail", n] = w[..] { return n.parse().ok(); }
    w.windows(2).enumerate().find_map(|(i, p)| {
        let n = p[0].parse().ok()?;
        let word = p[1].trim_end_matches([',', ';', '.']);
        if !["failed", "failure", "failures", "failing"].contains(&word) { return None; }
        // A test called "handles 3 failed logins" is not a total.
        let starts = i == 0 || ["Tests", "Files", "|"].contains(&w[i - 1]) || w[i - 1].ends_with([',', ';', ':', '=']);
        let ends = word != p[1] || w.get(i + 2).is_none_or(|x| ["|", "in"].contains(x) || x.starts_with(['(', '=']));
        (starts && ends).then_some(n)
    })
}

/// Drops terminal colour codes.
fn plain(s: &str) -> String {
    let mut out = String::new();
    let mut it = s.chars();
    while let Some(c) = it.next() {
        if c == '\u{1b}' { it.by_ref().find(|c| c.is_ascii_alphabetic()); } else { out.push(c); }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drops_file_contents_but_counts_lines() {
        let s = slim(&json!({"file_path":"/a.ts","old_string":"secret","new_string":"x\ny"}));
        assert_eq!(s, json!({"file_path":"/a.ts","added":2,"removed":1}));
    }

    #[test]
    fn reads_test_totals() {
        let t = |s: &str| tests_failed(&json!({ "stdout": s, "stderr": "" }));
        for s in ["# pass 1\n# fail 1\nexit=1", "\u{2139} fail 2", "Tests:       1 failed, 2 passed, 3 total", " Tests  1 failed | 2 passed (3)",
            "==== 1 failed, 2 passed in 0.10s ====", "3 examples, 1 failure", "  1 failing", "test result: FAILED. 9 passed; 1 failed; 0 ignored",
            "\u{1b}[31m3 examples, 1 failure\u{1b}[0m", "1 failed; 0 ignored\n0 failed; 0 ignored"] {
            assert_eq!(t(s), Some(true), "{s}");
        }
        for s in ["# fail 0", "3 examples, 0 failures", "test result: ok. 10 passed; 0 failed; 0 ignored"] { assert_eq!(t(s), Some(false), "{s}"); }
        for s in ["", "ok 1 - handles 3 failed logins", "retry after 2 failed"] { assert_eq!(t(s), None, "{s}"); }
        assert_eq!(tests_failed(&json!([{"type":"text","text":"# fail 1"}])), Some(true));
        assert_eq!(tests_failed(&json!({"hiddenRunFailure":"tests"})), Some(true));
    }

    #[test]
    fn a_refused_command_did_not_run() {
        assert!(ran(&json!("Exit code 1\n# fail 1")) && ran(&json!([{"type":"text","text":"Exit code 1"}])));
        assert!(!ran(&json!("Permission for this action was denied.")) && !ran(&Value::Null));
    }

    #[test]
    fn reads_plan_progress() {
        let s = slim(&json!({"todos":[{"status":"completed"},{"status":"pending"}]}));
        assert_eq!(s["plan"], json!([1, 2]));
    }
}
