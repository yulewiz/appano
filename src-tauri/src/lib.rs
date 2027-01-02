//! The native half of Appano: a window, the database file, the door to the stores, the menu bar. What to ask a store and
//! what to show is decided in src/, in TypeScript.
#[cfg(any(target_os = "ios", all(test, target_os = "macos")))]
mod alone;
mod door;
#[cfg(target_os = "android")]
mod droid;
mod hand;
#[cfg(any(mobile, test))]
mod look;
#[cfg(all(feature = "peek", target_os = "macos"))]
mod peek;
mod sign;
mod vault;
mod store;
#[cfg(target_os = "ios")]
mod wake;

use door::{Door, Received, Reply, Trouble, Values, Who};
use serde_json::{Map, Value};
use std::{path::PathBuf, sync::{Arc, Mutex}, thread, time::Duration};
use store::Store;
use tauri::{AppHandle, Emitter, Manager, State, Url, WebviewUrl, WebviewWindowBuilder};
#[cfg(desktop)]
use tauri::{image::Image, menu::{MenuBuilder, MenuItemBuilder, SubmenuBuilder}, tray::TrayIconBuilder};
#[cfg(desktop)]
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

/// The menu bar of a Mac colours a black sign itself. The bar of Windows does not, there it is the icon of the app.
#[cfg(target_os = "macos")]
const TRAY: &[u8] = include_bytes!("../icons/tray.png");
#[cfg(all(desktop, not(target_os = "macos")))]
const TRAY: &[u8] = include_bytes!("../icons/32x32.png");

type Doors<'a> = State<'a, Arc<Door>>;

/// The user's own file, and a second database that lives in memory only: made up apps to look around with.
struct Stores {
    own: Store,
    demo: Store,
}

#[tauri::command(async)]
fn db_all(stores: State<Stores>, demo: bool, line: Vec<Value>) -> Result<Vec<Map<String, Value>>, String> {
    if demo { &stores.demo } else { &stores.own }.all(&line)
}

#[tauri::command(async)]
fn db_batch(stores: State<Stores>, demo: bool, list: Vec<Vec<Value>>) -> Result<(), String> {
    if demo { &stores.demo } else { &stores.own }.batch(&list)
}

#[tauri::command(async)]
fn door_try(door: Doors, connector: String, values: Values) -> Result<u64, Trouble> {
    door.attempt(&connector, values)
}

#[tauri::command(async)]
fn door_keep(door: Doors, attempt: u64, source: i64) -> Result<(), Trouble> {
    door.keep(attempt, source)
}

#[tauri::command(async)]
fn door_open(door: Doors, source: i64, connector: String, fields: Values) -> Result<(), Trouble> {
    door.saved(source, &connector, fields)
}

#[tauri::command(async)]
fn door_forget(door: Doors, source: i64, connector: String) -> Result<(), Trouble> {
    door.forget(source, &connector)
}

#[tauri::command]
async fn door_get(door: Doors<'_>, source: Option<i64>, attempt: Option<u64>, url: String) -> Result<Reply, Trouble> {
    let (door, who) = (door.inner().clone(), match (source, attempt) { (Some(s), _) => Who::Saved(s), (_, a) => Who::Attempt(a.unwrap_or_default()) });
    tauri::async_runtime::spawn_blocking(move || door.get(who, &url)).await.unwrap_or_else(|_| Err(Trouble { trouble: "network", message: "The request was cut off".into() }))
}

/// A hand-over file that was opened with Appano and waits for its code.
#[derive(Default)]
struct Waiting(Mutex<Option<Vec<u8>>>, Mutex<Vec<u8>>);

#[cfg(target_os = "macos")]
fn hand_file(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_cache_dir().ok().map(|d| d.join("Appano.appano"))
}

