//! Runs src/desk/alone.ts without a page, in the JavaScript engine every Apple system has. The script asks for the same
//! things as the window does, and `answer` gives them: the rules stay in one place.
use serde_json::{Value, json};
use std::{cell::RefCell, ffi::{CStr, CString, c_char, c_int, c_uint, c_void}, ptr::{null, null_mut}};

type Ref = *mut c_void;
type Call = extern "C" fn(Ref, Ref, Ref, usize, *const Ref, *mut Ref) -> Ref;
#[link(name = "JavaScriptCore", kind = "framework")]
unsafe extern "C" {
    fn JSGlobalContextCreate(class: *const c_void) -> Ref;
    fn JSGlobalContextRelease(ctx: Ref);
    fn JSContextGetGlobalObject(ctx: Ref) -> Ref;
    fn JSStringCreateWithUTF8CString(s: *const c_char) -> Ref;
    fn JSStringRelease(s: Ref);
    fn JSStringGetMaximumUTF8CStringSize(s: Ref) -> usize;
    fn JSStringGetUTF8CString(s: Ref, out: *mut c_char, room: usize) -> usize;
    fn JSEvaluateScript(ctx: Ref, script: Ref, this: Ref, url: Ref, line: c_int, trouble: *mut Ref) -> Ref;
    fn JSObjectMakeFunctionWithCallback(ctx: Ref, name: Ref, f: Call) -> Ref;
    fn JSObjectSetProperty(ctx: Ref, object: Ref, name: Ref, value: Ref, kind: c_uint, trouble: *mut Ref);
    fn JSValueMakeString(ctx: Ref, s: Ref) -> Ref;
    fn JSValueToStringCopy(ctx: Ref, value: Ref, trouble: *mut Ref) -> Ref;
}

/// What the script is given instead of the window's bridge. Every answer is there at once, so the promises are done when
/// the script comes back.
const BEFORE: &str = "globalThis.__TAURI__ = { core: { invoke: (cmd, args) => new Promise((yes, no) => { const r = JSON.parse(native(cmd, JSON.stringify(args ?? {}))); 'yes' in r ? yes(r.yes) : no(r.no); }) }, event: { listen: async () => undefined } };";

pub type Answer = Box<dyn FnMut(&str, Value) -> Result<Value, Value>>;
struct Now {
    answer: Answer,
    end: Option<Result<Value, String>>,
}
thread_local!(static NOW: RefCell<Option<Now>> = const { RefCell::new(None) });

struct Text(Ref);
impl Text {
    /// JSON and source code never carry a zero byte.
    fn new(s: &str) -> Self {
        Self(unsafe { JSStringCreateWithUTF8CString(CString::new(s).unwrap_or_default().as_ptr()) })
    }
    fn of(ctx: Ref, value: Ref) -> String {
        unsafe {
            let s = JSValueToStringCopy(ctx, value, null_mut());
            if s.is_null() { return String::new(); }
            let s = Self(s);
            let mut out = vec![0 as c_char; JSStringGetMaximumUTF8CStringSize(s.0)];
            JSStringGetUTF8CString(s.0, out.as_mut_ptr(), out.len());
            CStr::from_ptr(out.as_ptr()).to_string_lossy().into_owned()
        }
    }
}
impl Drop for Text {
    fn drop(&mut self) {
        unsafe { JSStringRelease(self.0) }
    }
}

extern "C" fn native(ctx: Ref, _f: Ref, _this: Ref, n: usize, args: *const Ref, _trouble: *mut Ref) -> Ref {
    let get = |i: usize| if i < n { Text::of(ctx, unsafe { *args.add(i) }) } else { String::new() };
    let (cmd, args) = (get(0), serde_json::from_str::<Value>(&get(1)).unwrap_or_default());
    let out = NOW.with_borrow_mut(|now| match (now, cmd.as_str()) {
        (Some(now), "end") => { now.end = Some(Ok(args)); json!({ "yes": null }) }
        (Some(now), "failed") => { now.end = Some(Err(args.as_str().unwrap_or_default().to_string())); json!({ "yes": null }) }
        (Some(now), _) => match (now.answer)(&cmd, args) { Ok(v) => json!({ "yes": v }), Err(v) => json!({ "no": v }) },
        _ => json!({ "no": "over" }),
    });
    unsafe { JSValueMakeString(ctx, Text::new(&out.to_string()).0) }
}

