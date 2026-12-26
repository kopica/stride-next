package dev.stride.next

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.WebChromeClient
import android.webkit.WebView
import dev.stride.next.bridge.AppBridge
import dev.stride.next.bridge.BridgeHost
import dev.stride.next.core.TreadmillBox
import dev.stride.next.core.UsbLinkState
import dev.stride.next.data.ProfileRepository
import dev.stride.next.diag.AppLog
import dev.stride.next.engine.EngineState
import dev.stride.next.session.SessionCoordinator

/**
 * STRIDE Next — Replaceable UI shell (`:app`).
 *
 * Contains zero USB, motor protocol, crash-recorder, or hardware lifecycle logic:
 * everything critical is owned by the frozen [TreadmillBox] (`:core-android` + `:engine`).
 * This Activity hosts the WebView shell, delegates profile persistence to [ProfileRepository],
 * coordinates active-user BLE/workout config through [SessionCoordinator], and exposes the
 * structured [AppBridge] (`window.Stride`).
 */
class MainActivity : Activity() {

    companion object {
        const val TAG = "StrideNext"
        const val SCAN_PERMISSION = 1

        /** Stage 1 (dim clock at 2%) lasts this long before Stage 2 (1/255 pure black). */
        const val DEEP_SLEEP_AFTER_DIM_MS = 2 * 60_000L

        private const val KEY_ACTIVE_PROFILE_ID = "active_profile_id"

        // UI v2 Single-Shell entry point
        private const val UI_ENTRY_URL = "file:///android_asset/app/index.html"
    }

    private lateinit var web: WebView
    private val services: StrideAppServices by lazy { StrideAppServices.get(this) }
    private val box: TreadmillBox get() = services.box
    private val repo: ProfileRepository get() = services.repo
    private val coordinator: SessionCoordinator get() = services.coordinator

    private val boxListener = TreadmillBox.Listener { state, usb ->
        pushStateOnUi(state, usb)
    }

    /** Debug-only « Test développeur » hook (no-op in release builds). */
    private val labSupport by lazy { LabSupport(this, box, coordinator, ::buildMetadataMap) }

    /**
     * Two-stage screen sleep (MediaTek Android 7.0 safe, main-thread only):
     *   0 = awake (configured brightness)
     *   1 = Stage 1 dim clock (0.02f)
     *   2 = Stage 2 backlight floor (0.004f = 1/255, pure black, idle 5 Hz repaints paused;
     *       deliberately keeps FLAG_KEEP_SCREEN_ON so the mtk-tpd touch controller stays awake)
     */
    private var sleepStage = 0
    private val mainHandler by lazy { Handler(Looper.getMainLooper()) }
    private val deepSleepRunnable = Runnable { enterDeepSleep() }

