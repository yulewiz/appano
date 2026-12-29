//! While Appano is closed the phone wakes it now and then, for half a minute at most. It then asks the stores (alone.rs)
//! and says what is new. When that happens is up to iOS: nothing here can promise a time.
use crate::{alone, door::{Door, Who}, store::Store};
use block2::RcBlock;
use objc2::{AllocAnyThread, MainThreadMarker, rc::Retained};
use objc2_background_tasks::{BGAppRefreshTaskRequest, BGTask, BGTaskScheduler};
use objc2_foundation::{NSDate, NSLocale, NSNotificationCenter, NSString};
use objc2_ui_kit::{UIApplication, UIApplicationDidEnterBackgroundNotification, UIBackgroundRefreshStatus};
use objc2_user_notifications::{UNAuthorizationOptions, UNAuthorizationStatus, UNMutableNotificationContent, UNNotificationRequest, UNNotificationSound, UNNotificationTrigger, UNTimeIntervalNotificationTrigger, UNUserNotificationCenter};
use serde_json::{Value, json};
use std::{path::PathBuf, ptr::NonNull, sync::{Arc, atomic::{AtomicBool, Ordering::SeqCst}, mpsc}, thread, time::{Duration, SystemTime, UNIX_EPOCH}};
use tauri::AppHandle;

/// Also in Info.plist, see gen/apple/project.yml.
const NAME: &str = "app.appano.look";
/// Asking earlier than this has no use: the stores are read once an hour.
const REST: f64 = 3600.0;
const SCRIPT: &str = include_str!("../alone.js");
static STOP: AtomicBool = AtomicBool::new(false);

fn folder() -> Option<PathBuf> {
    std::env::home_dir().map(|h| h.join("Library/Application Support/Appano"))
}

/// Has to come before the app has started, iOS refuses it later.
pub fn register() {
    unsafe {
        let look = RcBlock::new(|task: NonNull<BGTask>| if let Some(t) = Retained::retain(task.as_ptr()) { woken(t) });
        BGTaskScheduler::sharedScheduler().registerForTaskWithIdentifier_usingQueue_launchHandler(&NSString::from_str(NAME), None, &look);
        let away = RcBlock::new(|_| ask());
        let kept = NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(Some(UIApplicationDidEnterBackgroundNotification), None, None, &away);
        std::mem::forget(kept);
    }
    #[cfg(debug_assertions)]
    // Only for trying it in the simulator, which never wakes anybody: APPANO_WAKE=1 looks, "title|words" speaks.
    if let Some(what) = std::env::var_os("APPANO_WAKE") {
        thread::spawn(move || { thread::sleep(Duration::from_secs(3)); if let Some((title, body)) = what.to_string_lossy().split_once('|') { say(title, body, 6.0) } else { eprintln!("look: {:?}", look()) } });
    }
}

/// The next time, please. A new request takes the place of the old one.
fn ask() {
    unsafe {
        let r = BGAppRefreshTaskRequest::initWithIdentifier(BGAppRefreshTaskRequest::alloc(), &NSString::from_str(NAME));
        r.setEarliestBeginDate(Some(&NSDate::dateWithTimeIntervalSinceNow(REST)));
        if let Err(e) = BGTaskScheduler::sharedScheduler().submitTaskRequest_error(&r) { eprintln!("no background look: {e}"); }
    }
}

/// iOS wants to hear exactly once that it is over, from the thread that worked or when the time is up.
struct Task(Retained<BGTask>, AtomicBool);
// Apple allows both calls from any thread.
unsafe impl Send for Task {}
unsafe impl Sync for Task {}
impl Task {
    fn over(&self, well: bool) {
        if !self.1.swap(true, SeqCst) { unsafe { self.0.setTaskCompletedWithSuccess(well) } }
    }
}

fn woken(task: Retained<BGTask>) {
    ask();
    STOP.store(false, SeqCst);
    let task = Arc::new(Task(task, AtomicBool::new(false)));
    let late = task.clone();
    let end = RcBlock::new(move || { STOP.store(true, SeqCst); late.over(false); });
    unsafe { task.0.setExpirationHandler(Some(&end)) };
    thread::spawn(move || task.over(look().is_ok()));
}

