package app.appano

import android.annotation.SuppressLint
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** A look at the stores while Appano is closed. The same script as on the iPhone, in a web view nobody sees and that cannot
 *  reach the network itself: every question goes through Rust. When it runs is up to Android. */
class LookWorker(context: Context, about: WorkerParameters) : Worker(context, about) {
  private class Bridge(val done: CountDownLatch) {
    @Volatile var news: JSONArray? = null
    @JavascriptInterface fun native(cmd: String, args: String): String {
      if (cmd != "end" && cmd != "failed") return Native.answer(cmd, args)
      if (cmd == "end") news = runCatching { JSONArray(args) }.getOrNull()
      done.countDown()
      return """{"yes":null}"""
    }
  }

  @SuppressLint("SetJavaScriptEnabled")
  override fun doWork(): Result {
    // The window looks for itself, and it shows what is new.
    if (MainActivity.here != null && MainActivity.front) return Result.success()
    Native.prepare(applicationContext)
    val file = File(Native.folder(), "appano.db")
    if (!file.exists()) return Result.success()
    val script = Native.begin(file.path, Locale.getDefault().language) ?: return Result.success()
    val bridge = Bridge(CountDownLatch(1)); val main = Handler(Looper.getMainLooper()); var web: WebView? = null
    main.post {
      web = WebView(applicationContext).apply {
        settings.javaScriptEnabled = true
        settings.blockNetworkLoads = true
        addJavascriptInterface(bridge, "droid")
        webViewClient = object : WebViewClient() {
          override fun onPageFinished(view: WebView, url: String?) { view.evaluateJavascript("(() => { const native = (c, a) => droid.native(c, a);\n$script\n})()", null) }
        }
        loadDataWithBaseURL(null, "<!doctype html>", "text/html", "utf-8", null)
      }
    }
    val inTime = bridge.done.await(8, TimeUnit.MINUTES)
    Native.stop(!inTime)
    main.post { web?.destroy() }
    val news = bridge.news
    if (inTime && news != null && !isStopped) {
      for (i in 0 until news.length()) news.getJSONObject(i).let { Native.say(it.getString("title"), it.getString("body")) }
      File(Native.folder(), "look.json").writeText(JSONObject().put("at", System.currentTimeMillis()).put("new", news.length()).toString())
    }
    return Result.success()
  }

  override fun onStopped() = Native.stop(true)

  companion object {
    fun plan(context: Context) {
      val each = PeriodicWorkRequestBuilder<LookWorker>(3, TimeUnit.HOURS).setInitialDelay(1, TimeUnit.HOURS)
        .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()).build()
      WorkManager.getInstance(context).enqueueUniquePeriodicWork("look", ExistingPeriodicWorkPolicy.KEEP, each)
    }
  }
}
