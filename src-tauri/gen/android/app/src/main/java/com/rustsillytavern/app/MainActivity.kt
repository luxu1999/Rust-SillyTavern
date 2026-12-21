package com.rustsillytavern.app

import android.Manifest
import android.content.pm.PackageManager
import android.database.sqlite.SQLiteDatabase
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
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
    super.onCreate(savedInstanceState)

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

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    webView.settings.apply {
      domStorageEnabled = true
      databaseEnabled = true
      allowFileAccess = true
      allowContentAccess = true
      mediaPlaybackRequiresUserGesture = false
    }
    webView.addJavascriptInterface(KeepAliveJsBridge(), "__RST_ANDROID_KEEPALIVE__")
  }

  override fun onDestroy() {
    KeepAliveService.stop(applicationContext)
    super.onDestroy()
  }
}
