# Called by name from src-tauri/src/droid.rs.
-keep class app.appano.Native { *; }
# Called from the script of a look.
-keepclassmembers class app.appano.LookWorker$Bridge { @android.webkit.JavascriptInterface <methods>; }
# Called from the page.
-keepclassmembers class app.appano.MainActivity$Edges { @android.webkit.JavascriptInterface <methods>; }
# WorkManager makes its database by name. Without its constructor the minified app stops at the start.
-keep class * extends androidx.room.RoomDatabase { void <init>(); }
