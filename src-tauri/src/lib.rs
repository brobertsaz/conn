mod event;
mod hooks;
mod pty;
mod stats;
mod voice;
mod watch;

use std::{collections::HashSet, sync::{Mutex, Once}};
use tauri::{menu::{AboutMetadata, MenuBuilder, MenuItemBuilder, SubmenuBuilder}, AppHandle, Emitter, Manager};

/// Session ids Conn launched itself, so the transcript watcher doesn't show them twice.
#[derive(Default)]
pub struct Owned(pub Mutex<HashSet<String>>);

/// The window calls this once it is listening, so no early event is lost.
#[tauri::command]
fn ready(app: AppHandle) {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        stats::start(app.clone());
        watch::start(app);
    });
}

#[tauri::command]
fn quit(app: AppHandle) { app.exit(0) }

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(pty::Ptys::default())
        .manage(Owned::default())
        .invoke_handler(tauri::generate_handler![
            ready, quit, hooks::answer, pty::open_shell, pty::launch_agent, pty::pty_write, pty::pty_resize, pty::pty_close, voice::voices, voice::speak
        ])
        .setup(|app| {
            hooks::start(app.handle())?;
            // Our own Quit item: the standard one would end running agents without asking.
            let quit = MenuItemBuilder::with_id("quit", "Quit Conn").accelerator("CmdOrCtrl+Q").build(app)?;
            let main = SubmenuBuilder::new(app, "Conn").about(Some(AboutMetadata::default())).separator().hide().hide_others().separator().item(&quit).build()?;
            let edit = SubmenuBuilder::new(app, "Edit").undo().redo().separator().cut().copy().paste().select_all().build()?;
            let window = SubmenuBuilder::new(app, "Window").minimize().fullscreen().build()?;
            app.set_menu(MenuBuilder::new(app).items(&[&main, &edit, &window]).build()?)?;
            app.on_menu_event(|app, e| if e.id() == "quit" { let _ = app.emit("quit", ()); });
            app.get_webview_window("main").map(|w| w.set_focus());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Conn could not start");
}
