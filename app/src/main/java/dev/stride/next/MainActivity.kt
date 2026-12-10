package dev.stride.next

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.ActivityManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.view.View
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView
import dev.stride.next.engine.EngineState
import dev.stride.next.engine.FlightRecorder
import dev.stride.next.engine.TreadmillController
import dev.stride.next.engine.TreadmillEngine
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

/**
 * STRIDE Next — Thin UI host.
 *
 * All FitPro binary framing, safety firewalling, physical button precedence,
 * and workout state live inside the pure-JVM `:engine` module ([TreadmillEngine]).
 * This Activity solely binds Android USB/BLE, [Settings], black-box flight dump
 * hooks, and the WebView HUD to [TreadmillController].
 */
class MainActivity : Activity() {

    companion object {
        const val TAG = UsbFitProTransport.TAG
        const val ACTION_USB_PERMISSION = "dev.stride.next.USB_PERMISSION"
        const val ACTION_DUMP_FLIGHTBOX = "dev.stride.next.DUMP_FLIGHTBOX"
        const val SCAN_PERMISSION = 1
        const val SIBLING_PACKAGE = "dev.stride.hud"
        @Volatile private var crashHookInstalled = false
    }

    private lateinit var web: WebView
    private val cfg by lazy { Settings(this) }
    private val strap by lazy { HeartRate(this) }
    private val usbTransport by lazy { UsbFitProTransport(this) }
    private val flightPersistence by lazy { AndroidFlightPersistence(filesDir, TAG) }
    private val uiDispatcher by lazy { ConflatedUiDispatcher(this) { pushStateOnUi(it) } }
    @Volatile private var walker = ""

    private val recorder by lazy {
        FlightRecorder(
            capacity = 3000,
            dumpSink = { reason, jsonl -> flightPersistence.dumpJsonl(reason, jsonl) },
            incidentSink = { monoMs, wallMs, line -> flightPersistence.recordIncident(monoMs, wallMs, line) },
        )
    }

    /** « Test développeur » — observer-only physical test bench (never commands the engine). */
    private val labLazy = lazy {
        val base = getExternalFilesDir("lab") ?: java.io.File(filesDir, "lab")
        base.mkdirs()
        PhysicalLab(base, recorder, labBuildInfo())
    }
    private val lab by labLazy

    /** Scenario ids requested by `tools/lab/lab-run.sh` via `am start --es lab S1,S2`. */
    @Volatile private var labAutostart = ""

    private fun labBuildInfo(): JSONObject = JSONObject()
        .put("version", BuildConfig.VERSION_NAME)
        .put("build", BuildConfig.VERSION_CODE)
        .put("commit", BuildConfig.GIT_COMMIT)
        .put("dirty", BuildConfig.GIT_DIRTY)
        .put("engineHash", BuildConfig.ENGINE_HASH)
        .put("debug", BuildConfig.DEBUG)
        .put("android", Build.VERSION.RELEASE)