/// Locks every connection into one file and gives back the code to show.
#[cfg(target_os = "macos")]
#[tauri::command]
async fn hand_over(app: AppHandle, door: Doors<'_>, list: Vec<(i64, String, Values)>) -> Result<String, Trouble> {
    use std::{io::Write, os::unix::fs::OpenOptionsExt};
    let no = || Trouble { trouble: "auth", message: "The file could not be made".into() };
    let (door, path) = (door.inner().clone(), hand_file(&app).ok_or_else(no)?);
    let (file, code) = tauri::async_runtime::spawn_blocking(move || door.hand_over(list)).await.map_err(|_| no())??;
    if let Some(dir) = path.parent() { let _ = std::fs::create_dir_all(dir); }
    let _ = std::fs::remove_file(&path);
    std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&path).and_then(|mut f| f.write_all(&file)).map_err(|_| no())?;
    // Long enough to send it, then it is gone from this computer.
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(600));
        if std::fs::read(&path).is_ok_and(|now| now == file) { let _ = std::fs::remove_file(path); }
    });
    Ok(code)
}
/// Offers the file over AirDrop. The code stays on the screen behind it.
#[cfg(target_os = "macos")]
#[tauri::command]
fn hand_send(app: AppHandle) -> Result<(), Trouble> {
    let path = hand_file(&app).filter(|p| p.exists()).ok_or(Trouble { trouble: "missing", message: "The file is gone, start again".into() })?;
    let _ = app.run_on_main_thread(move || airdrop(&path));
    Ok(())
}
/// The same file in the Finder, for a phone AirDrop does not know.
#[cfg(target_os = "macos")]
#[tauri::command]
fn hand_show(app: AppHandle) -> Result<(), Trouble> {
    let gone = || Trouble { trouble: "missing", message: "The file is gone, start again".into() };
    let path = hand_file(&app).filter(|p| p.exists()).ok_or_else(gone)?;
    app.opener().reveal_item_in_dir(path).map_err(|_| gone())
}
#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn hand_show() {}
#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn hand_over() -> Result<String, Trouble> {
    Err(Trouble { trouble: "missing", message: "Only a Mac can send it".into() })
}
#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn hand_send() -> Result<(), Trouble> {
    hand_over().map(|_| ())
}

#[cfg(target_os = "macos")]
fn airdrop(path: &std::path::Path) {
    use objc2_app_kit::{NSSharingService, NSSharingServiceNameSendViaAirDrop};
    use objc2_foundation::{NSArray, NSString, NSURL};
    unsafe {
        let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
        if let Some(s) = NSSharingService::sharingServiceNamed(NSSharingServiceNameSendViaAirDrop) {
            s.performWithItems(&NSArray::from_slice(&[url.as_ref()]));
        }
    }
}

/// Is there a hand-over file waiting for its code? The window asks when it opens.
#[tauri::command]
fn hand_waiting(_app: AppHandle, waiting: State<Waiting>) -> bool {
    // A file that starts Appano is not announced (tao 0.37), iOS only leaves its copy in this folder.
    #[cfg(target_os = "ios")]
    if let Some(all) = _app.path().document_dir().ok().and_then(|d| std::fs::read_dir(d.join("Inbox")).ok()) {
        for e in all.flatten() { take(&_app, &e.path()); }
    }
    waiting.0.lock().is_ok_and(|w| w.is_some())
}

/// A hand-over file waits until everything in it was kept or the user has had enough: without a network the code can simply
/// be tried again.
#[tauri::command]
fn hand_done(waiting: State<Waiting>) {
    // Only the file that was opened: a new one may have come while its connections were being tried.
    if let (Ok(mut w), Ok(opened)) = (waiting.0.lock(), waiting.1.lock()) && w.as_ref() == Some(&*opened) { *w = None; }
}

/// Opens the waiting file, or the one the user picked in the window (`file`, base64).
#[tauri::command]
async fn hand_in(door: Doors<'_>, waiting: State<'_, Waiting>, code: String, file: Option<String>) -> Result<Vec<Received>, Trouble> {
    use base64::{Engine, engine::general_purpose::STANDARD};
    let bytes = match file { Some(f) => STANDARD.decode(f).ok(), None => waiting.0.lock().ok().and_then(|w| w.clone()) };
    let bytes = bytes.ok_or(Trouble { trouble: "missing", message: "There is no file from another device".into() })?;
    if let Ok(mut o) = waiting.1.lock() { o.clone_from(&bytes); }
    let door = door.inner().clone();
    tauri::async_runtime::spawn_blocking(move || door.hand_in(&bytes, &code)).await.map_err(|_| Trouble { trouble: "auth", message: "The code does not fit this file".into() })?
}

/// Reads a hand-over file into memory. On a phone it is our own copy and is deleted at once.
#[cfg(any(target_os = "macos", mobile))]
fn take(app: &AppHandle, path: &std::path::Path) -> bool {
    if path.extension().is_none_or(|e| e != "appano") { return false; }
    let small = std::fs::metadata(path).is_ok_and(|m| m.len() < 1_000_000);
    let bytes = small.then(|| std::fs::read(path).ok()).flatten().filter(|b| hand::is_ours(b));
    #[cfg(mobile)]
    let _ = std::fs::remove_file(path);
    let Some(bytes) = bytes else { return false };
    if let Ok(mut w) = app.state::<Waiting>().0.lock() { *w = Some(bytes); }
    true
}

