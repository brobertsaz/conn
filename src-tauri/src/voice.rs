//! Speaks through the Mac's own `say`, which can use every installed voice. Web pages only see some of them.
//! shortcut: macOS only, so there are no voices elsewhere. Add a speech crate if Conn ships on Linux or Windows.
use std::{io::Write, process::{Child, Command, Stdio}, sync::{atomic::{AtomicU32, Ordering}, mpsc, Mutex, OnceLock}, time::Duration};

static TALKING: Mutex<Option<Child>> = Mutex::new(None);
static TURN: AtomicU32 = AtomicU32::new(0);

/// English voices, because everything Conn says is English. Downloaded, better ones come first.
#[tauri::command(async)]
pub fn voices() -> Vec<String> {
    let out = Command::new("/usr/bin/say").args(["-v", "?"]).output().map(|o| o.stdout).unwrap_or_default();
    parse(&String::from_utf8_lossy(&out))
}

fn parse(list: &str) -> Vec<String> {
    let mut v: Vec<String> = list.lines().filter_map(|l| {
        let (name, locale) = l.split_once(" # ")?.0.trim_end().rsplit_once(char::is_whitespace)?;
        locale.starts_with("en_").then(|| name.trim().to_string())
    }).collect();
    v.sort_by_key(|n| (!(n.contains("(Premium)") || n.contains("(Enhanced)")), n.clone()));
    v.dedup();
    v
}

/// Phrases wait their turn, unless `now` is set: then whatever is being said stops and the queue is dropped.
#[tauri::command(async)]
pub fn speak(text: String, voice: String, now: bool) {
    static QUEUE: OnceLock<Mutex<mpsc::Sender<(u32, String, String)>>> = OnceLock::new();
    let queue = QUEUE.get_or_init(|| {
        let (tx, rx) = mpsc::channel::<(u32, String, String)>();
        std::thread::spawn(move || for (turn, text, voice) in rx { say(turn, &text, &voice); });
        Mutex::new(tx)
    });
    if now {
        TURN.fetch_add(1, Ordering::SeqCst);
        if let Some(c) = TALKING.lock().unwrap().as_mut() { let _ = c.kill(); }
    }
    if !text.is_empty() { let _ = queue.lock().unwrap().send((TURN.load(Ordering::SeqCst), text, voice)); }
}

/// Says one phrase and waits for it to end. `say` uses the Mac's own voice if this one has been removed.
fn say(turn: u32, text: &str, voice: &str) {
    {
        let mut talking = TALKING.lock().unwrap();
        if turn != TURN.load(Ordering::SeqCst) { return; }
        let mut c = Command::new("/usr/bin/say");
        if !voice.is_empty() { c.args(["-v", voice]); }
        // The text goes in on stdin, so it can never be read as an option.
        let Ok(mut child) = c.args(["-f", "-"]).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn() else { return };
        if let Some(mut i) = child.stdin.take() { let _ = i.write_all(text.as_bytes()); }
        *talking = Some(child);
    }
    loop {
        std::thread::sleep(Duration::from_millis(50));
        let mut talking = TALKING.lock().unwrap();
        if talking.as_mut().is_some_and(|c| matches!(c.try_wait(), Ok(None))) { continue; }
        *talking = None;
        return;
    }
}

#[cfg(test)]
mod tests {
    use super::parse;

    #[test]
    fn lists_english_voices_best_first() {
        let list = "Albert              en_US    # Hello!\nAmélie              fr_CA    # Bonjour!\nSamantha (English (US)) en_US    # Hello!\nSamantha (English (US)) en_US    # Hello!\nZoe (Premium)       en_US    # Hello!\n\njunk";
        assert_eq!(parse(list), ["Zoe (Premium)", "Albert", "Samantha (English (US))"]);
    }
}
