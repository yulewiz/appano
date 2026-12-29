package app.appano

import android.Manifest
import android.annotation.SuppressLint
import android.app.ActivityManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONObject
import java.io.File
import java.security.KeyStore
import java.util.concurrent.CountDownLatch
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** What src-tauri/src/droid.rs asks for, and the way into it. The names are used from there: see proguard-rules.pro. */
@SuppressLint("StaticFieldLeak")
object Native {
  private const val KEY = "appano"
  private const val NEWS = "news"
  private const val ASKED = "asked"
  /** The application, never a window. */
  private lateinit var app: Context

  @JvmStatic private external fun hello()
  @JvmStatic external fun begin(file: String, lang: String): String?
  @JvmStatic external fun answer(cmd: String, args: String): String
  @JvmStatic external fun stop(now: Boolean)

  /** Before anything else, from the window or from a look without one. */
  fun prepare(context: Context) {
    if (::app.isInitialized) return
    app = context.applicationContext
    System.loadLibrary("appano_lib")
    hello()
  }

  fun folder(): File = File(app.dataDir, "Appano")

  // The secrets: locked with a key that never leaves the phone's Keystore.

  private fun vault() = app.getSharedPreferences("vault", Context.MODE_PRIVATE)
  private fun key(): SecretKey {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (store.getKey(KEY, null) as? SecretKey)?.let { return it }
    val about = KeyGenParameterSpec.Builder(KEY, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build()
    return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply { init(about) }.generateKey()
  }

  @JvmStatic fun put(name: String, value: String): String? {
    val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
    val out = Base64.encodeToString(c.iv + c.doFinal(value.toByteArray()), Base64.NO_WRAP)
    return if (vault().edit().putString(name, out).commit()) "" else null
  }

  @JvmStatic fun get(name: String): String? {
    val b = Base64.decode(vault().getString(name, null) ?: return null, Base64.NO_WRAP)
    val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, b, 0, 12)) }
    return String(c.doFinal(b, 12, b.size - 12))
  }

  @JvmStatic fun drop(name: String): String? {
    vault().edit().remove(name).commit()
    return ""
  }

  // News while Appano is closed.

  private fun allowed() = NotificationManagerCompat.from(app).areNotificationsEnabled()

  /** `ask` puts the phone's own question first and waits for the answer. Never on the main thread. */
  @JvmStatic fun ring(how: String): String? {
    if (how == "ask") {
      if (Build.VERSION.SDK_INT >= 33 && app.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
        val done = CountDownLatch(1)
        MainActivity.here?.askToSpeak { done.countDown() } ?: done.countDown()
        done.await()
      }
      vault().edit().putBoolean(ASKED, true).commit()
    }
    if (how == "settings") app.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", app.packageName, null)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    val state = if (!vault().getBoolean(ASKED, false)) "ask" else if (allowed()) "on" else "off"
    if (state == "on") LookWorker.plan(app)
    val may = !(app.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).isBackgroundRestricted
    val last = runCatching { JSONObject(File(folder(), "look.json").readText()).getLong("at") }.getOrNull()
    return JSONObject().put("state", state).put("may", may).put("at", last ?: JSONObject.NULL).toString()
  }

  @SuppressLint("MissingPermission")
  fun say(title: String, body: String) {
    if (!allowed()) return
    val m = NotificationManagerCompat.from(app)
    m.createNotificationChannel(NotificationChannel(NEWS, app.getString(R.string.news), NotificationManager.IMPORTANCE_DEFAULT))
    val open = PendingIntent.getActivity(app, 0, Intent(app, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE)
    // The same news a second time takes the place of the first.
    m.notify("$title\n$body".hashCode(), NotificationCompat.Builder(app, NEWS).setSmallIcon(R.drawable.ic_news).setColor(0xFFFFC917.toInt())
      .setContentTitle(title).setContentText(body).setStyle(NotificationCompat.BigTextStyle().bigText(body)).setContentIntent(open).setAutoCancel(true).build())
  }
}
