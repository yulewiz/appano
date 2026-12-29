package app.appano

import android.Manifest
import android.annotation.SuppressLint
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  private var answered: (() -> Unit)? = null
  private val question = registerForActivityResult(ActivityResultContracts.RequestPermission()) { answered?.invoke(); answered = null }

  fun askToSpeak(then: () -> Unit) = runOnUiThread { answered = then; question.launch(Manifest.permission.POST_NOTIFICATIONS) }

  override fun onCreate(savedInstanceState: Bundle?) {
    Native.prepare(this)
    here = this
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
  }

  /** The bars of the phone, in the pixels of the page: src/window/main.ts keeps its content out of them. */
  @SuppressLint("JavascriptInterface")
  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    webView.addJavascriptInterface(Edges(), "appanoEdges")
    ViewCompat.setOnApplyWindowInsetsListener(webView) { v, all ->
      val bars = all.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()); val keys = all.getInsets(WindowInsetsCompat.Type.ime())
      val d = resources.displayMetrics.density
      // The keyboard takes its room from the page, then nothing of the lower bar is left.
      v.setPadding(0, 0, 0, keys.bottom)
      sizes = "${bars.top / d} ${if (keys.bottom > 0) 0f else bars.bottom / d}"
      webView.evaluateJavascript("dispatchEvent(new Event('appano-edges'))", null)
      all
    }
  }
  @Volatile private var sizes = "0 0"
  private inner class Edges {
    @JavascriptInterface fun sizes(): String = sizes
    @JavascriptInterface fun dark(yes: Boolean) = runOnUiThread { WindowCompat.getInsetsController(window, window.decorView).run { isAppearanceLightStatusBars = !yes; isAppearanceLightNavigationBars = (resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK) != android.content.res.Configuration.UI_MODE_NIGHT_YES } }
  }

  override fun onResume() { super.onResume(); front = true }
  override fun onPause() { front = false; super.onPause() }
  override fun onDestroy() { answered?.invoke(); if (here === this) here = null; super.onDestroy() }

  companion object {
    /** The open window, if there is one. */
    @Volatile var here: MainActivity? = null
    @Volatile var front = false
  }
}