/// The system opened files with Appano.
#[cfg(any(target_os = "macos", mobile))]
fn arrived(app: &AppHandle, urls: &[Url]) {
    let mut any = false;
    for u in urls { any |= u.to_file_path().is_ok_and(|p| take(app, &p)); }
    if any { let _ = app.emit("handed", ()); }
}

/// Pages of the stores and the privacy page of Appano open in the user's browser, nothing else does.
#[tauri::command(async)]
fn open_page(app: AppHandle, url: String) -> Result<(), String> {
    let u = Url::parse(&url).map_err(|e| e.to_string())?;
    let own = url == "https://yulewiz.github.io/appano/privacy.html";
    if !own && (u.scheme() != "https" || !matches!(u.host_str(), Some("appstoreconnect.apple.com" | "play.google.com"))) {
        return Err("Appano does not open this address".into());
    }
    app.opener().open_url(u.as_str(), None::<&str>).map_err(|e| e.to_string())
}

/// Which kind of computer this is: macos, windows, linux, ios or android.
#[tauri::command]
fn platform() -> &'static str {
    std::env::consts::OS
}

/// The name Windows gives an Appano from the Microsoft Store. It shows a notification only under that name.
/// The Appano of the installer has none.
#[cfg(windows)]
fn store_id() -> Option<String> {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetCurrentApplicationUserModelId(length: *mut u32, id: *mut u16) -> i32;
    }
    let mut id = [0u16; 130];
    let mut n = id.len() as u32;
    // SAFETY: the buffer has the longest length Windows allows, and n says so.
    let ok = unsafe { GetCurrentApplicationUserModelId(&mut n, id.as_mut_ptr()) } == 0;
    (ok && n > 1).then(|| String::from_utf16_lossy(&id[..n as usize - 1]))
}

#[cfg(desktop)]
#[tauri::command]
fn notify(app: AppHandle, title: String, body: String) -> Result<(), String> {
    #[cfg(windows)]
    if let Some(id) = store_id() {
        return tauri_winrt_notification::Toast::new(&id).title(&title).text1(&body).show().map_err(|e| e.to_string());
    }
    app.notification().builder().title(title).body(body).show().map_err(|e| e.to_string())
}
/// On a phone src/wake.rs speaks.
#[cfg(mobile)]
#[tauri::command]
fn notify() {}

/// News while Appano is closed. Only a phone has to be asked, a computer keeps Appano running.
#[tauri::command]
#[cfg_attr(not(target_os = "ios"), allow(unused_variables))]
async fn ring(app: AppHandle, how: String) -> Option<Value> {
    #[cfg(target_os = "ios")]
    {
        if how == "settings" { let _ = app.opener().open_url("app-settings:", None::<&str>); }
        return tauri::async_runtime::spawn_blocking(move || wake::bell(&app, &how)).await.ok();
    }
    #[cfg(target_os = "android")]
    return tauri::async_runtime::spawn_blocking(move || droid::bell(&how)).await.ok();
    #[cfg(not(mobile))]
    None
}

/// The menu bar icon and, on the Mac, the menus. The window calls this once it knows the language; the words are in
/// src/window/text.ts.
#[cfg(desktop)]
#[tauri::command]
fn menus(app: AppHandle, words: std::collections::HashMap<String, String>) -> Result<(), String> {
    let w = |k: &str| words.get(k).cloned().unwrap_or_else(|| k.to_string());
    let make = || -> tauri::Result<()> {
        if app.tray_by_id("appano").is_some() {
            return Ok(());
        }
        let item = |id: &str, word: &str| MenuItemBuilder::with_id(id, w(word)).build(&app);
        let menu = MenuBuilder::new(&app).item(&item("open", "mOpen")?).item(&item("refresh", "refresh")?).separator().item(&item("quit", "mQuit")?).build()?;
        TrayIconBuilder::with_id("appano").icon(Image::from_bytes(TRAY)?).icon_as_template(true).tooltip("Appano").menu(&menu).build(&app)?;
        #[cfg(target_os = "macos")]
        {
            let refresh = MenuItemBuilder::with_id("refresh", w("refresh")).accelerator("Cmd+R").build(&app)?;
            let own = SubmenuBuilder::new(&app, "Appano").about_with_text(w("mAbout"), None).separator().item(&refresh).separator().hide_with_text(w("mHide")).hide_others_with_text(w("mOthers")).show_all_with_text(w("mAll")).separator().quit_with_text(w("mQuit")).build()?;
            let edit = SubmenuBuilder::new(&app, w("mEdit")).undo_with_text(w("mUndo")).redo_with_text(w("mRedo")).separator().cut_with_text(w("mCut")).copy_with_text(w("mCopy")).paste_with_text(w("mPaste")).select_all_with_text(w("mSelect")).build()?;
            let window = SubmenuBuilder::new(&app, w("mWindow")).minimize_with_text(w("mSmall")).close_window_with_text(w("mClose")).build()?;
            app.set_menu(MenuBuilder::new(&app).items(&[&own, &edit, &window]).build()?)?;
        }
        Ok(())
    };
    make().map_err(|e| e.to_string())
}