    private fun buildMetadataMap(): Map<String, Any?> = linkedMapOf(
        "version" to BuildConfig.VERSION_NAME,
        "build" to BuildConfig.VERSION_CODE,
        "commit" to BuildConfig.GIT_COMMIT,
        "dirty" to BuildConfig.GIT_DIRTY,
        "debug" to BuildConfig.DEBUG,
        "android" to Build.VERSION.RELEASE,
    )

    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        if (!intent?.getStringExtra("lab").isNullOrBlank() && sleepStage > 0) {
            wakeScreenOnUi(notifyJsWake = true, noSuppress = true, reason = "lab intent")
        }
        labSupport.onNewIntent(intent, if (::web.isInitialized) web else null)
    }

    private fun wakeScreenOnUi(notifyJsWake: Boolean, noSuppress: Boolean, reason: String) {
        mainHandler.removeCallbacks(deepSleepRunnable)
        val was = sleepStage
        sleepStage = 0
        setWindowBrightness(repo.global().brightnessFloat())
        if (::web.isInitialized) {
            if (notifyJsWake) {
                web.evaluateJavascript(
                    "window.STRIDE_OVERLAYS && window.STRIDE_OVERLAYS.wakeFromSleep(true,$noSuppress)",
                    null,
                )
            } else if (was == 2) {
                web.evaluateJavascript(
                    "window.STRIDE_OVERLAYS && window.STRIDE_OVERLAYS.setDeepSleep(false)",
                    null,
                )
            }
        }
        if (was > 0) {
            val msg = "sleep: awake ($reason, from stage $was)"
            Log.i(TAG, msg)
            AppLog.i("APP", msg)
        }
    }

    private fun setWindowBrightness(brightness: Float) {
        window.attributes = window.attributes.apply {
            screenBrightness = brightness
        }
    }

    private val bridgeHost = object : BridgeHost {
        override fun applyBrightness() = this@MainActivity.applyBrightness()

        override fun dimScreen(on: Boolean) {
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                mainHandler.removeCallbacks(deepSleepRunnable)
                if (on) {
                    val st = box.currentState()
                    if (st.hasActiveSession || st.dmk) {
                        wakeScreenOnUi(notifyJsWake = true, noSuppress = true, reason = "dim rejected: active/dmk")
                        return@runOnUiThread
                    }
                    if (sleepStage == 0) {
                        sleepStage = 1
                        setWindowBrightness(0.02f)
                        val msg = "sleep: stage 1 (dim clock); deep sleep in ${DEEP_SLEEP_AFTER_DIM_MS / 1000}s"
                        Log.i(TAG, msg)
                        AppLog.i("APP", msg)
                    }
                    if (sleepStage == 1) {
                        mainHandler.postDelayed(deepSleepRunnable, DEEP_SLEEP_AFTER_DIM_MS)
                    }
                } else {
                    wakeScreenOnUi(notifyJsWake = false, noSuppress = false, reason = "js dim(false)")
                }
            }
        }

        override fun requestHrScan() {
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                if (ensureScanPermission()) coordinator.startHrScan()
            }
        }

        override fun quitApp() {
            runOnUiThread { exitToAndroidLauncher() }
        }

        override fun buildMetadata(): Map<String, Any?> = buildMetadataMap()
    }

    private val bridge: AppBridge by lazy {
        AppBridge(box, repo, coordinator, bridgeHost)
    }

    @SuppressLint("SetJavaScriptEnabled", "AddJavascriptInterface")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        AppLog.i("APP", "MainActivity onCreate (restored=${savedInstanceState != null}, active=${coordinator.activeProfileId()})")

        if (coordinator.activeProfileId() == null) {
            savedInstanceState?.getString(KEY_ACTIVE_PROFILE_ID)?.takeIf { it.isNotBlank() }?.let { id ->
                coordinator.selectProfile(id, force = true)
            }
        } else {
            coordinator.refreshActiveProfile()
        }

        applyBrightness()

        web = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            setBackgroundColor(0xFF050B1F.toInt())
            addJavascriptInterface(bridge, "Stride")
            labSupport.attach(this, intent)
            webChromeClient = object : WebChromeClient() {
                override fun onConsoleMessage(cm: ConsoleMessage): Boolean {
                    val line = "${cm.sourceId()}:${cm.lineNumber()} [${cm.messageLevel()}] ${cm.message()}"
                    Log.i("StrideNextJS", line)
                    when (cm.messageLevel()) {
                        ConsoleMessage.MessageLevel.ERROR -> AppLog.e("JS", line)
                        ConsoleMessage.MessageLevel.WARNING -> AppLog.w("JS", line)
                        else -> {}
                    }
                    return true
                }
            }
            loadUrl(UI_ENTRY_URL)
        }
        setContentView(web)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        applyImmersiveMode()

        box.addListener(boxListener)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        coordinator.activeProfileId()?.let { outState.putString(KEY_ACTIVE_PROFILE_ID, it) }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        // Kiosk console: never tear down the active UI/BLE session on Back key; exit only via quitApp().
    }

    override fun onResume() {
        super.onResume()
        applyImmersiveMode()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) applyImmersiveMode()
    }

    @Suppress("DEPRECATION")
    private fun applyImmersiveMode() {
        window.decorView.systemUiVisibility =
            View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
    }

    private fun enterDeepSleep() {
        if (isFinishing || isDestroyed || sleepStage != 1) return
        val st = box.currentState()
        if (st.hasActiveSession || st.dmk) return
        sleepStage = 2
        // 0.004f (~1/255) hits the hardware floor on MediaTek without truncating to 0
        // (0.0f is treated by Android as "no override" and snaps back to system brightness).
        // Keep FLAG_KEEP_SCREEN_ON so the touch controller stays powered to wake on tap.
        setWindowBrightness(0.004f)
        if (::web.isInitialized) {
            web.evaluateJavascript("window.STRIDE_OVERLAYS && window.STRIDE_OVERLAYS.setDeepSleep(true)", null)
        }
        val msg = "sleep: stage 2 (backlight floor 1/255, idle 5 Hz repaints paused)"
        Log.i(TAG, msg)
        AppLog.i("APP", msg)
    }

    private fun exitToAndroidLauncher() {
        if (isFinishing || isDestroyed || box.currentState().hasActiveSession) return
        mainHandler.removeCallbacks(deepSleepRunnable)
        sleepStage = 0
        setWindowBrightness(WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE)
        val homeIntent = Intent(Intent.ACTION_MAIN).apply {
            addCategory(Intent.CATEGORY_HOME)
        }
        @Suppress("DEPRECATION")
        val others = packageManager.queryIntentActivities(homeIntent, PackageManager.MATCH_DEFAULT_ONLY)
            .mapNotNull { it.activityInfo }
            .filter { it.packageName != packageName }
        val target = others.firstOrNull { it.packageName.contains("launcher", ignoreCase = true) }
            ?: others.firstOrNull()
        val launched = try {
            if (target != null) {
                val launch = Intent(Intent.ACTION_MAIN).apply {
                    addCategory(Intent.CATEGORY_HOME)
                    setClassName(target.packageName, target.name)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
                }
                startActivity(launch)
            } else {
                startActivity(
                    Intent(android.provider.Settings.ACTION_SETTINGS).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                )
            }
            true
        } catch (t: Throwable) {
            Log.w(TAG, "exitToAndroidLauncher: failed to start fallback launcher", t)
            false
        }
        if (launched) {
            finish()
        } else {
            setWindowBrightness(repo.global().brightnessFloat())
        }
    }

    override fun onDestroy() {
        mainHandler.removeCallbacks(deepSleepRunnable)
        box.removeListener(boxListener)
        labSupport.detach(if (::web.isInitialized) web else null)
        if (!isChangingConfigurations && !box.currentState().hasActiveSession) {
            AppLog.i("APP", "MainActivity onDestroy (idle -> shutdown BLE)")
            coordinator.shutdown()
            AppLog.flush()
        } else {
            AppLog.i("APP", "MainActivity onDestroy (preserving services: cfg=$isChangingConfigurations active=${box.currentState().hasActiveSession})")
        }
        if (::web.isInitialized) {
            try {
                web.removeJavascriptInterface("Stride")
                web.webChromeClient = null
                web.stopLoading()
                (web.parent as? ViewGroup)?.removeView(web)
                web.destroy()
            } catch (_: Throwable) {}
        }
        super.onDestroy()
    }

    private fun pushStateOnUi(state: EngineState, usb: UsbLinkState) {
        if (isFinishing || isDestroyed || !::web.isInitialized) return
        if (sleepStage > 0 && (state.hasActiveSession || state.dmk)) {
            // Physical START or DMK safety key immediately wakes the console from sleep
            wakeScreenOnUi(
                notifyJsWake = true,
                noSuppress = true,
                reason = "hardware event dmk=${state.dmk} mode=${state.mode}",
            )
        } else if (sleepStage == 2) {
            // Pause 5 Hz idle WebView repaints during Stage 2 deep sleep
            return
        }
        val json = state.toJson(who = "", speedUnit = "kph")
        web.evaluateJavascript("window.render && window.render($json,\"${usb.name}\")", null)
    }

    private fun applyBrightness() = runOnUiThread {
        if (isFinishing || isDestroyed || sleepStage > 0) return@runOnUiThread
        setWindowBrightness(repo.global().brightnessFloat())
    }

    private fun ensureScanPermission(): Boolean {
        val perms = if (Build.VERSION.SDK_INT >= 31) {
            arrayOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT)
        } else {
            arrayOf(Manifest.permission.ACCESS_COARSE_LOCATION)
        }
        val missing = perms.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (missing.isEmpty()) return true
        requestPermissions(missing.toTypedArray(), SCAN_PERMISSION)
        return false
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<out String>, results: IntArray) {
        super.onRequestPermissionsResult(code, permissions, results)
        if (code == SCAN_PERMISSION && results.isNotEmpty() &&
            results.all { it == PackageManager.PERMISSION_GRANTED }
        ) {
            coordinator.startHrScan()
        }
    }
}
