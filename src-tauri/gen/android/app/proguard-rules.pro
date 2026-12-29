# Called by name from src-tauri/src/droid.rs.
-keep class app.appano.Native { *; }
# Called from the script of a look.
-keepclassmembers class app.appano.LookWorker$Bridge { @android.webkit.JavascriptInterface <methods>; }
# Called from the page.
-keepclassmembers class app.appano.MainActivity$Edges { @android.webkit.JavascriptInterface <methods>; }