/// Asks the stores, says what is new, remembers that it was here.
fn look() -> Result<usize, String> {
    let dir = folder().ok_or("no home")?;
    let (store, door) = (Store::open(&dir.join("appano.db"))?, Door::new());
    let list = |v: &Value| v.as_array().cloned().unwrap_or_default();
    let no = |t: crate::door::Trouble| json!(t);
    let answer = move |cmd: &str, a: Value| match cmd {
        "db_all" => store.all(&list(&a["line"])).map(|x| json!(x)).map_err(|e| json!(e)),
        "db_batch" => store.batch(&list(&a["list"]).iter().map(list).collect::<Vec<_>>()).map(|_| Value::Null).map_err(|e| json!(e)),
        _ if STOP.load(SeqCst) => Err(json!("the time is up")),
        "door_open" => door.saved(a["source"].as_i64().unwrap_or_default(), a["connector"].as_str().unwrap_or_default(), serde_json::from_value(a["fields"].clone()).unwrap_or_default()).map(|_| Value::Null).map_err(no),
        "door_get" => door.get(Who::Saved(a["source"].as_i64().unwrap_or_default()), a["url"].as_str().unwrap_or_default()).map(|r| json!(r)).map_err(no),
        _ => Err(json!("not here")),
    };
    let lang = NSLocale::preferredLanguages().firstObject().map(|l| l.to_string()).unwrap_or_default().chars().take(2).filter(char::is_ascii_lowercase).collect::<String>();
    let new = alone::run(SCRIPT, &format!("check('{lang}')"), Box::new(answer))?;
    // Late means the phone has moved on. What is new then waits on the first page.
    if STOP.load(SeqCst) { return Err("the time was up".into()); }
    let new = list(&new);
    for x in &new { say(x["title"].as_str().unwrap_or_default(), x["body"].as_str().unwrap_or_default(), 0.0); }
    let at = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or_default();
    std::fs::write(dir.join("look.json"), json!({ "at": at, "new": new.len() }).to_string()).map_err(|e| e.to_string())?;
    Ok(new.len())
}

fn say(title: &str, body: &str, later: f64) {
    let c = UNMutableNotificationContent::new();
    c.setTitle(&NSString::from_str(title));
    c.setBody(&NSString::from_str(body));
    c.setSound(Some(&UNNotificationSound::defaultSound()));
    // The same news a second time takes the place of the first.
    let r = UNNotificationRequest::requestWithIdentifier_content_trigger(&NSString::from_str(&format!("{title}\n{body}")), &c, (later > 0.0).then(|| UNTimeIntervalNotificationTrigger::triggerWithTimeInterval_repeats(later, false)).as_deref().map(|t| t as &UNNotificationTrigger));
    UNUserNotificationCenter::currentNotificationCenter().addNotificationRequest_withCompletionHandler(&r, None);
}

/// Whether Appano may speak and may look while it is closed, and when it last did. `ask` puts Apple's question first.
pub fn bell(app: &AppHandle, how: &str) -> Value {
    let center = UNUserNotificationCenter::currentNotificationCenter();
    if how == "ask" {
        let (tx, rx) = mpsc::channel();
        let done = RcBlock::new(move |_, _| { let _ = tx.send(()); });
        center.requestAuthorizationWithOptions_completionHandler(UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound, &done);
        // As long as the user thinks about it.
        let _ = rx.recv();
        ask();
    }
    let (tx, rx) = mpsc::channel();
    let got = RcBlock::new(move |s: NonNull<objc2_user_notifications::UNNotificationSettings>| { let _ = tx.send(unsafe { s.as_ref() }.authorizationStatus()); });
    center.getNotificationSettingsWithCompletionHandler(&got);
    let state = match rx.recv_timeout(Duration::from_secs(5)) { Ok(UNAuthorizationStatus::NotDetermined) => "ask", Ok(UNAuthorizationStatus::Denied) | Err(_) => "off", Ok(_) => "on" };
    let (tx, rx) = mpsc::channel();
    let _ = app.run_on_main_thread(move || { let _ = tx.send(MainThreadMarker::new().is_none_or(|m| UIApplication::sharedApplication(m).backgroundRefreshStatus() == UIBackgroundRefreshStatus::Available)); });
    let may = rx.recv_timeout(Duration::from_secs(5)).unwrap_or(true);
    let last: Value = folder().and_then(|d| std::fs::read(d.join("look.json")).ok()).and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    json!({ "state": state, "may": may, "at": last["at"] })
}
