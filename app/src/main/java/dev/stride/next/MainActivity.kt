package dev.stride.next

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.view.View
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView
import dev.stride.next.core.HrSourceMode
import dev.stride.next.core.TreadmillBox
import dev.stride.next.engine.EngineState
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.Locale

/**
 * STRIDE Next — Replaceable UI shell (`:app`).
 *
 * Contains zero USB, motor protocol, crash-recorder, or hardware lifecycle logic:
 * everything critical is owned by the frozen [TreadmillBox] (`:core-android` + `:engine`).
 * This Activity solely hosts the WebView HUD, walker profiles ([Settings]), optional BLE
 * chest strap ([HeartRate]), and observer-only developer bench ([PhysicalLab]).
 */
class MainActivity : Activity() {

    companion object {
        const val TAG = "StrideNext"
        const val SCAN_PERMISSION = 1
    }

    private lateinit var web: WebView
    private val box: TreadmillBox by lazy { TreadmillBox.get(this) }
    private val cfg by lazy { Settings(this) }
    private val strap by lazy {
        HeartRate(this) { bpm -> box.reportExternalHeartRate(bpm) }
    }
    @Volatile private var walker = ""

    private val boxListener = TreadmillBox.Listener { state, _ -> pushStateOnUi(state) }

    /** « Test développeur » — observer-only physical test bench (never commands the engine). */
    private val labLazy = lazy {
        val base = getExternalFilesDir("lab") ?: File(filesDir, "lab")
        base.mkdirs()
        PhysicalLab(base, box, labBuildInfo(), TAG)
    }
    private val lab by labLazy

    /** Scenario ids requested by `tools/lab/lab-run.sh` via `am start --es lab S1,S2`. */
    @Volatile private var labAutostart = ""

    private fun labBuildInfo(): JSONObject = JSONObject()
        .put("version", BuildConfig.VERSION_NAME)
        .put("build", BuildConfig.VERSION_CODE)
        .put("commit", BuildConfig.GIT_COMMIT)
        .put("dirty", BuildConfig.GIT_DIRTY)
        .put("engineHash", box.engineHash)
        .put("coreHash", box.coreHash)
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

    @SuppressLint("SetJavaScriptEnabled", "AddJavascriptInterface")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)

        walker = cfg.defaultWalker()
        captureLabIntent(intent)
        applyBrightness()
        syncBoxConfig()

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

        box.addListener(boxListener)

        // Defer BLE strap connection slightly so TreadmillBox finishes stopping any
        // background sibling app first.
        web.postDelayed({
            if (!isFinishing) applyStrap()
        }, 650L)
    }

    override fun onDestroy() {
        box.removeListener(boxListener)
        if (labLazy.isInitialized()) try { lab.shutdown() } catch (_: Throwable) {}
        if (isFinishing || !isChangingConfigurations) {
            strap.disconnect()
        }
        super.onDestroy()
    }

    private fun syncBoxConfig() {
        box.configureWorkout(
            warmupMs = cfg.warmupMs(),
            warmupKph = cfg.warmupKph(),
            cooldownMs = cfg.cooldownMs(),
        )
        box.setHeartRateMode(HrSourceMode.fromKey(cfg.hrSource()))
        box.reportExternalHeartRate(strap.bpm())
    }

    private fun pushStateOnUi(state: EngineState) {
        if (isFinishing || !::web.isInitialized) return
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
        @JavascriptInterface fun choose() = box.startWorkout()
        @JavascriptInterface fun skipWarmup() = box.skipWarmup()
        @JavascriptInterface fun skipCooldown() = box.skipCooldown()
        @JavascriptInterface fun pause() = box.pauseBelt()
        @JavascriptInterface fun resume() = box.resumeBelt()
        @JavascriptInterface fun end() = box.endWorkout(cfg.cooldownMs())
        @JavascriptInterface fun home() = box.home()
        @JavascriptInterface fun speed(delta: Double) = box.stepSpeed(delta)
        @JavascriptInterface fun setSpeed(kph: Double) = box.setSpeed(kph)
        @JavascriptInterface fun setResumeSpeed(kph: Double) = box.setResumeSpeed(kph)
        @JavascriptInterface fun incline(delta: Double) = box.stepIncline(delta)
        @JavascriptInterface fun fan() = box.cycleFan()
        @JavascriptInterface fun setFan(level: Int) = box.setFan(level)
        @JavascriptInterface fun ackDmk() = box.ackSafetyKey()
        @JavascriptInterface fun wakeState(): String = box.wakeState()
        @JavascriptInterface fun wakeBoard() = box.wakeBoard()
        @JavascriptInterface fun dumpFlightBox(): String = box.dumpFlightBox("ui") ?: ""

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
            syncBoxConfig()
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
            syncBoxConfig()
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
            box.reportExternalHeartRate(0)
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
            val s = box.currentState()
            return JSONObject()
                .put("minGrade", s.minGrade).put("maxGrade", s.maxGrade)
                .put("minKph", s.minKph).put("maxKph", s.maxKph)
                .toString()
        }

        @JavascriptInterface fun about(): String {
            val s = box.currentState()
            return JSONObject()
                .put("version", BuildConfig.VERSION_NAME)
                .put("build", BuildConfig.VERSION_CODE)
                .put("board", "FitPro · device 0x%02x".format(Locale.US, s.deviceId))
                .put("coreHash", box.coreHash)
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
