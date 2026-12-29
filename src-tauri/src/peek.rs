//! For trying the app without hands (cargo feature `peek`, never part of a release): put a script in `$APPANO_PEEK/in.js`,
//! its answer comes back as out.json and a picture of the window as out.tiff.
use block2::RcBlock;
use objc2_app_kit::{NSImage, NSWindow, NSWindowButton};
use objc2_foundation::NSError;
use objc2_web_kit::{WKSnapshotConfiguration, WKWebView};
use std::{fs, path::PathBuf, thread, time::Duration};
use tauri::{AppHandle, Manager};

pub fn watch(app: AppHandle) {
    let Some(dir) = std::env::var_os("APPANO_PEEK").map(PathBuf::from) else { return };
    thread::spawn(move || loop {
        thread::sleep(Duration::from_millis(150));
        if fs::remove_file(dir.join("close")).is_ok() { let _ = app.get_webview_window("main").map(|w| w.close()); }
        let _ = fs::write(dir.join("seen"), app.get_webview_window("main").and_then(|w| w.is_visible().ok()).unwrap_or(false).to_string());
        let Ok(script) = fs::read_to_string(dir.join("in.js")) else { continue };
        let _ = fs::remove_file(dir.join("in.js"));
        let (Some(w), out) = (app.get_webview_window("main"), dir.clone()) else { continue };
        let _ = w.eval_with_callback(script, move |answer| { let _ = fs::write(out.join("answer.tmp"), answer); });
        thread::sleep(Duration::from_millis(900));
        let _ = fs::rename(dir.join("answer.tmp"), dir.join("out.json"));
        let to = dir.clone();
        let _ = w.with_webview(move |v| unsafe {
            let web = &*v.inner().cast::<WKWebView>();
            let window = &*v.ns_window().cast::<NSWindow>();
            let lights: Vec<String> = [NSWindowButton::CloseButton, NSWindowButton::ZoomButton].into_iter().filter_map(|b| window.standardWindowButton(b)).map(|b| { let f = b.convertRect_toView(b.bounds(), None); format!("{:?}", f) }).collect();
            let _ = fs::write(to.join("lights.txt"), format!("{lights:?} {:?}", window.frame()));
            let set = WKSnapshotConfiguration::new(objc2::MainThreadMarker::new_unchecked());
            set.setAfterScreenUpdates(false);
            let done = RcBlock::new(move |image: *mut NSImage, _: *mut NSError| {
                if let Some(data) = image.as_ref().and_then(|i| i.TIFFRepresentation()) { let _ = fs::write(to.join("out.tiff"), data.to_vec()); }
            });
            web.takeSnapshotWithConfiguration_completionHandler(Some(&set), &done);
        });
    });
}