    private fun captureLabIntent(i: Intent?) {
        val req = i?.getStringExtra("lab")?.trim().orEmpty()
        if (req.isNotEmpty()) {
            labAutostart = req.replace(Regex("[^A-Za-z0-9_,*-]"), "").take(200)
            Log.e(TAG, "LAB autostart requested: $labAutostart")
        }
    }

    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        captureLabIntent(intent)
        if (labAutostart.isNotEmpty() && ::web.isInitialized) {
            web.evaluateJavascript("window.STRIDE_LAB && window.STRIDE_LAB.autostart()", null)
        }
    }

    private val engine: TreadmillController by lazy {
        TreadmillEngine(
            rawTransport = usbTransport,
            clock = AndroidEngineClock(),
            logger = AndroidEngineLogger(TAG),
            flightRecorder = recorder,
            warmupMsProvider = { cfg.warmupMs() },
            warmupKphProvider = { cfg.warmupKph() },
            pulseProvider = { boardPulse -> pulseNow(boardPulse) },
            onState = { state -> uiDispatcher.dispatch(state) },
        )
    }

    private val permissionReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action != ACTION_USB_PERMISSION) return
            val granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)
            @Suppress("DEPRECATION")
            val device: UsbDevice? = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE)
            if (granted && device != null) {
                stopSiblingBackgroundApp()
                openAndStartEngine(device)
            } else Log.w(TAG, "USB permission denied")
        }
    }

    private val dumpReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action != ACTION_DUMP_FLIGHTBOX) return
            val path = engine.dumpFlightBox("adb")
            if (path == null) Log.e(TAG, "FLIGHTBOX DUMP FAILED")
        }
    }

    @SuppressLint("SetJavaScriptEnabled", "AddJavascriptInterface")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        installCrashRecorderHook()

        walker = cfg.defaultWalker()
        captureLabIntent(intent)
        applyBrightness()

        web = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            setBackgroundColor(0xFF050B1F.toInt())
            addJavascriptInterface(Bridge(), "Stride")
            webChromeClient = object : WebChromeClient() {
                override fun onConsoleMessage(cm: ConsoleMessage): Boolean {
                    Log.i("StrideNextJS", "${cm.sourceId()}:${cm.lineNumber()} [${cm.messageLevel()}] ${cm.message()}")
                    return true
                }
            }
            loadUrl("file:///android_asset/ui/index.html")
        }
        setContentView(web)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        @Suppress("DEPRECATION")
        window.decorView.systemUiVisibility =
            View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY

        val usbFilter = IntentFilter(ACTION_USB_PERMISSION)
        val dumpFilter = IntentFilter(ACTION_DUMP_FLIGHTBOX)
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(permissionReceiver, usbFilter, Context.RECEIVER_NOT_EXPORTED)
            registerReceiver(dumpReceiver, dumpFilter, Context.RECEIVER_EXPORTED)
        } else {
            @Suppress("UnspecifiedRegisterReceiverFlag")
            registerReceiver(permissionReceiver, usbFilter)
            @Suppress("UnspecifiedRegisterReceiverFlag")
            registerReceiver(dumpReceiver, dumpFilter)
        }

        // Wait briefly until onResume completes so any previous foreground app
        // (dev.stride.hud) has transitioned to background/cached state, then stop
        // its background USB poll before acquiring the FitPro USB interface.
        web.postDelayed({
            if (isFinishing) return@postDelayed
            stopSiblingBackgroundApp()
            applyStrap()
            usbTransport.startDiscovery(
                onReady = { device -> openAndStartEngine(device) },
                onNeedPermission = { device ->
                    val flags = if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_IMMUTABLE else 0
                    val pi = PendingIntent.getBroadcast(
                        this, 0, Intent(ACTION_USB_PERMISSION).setPackage(packageName), flags
                    )
                    runOnUiThread {
                        (getSystemService(Context.USB_SERVICE) as UsbManager).requestPermission(device, pi)
                    }
                },
            )
        }, 650L)
    }

    private fun openAndStartEngine(device: UsbDevice) {
        val err = usbTransport.open(device)
        if (err != null) {
            Log.e(TAG, "USB open failed: $err")
            return
        }
        engine.startPolling()
    }

    private fun installCrashRecorderHook() {
        if (crashHookInstalled) return
        crashHookInstalled = true
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { t, e ->
            try {
                recorder.recordIncident(
                    monoMs = android.os.SystemClock.elapsedRealtime(),
                    wallMs = System.currentTimeMillis(),
                    line = "UNCAUGHT EXCEPTION on ${t.name}: ${e.javaClass.simpleName}: ${e.message}",
                    autoDumpReason = "crash",
                )
            } catch (_: Throwable) {}
            previous?.uncaughtException(t, e)
        }
    }

    override fun onStop() {
        super.onStop()
        // When leaving to KISS Launcher outside an active workout, release USB & BLE
        // immediately so the original STRIDE app can claim them cleanly.
        if (!engine.currentState().hasActiveSession && !isChangingConfigurations) {
            Log.i(TAG, "app stopped while idle — closing to release USB & BLE")
            finish()
        }
    }

    override fun onDestroy() {
        if (labLazy.isInitialized()) try { lab.shutdown() } catch (_: Throwable) {}
        engine.stop()
        strap.disconnect()
        try { unregisterReceiver(permissionReceiver) } catch (_: IllegalArgumentException) {}
        try { unregisterReceiver(dumpReceiver) } catch (_: IllegalArgumentException) {}
        super.onDestroy()
    }

    private fun stopSiblingBackgroundApp() {
        try {
            val am = getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
            am?.killBackgroundProcesses(SIBLING_PACKAGE)
            Log.i(TAG, "requested background stop for $SIBLING_PACKAGE before USB acquire")
        } catch (e: Exception) {
            Log.w(TAG, "could not stop background $SIBLING_PACKAGE: ${e.message}")
        }
    }

    private fun pulseNow(fromBoard: Int): Int = when (cfg.hrSource()) {
        "grips" -> fromBoard
        "strap" -> strap.bpm()
        else -> strap.bpm().takeIf { it > 0 } ?: fromBoard
    }

    private fun pushStateOnUi(state: EngineState) {
        val w = walker
        val json = state.toJson(who = w, speedUnit = cfg.speedUnitFor(w))
        web.evaluateJavascript("window.render && window.render($json)", null)
    }

    private fun applyBrightness() = runOnUiThread {
        window.attributes = window.attributes.apply { screenBrightness = cfg.brightness() }
    }

    private fun applyStrap() {
        if (cfg.hrSource() == "grips" || cfg.hrAddr().isBlank()) strap.disconnect()
        else strap.connect(cfg.hrAddr())
    }

    private fun ensureScanPermission(): Boolean {
        if (Build.VERSION.SDK_INT < 23) return true
        val perm = Manifest.permission.ACCESS_COARSE_LOCATION
        if (checkSelfPermission(perm) == PackageManager.PERMISSION_GRANTED) return true
        requestPermissions(arrayOf(perm), SCAN_PERMISSION)
        return false
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<out String>, results: IntArray) {
        super.onRequestPermissionsResult(code, permissions, results)
        if (code == SCAN_PERMISSION && results.firstOrNull() == PackageManager.PERMISSION_GRANTED) {
            strap.scan()
        }
    }

    inner class Bridge {
        @JavascriptInterface fun choose() = engine.startWorkout()
        @JavascriptInterface fun skipWarmup() = engine.skipWarmup()
        @JavascriptInterface fun skipCooldown() = engine.skipCooldown()
        @JavascriptInterface fun pause() = engine.pause()
        @JavascriptInterface fun resume() = engine.resume()
        @JavascriptInterface fun end() = engine.endWorkout(cfg.cooldownMs())
        @JavascriptInterface fun home() = engine.home()
        @JavascriptInterface fun speed(delta: Double) = engine.stepSpeed(delta)
        @JavascriptInterface fun setSpeed(kph: Double) = engine.setSpeed(kph)
        @JavascriptInterface fun setResumeSpeed(kph: Double) = engine.setResumeSpeed(kph)
        @JavascriptInterface fun incline(delta: Double) = engine.stepIncline(delta)
        @JavascriptInterface fun fan() = engine.cycleFan()
        @JavascriptInterface fun setFan(level: Int) = engine.setFan(level)
        @JavascriptInterface fun ackDmk() = engine.ackSafetyKey()
        @JavascriptInterface fun wakeState(): String = engine.wakeState()
        @JavascriptInterface fun wakeBoard() = engine.wakeBoard()
        @JavascriptInterface fun dumpFlightBox(): String = engine.dumpFlightBox("ui") ?: ""

        @JavascriptInterface fun setWalker(name: String) {
            walker = name
            Log.i(TAG, "walker: $name")
        }

        /** Persist preferred speed unit without firing a competing async repaint. */
        @JavascriptInterface fun setSpeedUnit(unit: String) {
            cfg.saveSpeedUnit(walker, unit)
            Log.i(TAG, "walker ${walker.ifBlank { "Guest" }} speedUnit -> $unit")
        }

        @JavascriptInterface fun quitApp() {
            runOnUiThread { finish() }
        }

        // --- Settings & Heart Rate ---
        @JavascriptInterface fun settingsJson(): String = cfg.json().toString()

        @JavascriptInterface fun saveSetting(key: String, value: String) {
            cfg.set(key, value)
            when (key) {
                Settings.BRIGHTNESS -> applyBrightness()
                Settings.HR_SOURCE, Settings.HR_ADDR -> applyStrap()
            }
        }

        @JavascriptInterface fun addPerson(name: String): String {
            cfg.addPerson(name)
            return cfg.json().toString()
        }

        @JavascriptInterface fun removePerson(name: String): String {
            cfg.savePeople(cfg.people().filterNot { it.name == name })
            return cfg.json().toString()
        }

        @JavascriptInterface fun resetSettings(): String {
            cfg.resetSettings()
            applyBrightness()
            applyStrap()
            return cfg.json().toString()
        }

        @JavascriptInterface fun hrScan() {
            if (ensureScanPermission()) strap.scan()
        }

        @JavascriptInterface fun hrFound(): String = JSONArray().apply {
            strap.found().forEach {
                put(JSONObject().put("address", it.address).put("name", it.name).put("rssi", it.rssi))
            }
        }.toString()

        @JavascriptInterface fun hrPair(address: String, name: String) {
            strap.stopScan()
            cfg.saveStrap(address, name)
            strap.connect(address)
        }

        @JavascriptInterface fun hrForget() {
            strap.disconnect()
            cfg.forgetStrap()
        }

        @JavascriptInterface fun hrStatus(): String = JSONObject()
            .put("available", strap.available)
            .put("scanning", strap.scanning)
            .put("connected", strap.connected)
            .put("bpm", strap.bpm())
            .put("battery", strap.battery)
            .put("name", cfg.hrName())
            .put("address", cfg.hrAddr())
            .toString()

        @JavascriptInterface fun boardLimits(): String {
            val s = engine.currentState()
            return JSONObject()
                .put("minGrade", s.minGrade).put("maxGrade", s.maxGrade)
                .put("minKph", s.minKph).put("maxKph", s.maxKph)
                .toString()
        }

        @JavascriptInterface fun about(): String {
            val s = engine.currentState()
            return JSONObject()
                .put("version", BuildConfig.VERSION_NAME)
                .put("build", BuildConfig.VERSION_CODE)
                .put("board", "FitPro · device 0x%02x".format(Locale.US, s.deviceId))
                .put("android", Build.VERSION.RELEASE)
                .toString()
        }

        // --- « Test développeur » (observer only: markers, traces, reports — no engine calls) ---
        @JavascriptInterface fun labScenarios(): String = try {
            assets.open("lab/scenarios.json").bufferedReader(Charsets.UTF_8).use { it.readText() }
        } catch (e: Exception) {
            Log.e(TAG, "LAB: cannot read scenarios.json: ${e.message}")
            "{\"scenarios\":[]}"
        }
        @JavascriptInterface fun labBuild(): String = labBuildInfo().put("maxTestKph", PhysicalLab.MAX_TEST_KPH).toString()
        @JavascriptInterface fun labAutostart(): String = labAutostart.also { labAutostart = "" }
        @JavascriptInterface fun labStartRun(ids: String): String = lab.startRun(ids, cfg.language())
        @JavascriptInterface fun labBegin(id: String) = lab.beginScenario(id)
        @JavascriptInterface fun labMark(text: String) = lab.mark(text)
        @JavascriptInterface fun labEnd(id: String, resultJson: String) = lab.endScenario(id, resultJson)
        @JavascriptInterface fun labFinish(summaryJson: String): String = lab.finishRun(summaryJson)
        @JavascriptInterface fun labReports(): String = lab.listReports()

        @JavascriptInterface fun dim(on: Boolean) {
            runOnUiThread {
                window.attributes = window.attributes.apply {
                    screenBrightness = if (on) 0.02f else cfg.brightness()
                }
            }
        }
    }
}
