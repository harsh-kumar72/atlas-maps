package com.atlasmaps.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat
import androidx.core.os.CancellationSignal
import org.json.JSONObject

class MainActivity : ComponentActivity() {
    private lateinit var localServer: LocalAtlasServer
    private lateinit var webView: WebView
    private var pendingGeoCallback: GeolocationPermissions.Callback? = null
    private var pendingGeoOrigin: String? = null
    private var pendingBridgeLocationRequest: Boolean = false
    private val mainHandler = Handler(Looper.getMainLooper())

    private val locationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { grants ->
        val granted = grants[Manifest.permission.ACCESS_FINE_LOCATION] == true ||
            grants[Manifest.permission.ACCESS_COARSE_LOCATION] == true
        pendingGeoCallback?.invoke(pendingGeoOrigin, granted, false)
        pendingGeoCallback = null
        pendingGeoOrigin = null

        if (pendingBridgeLocationRequest) {
            pendingBridgeLocationRequest = false
            if (granted) {
                fetchNativeAndroidLocation()
            } else {
                deliverLocationToJs(ok = false, reason = "Location permission denied")
            }
        }
    }

    inner class AndroidLocationBridge {
        @JavascriptInterface
        fun requestLocation() {
            mainHandler.post {
                if (hasLocationPermission()) {
                    fetchNativeAndroidLocation()
                } else {
                    pendingBridgeLocationRequest = true
                    locationPermissionLauncher.launch(
                        arrayOf(
                            Manifest.permission.ACCESS_FINE_LOCATION,
                            Manifest.permission.ACCESS_COARSE_LOCATION
                        )
                    )
                }
            }
        }
    }

    private fun hasLocationPermission(): Boolean {
        val fine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED
        val coarse = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED
        return fine || coarse
    }

    @SuppressLint("MissingPermission")
    private fun fetchNativeAndroidLocation() {
        val lm = getSystemService(Context.LOCATION_SERVICE) as? LocationManager
        if (lm == null) {
            deliverLocationToJs(ok = false, reason = "Location service unavailable")
            return
        }
        val enabled = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            lm.isLocationEnabled
        } else {
            lm.isProviderEnabled(LocationManager.GPS_PROVIDER) ||
                lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)
        }
        if (!enabled) {
            deliverLocationToJs(ok = false, reason = "Phone GPS/Location is turned OFF")
            return
        }

        // Check fresh last-known fix (< 2 minutes) across providers
        val providers = buildList {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && lm.allProviders.contains(LocationManager.FUSED_PROVIDER)) {
                add(LocationManager.FUSED_PROVIDER)
            }
            if (lm.allProviders.contains(LocationManager.GPS_PROVIDER)) add(LocationManager.GPS_PROVIDER)
            if (lm.allProviders.contains(LocationManager.NETWORK_PROVIDER)) add(LocationManager.NETWORK_PROVIDER)
        }

        val now = System.currentTimeMillis()
        var freshest: Location? = null
        for (p in providers) {
            val loc = try {
                lm.getLastKnownLocation(p)
            } catch (_: Exception) {
                null
            }
            if (loc != null && now - loc.time < 120_000) {
                if (freshest == null || loc.accuracy < freshest.accuracy) {
                    freshest = loc
                }
            }
        }
        if (freshest != null) {
            deliverLocationToJs(
                ok = true,
                lat = freshest.latitude,
                lng = freshest.longitude,
                accuracy = freshest.accuracy.toDouble(),
                provider = "Android ${freshest.provider ?: "GPS"}"
            )
            return
        }

        val targetProvider = providers.firstOrNull()
        if (targetProvider == null) {
            deliverLocationToJs(ok = false, reason = "No location provider enabled")
            return
        }

        val cancelSignal = CancellationSignal()
        val timeoutTask = Runnable {
            cancelSignal.cancel()
            // Fall back to any older last-known location if active fix timed out
            val anyOld = providers.firstNotNullOfOrNull { p ->
                try { lm.getLastKnownLocation(p) } catch (_: Exception) { null }
            }
            if (anyOld != null) {
                deliverLocationToJs(
                    ok = true,
                    lat = anyOld.latitude,
                    lng = anyOld.longitude,
                    accuracy = anyOld.accuracy.toDouble(),
                    provider = "Android Last Known"
                )
            } else {
                deliverLocationToJs(ok = false, reason = "GPS signal timed out")
            }
        }
        mainHandler.postDelayed(timeoutTask, 7000)

        try {
            LocationManagerCompat.getCurrentLocation(
                lm,
                targetProvider,
                cancelSignal,
                ContextCompat.getMainExecutor(this)
            ) { location ->
                mainHandler.removeCallbacks(timeoutTask)
                if (location != null) {
                    deliverLocationToJs(
                        ok = true,
                        lat = location.latitude,
                        lng = location.longitude,
                        accuracy = location.accuracy.toDouble(),
                        provider = "Android ${location.provider ?: "GPS"}"
                    )
                } else {
                    deliverLocationToJs(ok = false, reason = "GPS fix unavailable")
                }
            }
        } catch (_: Exception) {
            mainHandler.removeCallbacks(timeoutTask)
            deliverLocationToJs(ok = false, reason = "GPS fix unavailable")
        }
    }

    private fun deliverLocationToJs(
        ok: Boolean,
        lat: Double = 0.0,
        lng: Double = 0.0,
        accuracy: Double = 0.0,
        provider: String = "",
        reason: String = ""
    ) {
        val json = JSONObject().apply {
            put("ok", ok)
            if (ok) {
                put("lat", lat)
                put("lng", lng)
                put("accuracy", accuracy)
                put("provider", provider)
            } else {
                put("reason", reason)
            }
        }.toString()
        mainHandler.post {
            webView.evaluateJavascript(
                "window.__onAtlasAndroidLocation && window.__onAtlasAndroidLocation($json);",
                null
            )
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        localServer = LocalAtlasServer(assets)
        val port = localServer.start()

        webView = WebView(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.setGeolocationEnabled(true)
            settings.allowFileAccess = true
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            addJavascriptInterface(AndroidLocationBridge(), "AtlasAndroid")
            webViewClient = WebViewClient()
            webChromeClient = object : WebChromeClient() {
                override fun onGeolocationPermissionsShowPrompt(
                    origin: String,
                    callback: GeolocationPermissions.Callback
                ) {
                    if (hasLocationPermission()) {
                        callback.invoke(origin, true, false)
                    } else {
                        pendingGeoOrigin = origin
                        pendingGeoCallback = callback
                        locationPermissionLauncher.launch(
                            arrayOf(
                                Manifest.permission.ACCESS_FINE_LOCATION,
                                Manifest.permission.ACCESS_COARSE_LOCATION
                            )
                        )
                    }
                }
            }
        }

        setContentView(webView)
        webView.loadUrl("http://127.0.0.1:$port/")

        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    if (webView.canGoBack()) {
                        webView.goBack()
                    } else {
                        finish()
                    }
                }
            }
        )
    }

    override fun onDestroy() {
        mainHandler.removeCallbacksAndMessages(null)
        webView.destroy()
        localServer.stop()
        super.onDestroy()
    }
}