/// Runs `script`, then the promise `call` gives, and hands back what came out of it. Blocks: give it a thread of its own.
pub fn run(script: &str, call: &str, answer: Answer) -> Result<Value, String> {
    NOW.set(Some(Now { answer, end: None }));
    let whole = format!("{BEFORE}\n{script}\n{call}.then((x) => native('end', JSON.stringify(x ?? null)), (e) => native('failed', JSON.stringify(String(e?.stack ? `${{e}} ${{e.stack}}` : e))));");
    let said = unsafe {
        let ctx = JSGlobalContextCreate(null());
        let name = Text::new("native");
        JSObjectSetProperty(ctx, JSContextGetGlobalObject(ctx), name.0, JSObjectMakeFunctionWithCallback(ctx, name.0, native), 0, null_mut());
        let mut trouble = null_mut();
        JSEvaluateScript(ctx, Text::new(&whole).0, null_mut(), null_mut(), 1, &mut trouble);
        let said = (!trouble.is_null()).then(|| Text::of(ctx, trouble));
        JSGlobalContextRelease(ctx);
        said
    };
    let end = NOW.take().and_then(|n| n.end);
    match said { Some(e) => Err(e), None => end.unwrap_or_else(|| Err("the script did not come to an end".into())) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::Store;

    #[test]
    fn promises_answers_and_trouble() {
        let answer = || -> Answer { Box::new(|cmd, a| if cmd == "add" { Ok(json!(a["x"].as_i64().unwrap_or(0) + 1)) } else { Err(json!({ "trouble": "network", "message": "ğ" })) }) };
        let script = "const go = async (n) => { let x = 0; for (let i = 0; i < n; i++) x = await __TAURI__.core.invoke('add', { x }); try { await __TAURI__.core.invoke('no'); } catch (e) { return { x, e }; } };";
        assert_eq!(run(script, "go(500)", answer()).unwrap(), json!({ "x": 500, "e": { "trouble": "network", "message": "ğ" } }));
        assert!(run(script, "nothing()", answer()).unwrap_err().contains("nothing"));
        assert!(run(script, "go(1).then(() => { throw new Error('so') })", answer()).unwrap_err().contains("so"));
        assert!(run(script, "new Promise(() => {})", answer()).is_err(), "never comes to an end");
    }

    /// The real script with the real database code. `npm run build` writes it.
    #[test]
    fn the_real_check_runs_here() {
        let Ok(script) = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/alone.js")) else { return };
        let store = std::sync::Arc::new(Store::memory().unwrap());
        let look = |stars: Option<u8>| {
            let s = store.clone();
            run(&script, "check('tr')", Box::new(move |cmd, a| {
                let list = |v: &Value| v.as_array().cloned().unwrap_or_default();
                match cmd {
                    "db_all" => s.all(&list(&a["line"])).map(|x| json!(x)).map_err(|e| json!(e)),
                    "db_batch" => s.batch(&list(&a["list"]).iter().map(list).collect::<Vec<_>>()).map(|_| Value::Null).map_err(|e| json!(e)),
                    "door_open" => Ok(Value::Null),
                    _ => {
                        let url = a["url"].as_str().unwrap_or_default();
                        let body = if url.contains("/customerReviews") { json!({ "data": stars.map(|n| json!([{ "id": "r1", "attributes": { "rating": n, "title": "Hm", "body": "Durdu", "createdDate": "2026-12-28T10:00:00Z", "territory": "TUR" } }])).unwrap_or(json!([])) }) }
                            else if url.contains("/v1/apps?") { json!({ "data": [{ "id": "1", "attributes": { "name": "Inkwell", "bundleId": "a.b" } }] }) } else { json!({ "data": [], "results": [] }) };
                        Ok(json!({ "status": 200, "body": body.to_string() }))
                    }
                }
            }))
        };
        assert_eq!(look(None).unwrap(), json!([]), "no connection, nothing to do");
        store.batch(&[vec![json!("INSERT INTO sources(connector, fields, added_at) VALUES('app-store-connect', '{}', '2026-12-01T00:00:00Z')")]]).unwrap();
        assert_eq!(look(None).unwrap(), json!([]), "the first read is history");
        store.batch(&[vec![json!("UPDATE syncs SET next_at = '2000-01-01'")]]).unwrap();
        assert_eq!(look(Some(2)).unwrap(), json!([{ "title": "Inkwell: 2 yıldız", "body": "Hm: Durdu" }]));
    }
}
