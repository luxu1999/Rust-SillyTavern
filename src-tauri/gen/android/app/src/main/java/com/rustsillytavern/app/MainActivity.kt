package com.rustsillytavern.app

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat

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

  override fun onCreate(savedInstanceState: Bundle?) {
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