/// A phone has no menus.
#[cfg(mobile)]
#[tauri::command]
fn menus() {}

#[cfg(desktop)]
fn show(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn data_file(app: &AppHandle) -> tauri::Result<PathBuf> {
    match std::env::var_os("APPANO_DB") { Some(p) => Ok(p.into()), None => Ok(app.path().data_dir()?.join("Appano").join("appano.db")) }
}

/// The one window of Appano.
fn window(app: &AppHandle) -> tauri::Result<()> {
    let w = WebviewWindowBuilder::new(app, "main", WebviewUrl::default()).on_navigation(|u| u.scheme() == "tauri" || u.host_str() == Some("tauri.localhost"));
    // The board keeps itself fresh while the window is closed.
    #[cfg(desktop)]
    let w = w.title("Appano").inner_size(1240.0, 820.0).min_inner_size(420.0, 480.0).background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled);
    #[cfg(target_os = "macos")]
    let w = w.title_bar_style(tauri::TitleBarStyle::Overlay).hidden_title(true);
    w.build().map(|_| ())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "ios")]
    wake::register();
    let app = tauri::Builder::default();
    #[cfg(windows)]
    let app = app.plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)));
    #[cfg(desktop)]
    let app = app.plugin(tauri_plugin_notification::init());
    let app = app
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![db_all, db_batch, door_try, door_keep, door_open, door_forget, door_get, open_page, platform, notify, ring, menus, hand_over, hand_send, hand_show, hand_waiting, hand_in, hand_done])
        .setup(|app| {
            app.manage(Stores { own: Store::open(&data_file(app.handle())?)?, demo: Store::memory()? });
            app.manage(Arc::new(Door::new()));
            app.manage(Waiting::default());
            // One that was left behind when Appano was closed early.
            #[cfg(target_os = "macos")]
            if let Some(p) = hand_file(app.handle()) { let _ = std::fs::remove_file(p); }
            window(app.handle())?;
            #[cfg(all(feature = "peek", target_os = "macos"))]
            peek::watch(app.handle().clone());
            let handle = app.handle().clone();
            thread::spawn(move || loop {
                thread::sleep(Duration::from_secs(300));
                let _ = handle.emit("tick", ());
            });
            Ok(())
        });
    #[cfg(desktop)]
    let app = app
        .on_menu_event(|app, e| match e.id().as_ref() {
            "open" => show(app),
            "refresh" => { let _ = app.emit("refresh", ()); }
            "quit" => app.exit(0),
            _ => {}
        })
        // Closing the window leaves Appano in the menu bar. Quitting is in the menus.
        .on_window_event(|w, e| if let tauri::WindowEvent::CloseRequested { api, .. } = e { api.prevent_close(); let _ = w.hide(); });
    app.build(tauri::generate_context!()).expect("Appano could not start").run(|_app, _e| match _e {
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen { .. } => show(_app),
        #[cfg(any(target_os = "macos", mobile))]
        tauri::RunEvent::Opened { urls } => arrived(_app, &urls),
        // iOS takes the window of an app in the background away when it likes, an iPad also lets people close it. Without the
        // first line Appano then asks for its own end, which tao 0.37 answers with a crash (tauri-apps/tao#1490).
        #[cfg(target_os = "ios")]
        tauri::RunEvent::ExitRequested { api, code: None, .. } => api.prevent_exit(),
        // Somebody opens Appano again: a place for a window, and nobody has put one in.
        #[cfg(target_os = "ios")]
        tauri::RunEvent::SceneRequested { .. } => if let Err(e) = window(_app) { eprintln!("no window: {e}") },
        _ => {}
    });
}
