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
import dev.stride.next.data.AndroidConfigStore
import dev.stride.next.data.ProfileRepository
import dev.stride.next.engine.EngineState
import dev.stride.next.session.SessionCoordinator
import org.json.JSONObject
import java.io.File
import java.util.concurrent.atomic.AtomicReference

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

        // UI v2 Single-Shell entry point
        private const val UI_ENTRY_URL = "file:///android_asset/app/index.html"
    }

    private lateinit var web: WebView
    private val box: TreadmillBox by lazy { TreadmillBox.get(this) }
    private val repo: ProfileRepository by lazy { ProfileRepository(AndroidConfigStore(this)) }
    private val strap: HeartRate by lazy {
        HeartRate(applicationContext) { bpm -> coordinator.onExternalBpm(bpm) }
    }
    private val coordinator: SessionCoordinator by lazy {
        SessionCoordinator(box, repo, strap)
    }

    private val boxListener = TreadmillBox.Listener { state, usb ->
        pushStateOnUi(state, usb)
    }

    /** « Test développeur » — observer-only physical test bench (never commands the engine). */
    private val labLazy = lazy {
        val base = getExternalFilesDir("lab") ?: File(filesDir, "lab")
        base.mkdirs()
        PhysicalLab(base, box, labBuildInfo(), TAG)
    }
    private val lab by labLazy

    /** Scenario ids requested by `tools/lab/lab-run.sh` via `am start --es lab S1,S2`. */
    private val labAutostart = AtomicReference("")

    /**
     * Two-stage screen sleep (MediaTek Android 7.0 safe):
     *   0 = awake (configured brightness)
     *   1 = Stage 1 dim clock (0.02f)
     *   2 = Stage 2 backlight floor (0.004f = 1/255, pure black, idle 5 Hz repaints paused;
     *       deliberately keeps FLAG_KEEP_SCREEN_ON so the mtk-tpd touch controller stays awake)
     */
    @Volatile private var sleepStage = 0
    private val mainHandler by lazy { Handler(Looper.getMainLooper()) }
    private val deepSleepRunnable = Runnable { enterDeepSleep() }

    private fun labBuildInfo(): JSONObject = JSONObject()
        .put("version", BuildConfig.VERSION_NAME)
        .put("build", BuildConfig.VERSION_CODE)
        .put("commit", BuildConfig.GIT_COMMIT)
        .put("dirty", BuildConfig.GIT_DIRTY)
        .put("engineHash", box.engineHash)
        .put("coreHash", box.coreHash)
        .put("debug", BuildConfig.DEBUG)
        .put("android", Build.VERSION.RELEASE)

    private fun buildMetadataMap(): Map<String, Any?> = linkedMapOf(
        "version" to BuildConfig.VERSION_NAME,
        "build" to BuildConfig.VERSION_CODE,
        "commit" to BuildConfig.GIT_COMMIT,
        "dirty" to BuildConfig.GIT_DIRTY,
        "debug" to BuildConfig.DEBUG,
        "android" to Build.VERSION.RELEASE,
    )

    private fun captureLabIntent(i: Intent?) {
        val req = i?.getStringExtra("lab")?.trim().orEmpty()
        if (req.isNotEmpty()) {
            val clean = req.replace(Regex("[^A-Za-z0-9_,*-]"), "").take(200)
            labAutostart.set(clean)
            Log.e(TAG, "LAB autostart requested: $clean")
        }
    }

    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        captureLabIntent(intent)
        if (labAutostart.get().isNotEmpty() && ::web.isInitialized) {
            web.evaluateJavascript("window.STRIDE_LAB && window.STRIDE_LAB.autostart()", null)
        }
    }

    private val bridgeHost = object : BridgeHost {
        override fun applyBrightness() = this@MainActivity.applyBrightness()

        override fun dimScreen(on: Boolean) {
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                mainHandler.removeCallbacks(deepSleepRunnable)
                if (on) {
                    if (sleepStage == 0) {
                        sleepStage = 1
                        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                        window.attributes = window.attributes.apply {
                            screenBrightness = 0.02f
                        }
                        Log.i(TAG, "sleep: stage 1 (dim clock); deep sleep in ${DEEP_SLEEP_AFTER_DIM_MS / 1000}s")
                    }
                    if (sleepStage == 1) {
                        mainHandler.postDelayed(deepSleepRunnable, DEEP_SLEEP_AFTER_DIM_MS)
                    }
                } else {
                    val was = sleepStage
                    sleepStage = 0
                    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    window.attributes = window.attributes.apply {
                        screenBrightness = repo.global().brightnessFloat()
                    }
                    if (was == 2 && ::web.isInitialized) {
                        web.evaluateJavascript("window.STRIDE_OVERLAYS && window.STRIDE_OVERLAYS.setDeepSleep(false)", null)
                    }
                    if (was > 0) Log.i(TAG, "sleep: awake (from stage $was)")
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
            runOnUiThread { finish() }
        }

        override fun buildMetadata(): Map<String, Any?> = buildMetadataMap()

        override fun labScenarios(): String = try {
            assets.open("lab/scenarios.json").bufferedReader(Charsets.UTF_8).use { it.readText() }
        } catch (e: Exception) {
            Log.e(TAG, "LAB: cannot read scenarios.json: ${e.message}")
            "{\"scenarios\":[]}"
        }

        override fun labBuild(): String =
            labBuildInfo().put("maxTestKph", PhysicalLab.MAX_TEST_KPH).toString()

        override fun labAutostart(): String = labAutostart.getAndSet("")

        override fun labStartRun(ids: String, language: String): String =
            lab.startRun(ids, language)

        override fun labBegin(id: String) = lab.beginScenario(id)
        override fun labMark(text: String) = lab.mark(text)
        override fun labEnd(id: String, resultJson: String) = lab.endScenario(id, resultJson)
        override fun labFinish(summaryJson: String): String = lab.finishRun(summaryJson)
        override fun labReports(): String = lab.listReports()
    }

    private val bridge: AppBridge by lazy {
        AppBridge(box, repo, coordinator, bridgeHost)
    }

    @SuppressLint("SetJavaScriptEnabled", "AddJavascriptInterface")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)

        captureLabIntent(intent)
        applyBrightness()

        web = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            setBackgroundColor(0xFF050B1F.toInt())
            addJavascriptInterface(bridge, "Stride")
            webChromeClient = object : WebChromeClient() {
                override fun onConsoleMessage(cm: ConsoleMessage): Boolean {
                    Log.i("StrideNextJS", "${cm.sourceId()}:${cm.lineNumber()} [${cm.messageLevel()}] ${cm.message()}")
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
        window.attributes = window.attributes.apply {
            screenBrightness = 0.004f
        }
        if (::web.isInitialized) {
            web.evaluateJavascript("window.STRIDE_OVERLAYS && window.STRIDE_OVERLAYS.setDeepSleep(true)", null)
        }
        Log.i(TAG, "sleep: stage 2 (backlight floor 1/255, idle 5 Hz repaints paused)")
    }

    override fun onDestroy() {
        mainHandler.removeCallbacks(deepSleepRunnable)
        box.removeListener(boxListener)
        if (labLazy.isInitialized()) try { lab.shutdown() } catch (_: Throwable) {}
        coordinator.shutdown()
        if (::web.isInitialized) {
            try {
                web.removeJavascriptInterface("Stride")
                web.stopLoading()
                web.loadUrl("about:blank")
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
            mainHandler.removeCallbacks(deepSleepRunnable)
            val was = sleepStage
            sleepStage = 0
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            window.attributes = window.attributes.apply {
                screenBrightness = repo.global().brightnessFloat()
            }
            web.evaluateJavascript("window.STRIDE_OVERLAYS && window.STRIDE_OVERLAYS.wakeFromSleep()", null)
            Log.i(TAG, "sleep: woken by hardware event from stage $was (dmk=${state.dmk}, mode=${state.mode})")
        } else if (sleepStage == 2) {
            // Pause 5 Hz idle WebView repaints during Stage 2 deep sleep
            return
        }
        val active = coordinator.activeProfile()
        val who = active?.name.orEmpty()
        val unit = active?.effectiveSpeedUnit() ?: "kph"
        val json = state.toJson(who = who, speedUnit = unit)
        web.evaluateJavascript("window.render && window.render($json,\"${usb.name}\")", null)
    }

    private fun applyBrightness() = runOnUiThread {
        if (isFinishing || isDestroyed || sleepStage > 0) return@runOnUiThread
        window.attributes = window.attributes.apply {
            screenBrightness = repo.global().brightnessFloat()
        }
    }

    private fun ensureScanPermission(): Boolean {
        if (Build.VERSION.SDK_INT < 23) return true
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
