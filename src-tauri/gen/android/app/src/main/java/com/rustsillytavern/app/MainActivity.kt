package com.rustsillytavern.app

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.database.sqlite.SQLiteDatabase
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.util.Log
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import java.io.BufferedInputStream
import java.io.File
import java.io.FileOutputStream
import java.util.zip.ZipInputStream

class MainActivity : TauriActivity() {
  inner class KeepAliveJsBridge {
    @JavascriptInterface
    fun start(label: String?) {
      KeepAliveService.start(applicationContext, label ?: "Rust-SillyTavern 正在后台生成回复…")
    }

    @JavascriptInterface
    fun stop() {
      KeepAliveService.stop(applicationContext)
    }
  }

  inner class SystemUiJsBridge {
    @JavascriptInterface
    fun setSystemBars(bgColorHex: String?, isLight: Boolean) {
      applySystemBarAppearance(bgColorHex, isLight)
    }
  }

  inner class UpdaterJsBridge {
    @JavascriptInterface
    fun installApk(apkPath: String?): String {
      if (apkPath.isNullOrBlank()) return "ERROR:empty_path"
      val srcFile = File(apkPath)
      if (!srcFile.exists() || !srcFile.isFile) return "ERROR:file_not_found"

      return try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
          runOnUiThread {
            val settingsIntent = Intent(
              Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
              Uri.parse("package:$packageName"),
            ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            startActivity(settingsIntent)
          }
          return "NEED_PERMISSION"
        }

        // Copy verified APK into cacheDir/updates/ (explicitly exposed via FileProvider `<cache-path>`)
        val updatesCache = File(cacheDir, "updates")
        updatesCache.mkdirs()
        val stagedApk = File(updatesCache, "Rust-SillyTavern-update.apk")
        if (srcFile.canonicalPath != stagedApk.canonicalPath) {
          srcFile.copyTo(stagedApk, overwrite = true)
        }

        val apkUri = FileProvider.getUriForFile(
          this@MainActivity,
          "$packageName.fileprovider",
          stagedApk,
        )
        runOnUiThread {
          val installIntent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(apkUri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          }
          startActivity(installIntent)
        }
        "OK"
      } catch (e: Exception) {
        Log.e("RustSillyTavern", "Failed to launch APK installer", e)
        "ERROR:${e.message ?: "unknown"}"
      }
    }
  }

  private fun applySystemBarAppearance(bgColorHex: String?, isLight: Boolean) {
    runOnUiThread {
      val parsedColor = try {
        if (!bgColorHex.isNullOrBlank()) Color.parseColor(bgColorHex.trim()) else null
      } catch (_: Exception) {
        null
      } ?: if (isLight) Color.parseColor("#F5EADE") else Color.parseColor("#141824")

      window.decorView.setBackgroundColor(parsedColor)
      findViewById<View>(android.R.id.content)?.setBackgroundColor(parsedColor)

      val controller = WindowCompat.getInsetsController(window, window.decorView)
      controller.isAppearanceLightStatusBars = isLight
      controller.isAppearanceLightNavigationBars = isLight
    }
  }

  private fun installAdaptiveSafeAreaInsets() {
    val contentRoot = findViewById<View>(android.R.id.content) ?: return
    ViewCompat.setOnApplyWindowInsetsListener(contentRoot) { view, windowInsets ->
      val safe = windowInsets.getInsets(
        WindowInsetsCompat.Type.systemBars()
          or WindowInsetsCompat.Type.displayCutout()
          or WindowInsetsCompat.Type.ime()
      )
      if (view.paddingLeft != safe.left ||
        view.paddingTop != safe.top ||
        view.paddingRight != safe.right ||
        view.paddingBottom != safe.bottom
      ) {
        view.setPadding(safe.left, safe.top, safe.right, safe.bottom)
      }
      WindowInsetsCompat.CONSUMED
    }
    ViewCompat.requestApplyInsets(contentRoot)
  }

  private fun isDbEmptyOrMissing(dbFile: File): Boolean {
    if (!dbFile.exists() || dbFile.length() == 0L) return true
    var db: SQLiteDatabase? = null
    return try {
      db = SQLiteDatabase.openDatabase(dbFile.absolutePath, null, SQLiteDatabase.OPEN_READONLY)
      var total = 0L
      for (table in arrayOf("presets", "characters", "worldbooks", "personas")) {
        db.rawQuery("SELECT COUNT(*) FROM $table", null).use { cursor ->
          if (cursor.moveToFirst()) {
            total += cursor.getLong(0)
          }
        }
      }
      total == 0L
    } catch (_: Exception) {
      // If DB is corrupt or uninitialized, safe to re-seed cleanly
      true
    } finally {
      try {
        db?.close()
      } catch (_: Exception) {
        // ignore
      }
    }
  }

  /**
   * For preloaded test APKs containing `assets/preload.zip`, extracts bundled presets,
   * third-party extensions, themes, worldbooks, and cards into Tauri's `app_data_dir`
   * BEFORE the Rust SQLite/Axum server initializes. Clean APKs omit `preload.zip` and return immediately.
   */
  private fun seedPreloadBundleIfPresent() {
    val assetName = "preload.zip"
    val rootAssets = try {
      assets.list("") ?: emptyArray()
    } catch (_: Exception) {
      emptyArray()
    }
    if (!rootAssets.contains(assetName)) {
      return
    }

    val targetDataDir = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      dataDir
    } else {
      File(applicationInfo.dataDir)
    }
    val markerFile = File(targetDataDir, ".rst-preload-applied")
    if (markerFile.exists()) {
      return
    }

    try {
      targetDataDir.mkdirs()
      val rootCanonical = targetDataDir.canonicalPath
      val dbFile = File(targetDataDir, "rust-sillytavern.db")
      val shouldSeedDb = isDbEmptyOrMissing(dbFile)

      if (shouldSeedDb) {
        dbFile.delete()
        File(targetDataDir, "rust-sillytavern.db-wal").delete()
        File(targetDataDir, "rust-sillytavern.db-shm").delete()
      }

      assets.open(assetName).use { rawStream ->
        ZipInputStream(BufferedInputStream(rawStream)).use { zis ->
          val buffer = ByteArray(64 * 1024)
          while (true) {
            val entry = zis.nextEntry ?: break
            val relName = entry.name.replace('\\', '/').trimStart('/')
            if (relName.isEmpty() || relName.contains("..")) {
              zis.closeEntry()
              continue
            }
            val lower = relName.lowercase()
            // Defense-in-depth: never extract secrets or transient WAL/SHM files
            if (lower == "secrets.json" || lower.endsWith("/secrets.json") ||
                lower.endsWith(".db-wal") || lower.endsWith(".db-shm")
            ) {
              zis.closeEntry()
              continue
            }
            if (!shouldSeedDb && lower == "rust-sillytavern.db") {
              zis.closeEntry()
              continue
            }

            val outFile = File(targetDataDir, relName)
            val outCanonical = outFile.canonicalPath
            if (outCanonical != rootCanonical && !outCanonical.startsWith(rootCanonical + File.separator)) {
              zis.closeEntry()
              continue
            }

            if (entry.isDirectory) {
              outFile.mkdirs()
            } else {
              if (!shouldSeedDb && outFile.exists()) {
                zis.closeEntry()
                continue
              }
              outFile.parentFile?.mkdirs()
              FileOutputStream(outFile).use { fos ->
                while (true) {
                  val read = zis.read(buffer)
                  if (read <= 0) break
                  fos.write(buffer, 0, read)
                }
              }
            }
            zis.closeEntry()
          }
        }
      }

      markerFile.writeText("preloaded=true\n")
      Log.i("RustSillyTavern", "Preload bundle extracted cleanly into $rootCanonical (seedDb=$shouldSeedDb)")
    } catch (e: Exception) {
      Log.e("RustSillyTavern", "Failed to extract preload.zip", e)
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    seedPreloadBundleIfPresent()
    enableEdgeToEdge()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      window.attributes.layoutInDisplayCutoutMode =
        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      window.attributes.layoutInDisplayCutoutMode =
        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
    }
    super.onCreate(savedInstanceState)

    applySystemBarAppearance("#141824", false)
    installAdaptiveSafeAreaInsets()

    // Request notification permission on Android 13+ for Foreground Service indicator
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
          != PackageManager.PERMISSION_GRANTED
      ) {
        ActivityCompat.requestPermissions(
          this,
          arrayOf(Manifest.permission.POST_NOTIFICATIONS),
          1001,
        )
      }
    }
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    findViewById<View>(android.R.id.content)?.let { ViewCompat.requestApplyInsets(it) }
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    webView.overScrollMode = View.OVER_SCROLL_NEVER
    webView.setBackgroundColor(Color.TRANSPARENT)
    webView.settings.apply {
      domStorageEnabled = true
      databaseEnabled = true
      allowFileAccess = true
      allowContentAccess = true
      mediaPlaybackRequiresUserGesture = false
      useWideViewPort = true
      loadWithOverviewMode = true
      setSupportZoom(false)
      builtInZoomControls = false
      displayZoomControls = false
    }
    webView.addJavascriptInterface(KeepAliveJsBridge(), "__RST_ANDROID_KEEPALIVE__")
    webView.addJavascriptInterface(SystemUiJsBridge(), "__RST_ANDROID_UI__")
    webView.addJavascriptInterface(UpdaterJsBridge(), "__RST_ANDROID_UPDATER__")
    findViewById<View>(android.R.id.content)?.let { ViewCompat.requestApplyInsets(it) }
  }

  override fun onDestroy() {
    KeepAliveService.stop(applicationContext)
    super.onDestroy()
  }
}
