//! The Android half that only Java can do: the Keystore, notifications, and the web view that runs a look while Appano is
//! closed. It is in gen/android/app/src/main/java/app/appano/Native.kt; this file is the way there and back.
use crate::look::{self, Look};
use jni::{JNIEnv, JavaVM, objects::{GlobalRef, JClass, JObject, JString, JValue}, sys::jstring};
use serde_json::{Value, json};
use std::{path::Path, sync::{Mutex, OnceLock, atomic::AtomicBool}};

/// The class has to be remembered from a Java thread: a thread of our own cannot find it by name.
static HOME: OnceLock<(JavaVM, GlobalRef)> = OnceLock::new();
static LOOK: Mutex<Option<Look>> = Mutex::new(None);
static STOP: AtomicBool = AtomicBool::new(false);

fn call<T>(f: impl FnOnce(&mut JNIEnv, &JClass) -> jni::errors::Result<T>) -> Option<T> {
    let (vm, class) = HOME.get()?;
    let mut env = vm.attach_current_thread().ok()?;
    let class: &JClass = <&JClass>::from(class.as_obj());
    let out = f(&mut env, class);
    if env.exception_check().unwrap_or(false) { let _ = env.exception_clear(); return None; }
    out.ok()
}

/// `String? name(String, String)` or, with one text, `String? name(String)`.
fn text(name: &str, args: &[&str]) -> Option<String> {
    call(|env, class| {
        let args = args.iter().map(|a| env.new_string(a).map(JObject::from)).collect::<Result<Vec<_>, _>>()?;
        let kind = format!("({})Ljava/lang/String;", "Ljava/lang/String;".repeat(args.len()));
        let out = env.call_static_method(class, name, kind, &args.iter().map(JValue::Object).collect::<Vec<_>>())?.l()?;
        if out.is_null() { return Ok(None); }
        Ok(Some(env.get_string(&JString::from(out))?.into()))
    }).flatten()
}

pub fn put(name: &str, value: &str) -> Option<()> {
    text("put", &[name, value]).map(|_| ())
}
pub fn get(name: &str) -> Option<String> {
    text("get", &[name])
}
pub fn drop(name: &str) {
    let _ = text("drop", &[name]);
}
/// Whether Appano may speak, see `Bell` in src/desk/shell.ts.
pub fn bell(how: &str) -> Value {
    text("ring", &[how]).and_then(|x| serde_json::from_str(&x).ok()).unwrap_or_default()
}

fn give(env: &mut JNIEnv, s: &str) -> jstring {
    env.new_string(s).map(|x| x.into_raw()).unwrap_or(std::ptr::null_mut())
}
fn take(env: &mut JNIEnv, s: &JString) -> String {
    env.get_string(s).map(|x| x.into()).unwrap_or_default()
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_app_appano_Native_hello(env: JNIEnv, class: JClass) {
    if let (Ok(vm), Ok(class)) = (env.get_java_vm(), env.new_global_ref(class)) { let _ = HOME.set((vm, class)); }
}

/// Opens the database for one look and gives back the script for it.
#[unsafe(no_mangle)]
pub extern "system" fn Java_app_appano_Native_begin(mut env: JNIEnv, _class: JClass, file: JString, lang: JString) -> jstring {
    let (file, lang) = (take(&mut env, &file), take(&mut env, &lang));
    let Ok(look) = Look::open(Path::new(&file)) else { return std::ptr::null_mut() };
    if let Ok(mut l) = LOOK.lock() { *l = Some(look); }
    STOP.store(false, std::sync::atomic::Ordering::SeqCst);
    give(&mut env, &look::check(&lang))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_app_appano_Native_answer(mut env: JNIEnv, _class: JClass, cmd: JString, args: JString) -> jstring {
    let (cmd, args) = (take(&mut env, &cmd), serde_json::from_str(&take(&mut env, &args)).unwrap_or_default());
    let out = match LOOK.lock().ok().as_deref() {
        Some(Some(l)) => match l.answer(&cmd, args, &STOP) { Ok(v) => json!({ "yes": v }), Err(v) => json!({ "no": v }) },
        _ => json!({ "no": "over" }),
    };
    give(&mut env, &out.to_string())
}

/// `now`: the phone wants its time back. Otherwise the look is over and lets go of the database.
#[unsafe(no_mangle)]
pub extern "system" fn Java_app_appano_Native_stop(_env: JNIEnv, _class: JClass, now: jni::sys::jboolean) {
    STOP.store(true, std::sync::atomic::Ordering::SeqCst);
    if now == 0 && let Ok(mut l) = LOOK.lock() { *l = None; }
}
