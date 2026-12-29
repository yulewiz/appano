//! One look at the stores while there is no window: what src/desk/alone.ts asks for, answered from the database and the
//! door. The two phones only differ in who runs the script (alone.rs, src/droid.rs) and in who wakes it.
use crate::{door::{Door, Trouble, Who}, store::Store};
use serde_json::{Value, json};
use std::{path::Path, sync::atomic::{AtomicBool, Ordering::SeqCst}};

/// What the script is given instead of the window's bridge. Every answer is there at once.
const BEFORE: &str = "globalThis.__TAURI__ = { core: { invoke: (cmd, args) => new Promise((yes, no) => { const r = JSON.parse(native(cmd, JSON.stringify(args ?? {}))); 'yes' in r ? yes(r.yes) : no(r.no); }) }, event: { listen: async () => undefined } };";

/// The script, then the promise `call` gives. It ends with `native('end', …)` or `native('failed', …)`.
pub fn whole(script: &str, call: &str) -> String {
    format!("{BEFORE}\n{script}\n{call}.then((x) => native('end', JSON.stringify(x ?? null)), (e) => native('failed', JSON.stringify(String(e?.stack ? `${{e}} ${{e.stack}}` : e))));")
}

/// `check('tr')` for the language of the phone. Nothing but two small letters gets into the script.
#[cfg(mobile)]
pub fn check(lang: &str) -> String {
    whole(include_str!("../alone.js"), &format!("check('{}')", lang.chars().take(2).filter(char::is_ascii_lowercase).collect::<String>()))
}

pub struct Look {
    store: Store,
    door: Door,
}

#[cfg_attr(desktop, allow(dead_code))]
impl Look {
    pub fn open(file: &Path) -> Result<Self, String> {
        Ok(Self { store: Store::open(file)?, door: Door::new() })
    }

    /// After `stop` no store is asked any more, what was read is still saved.
    pub fn answer(&self, cmd: &str, a: Value, stop: &AtomicBool) -> Result<Value, Value> {
        let list = |v: &Value| v.as_array().cloned().unwrap_or_default();
        let (no, source) = (|t: Trouble| json!(t), a["source"].as_i64().unwrap_or_default());
        match cmd {
            "db_all" => self.store.all(&list(&a["line"])).map(|x| json!(x)).map_err(|e| json!(e)),
            "db_batch" => self.store.batch(&list(&a["list"]).iter().map(list).collect::<Vec<_>>()).map(|_| Value::Null).map_err(|e| json!(e)),
            _ if stop.load(SeqCst) => Err(json!("the time is up")),
            "door_open" => self.door.saved(source, a["connector"].as_str().unwrap_or_default(), serde_json::from_value(a["fields"].clone()).unwrap_or_default()).map(|_| Value::Null).map_err(no),
            "door_get" => self.door.get(Who::Saved(source), a["url"].as_str().unwrap_or_default()).map(|r| json!(r)).map_err(no),
            _ => Err(json!("not here")),
        }
    }
}
