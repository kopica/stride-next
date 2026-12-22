package dev.stride.next

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.os.Build
import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.WebView
import dev.stride.next.core.TreadmillBox
import dev.stride.next.session.SessionCoordinator
import org.json.JSONObject
import java.io.File
import java.util.concurrent.atomic.AtomicReference

/**
 * Debug-only host for « Test développeur » ([PhysicalLab] + `window.StrideLab`).
 * Absent from release builds (replaced by a no-op stub in `app/src/release`).
 */
class LabSupport(
    private val activity: Activity,
    private val box: TreadmillBox,
    private val coordinator: SessionCoordinator,
    private val buildMetadata: () -> Map<String, Any?>,
) {
    private val labAutostart = AtomicReference("")
    @Volatile private var detached = false
    private val labLazy = lazy {
        val base = activity.getExternalFilesDir("lab") ?: File(activity.filesDir, "lab")
        base.mkdirs()
        PhysicalLab(base, box, labBuildInfo(), MainActivity.TAG)
    }
    private val lab: PhysicalLab by labLazy

    private fun labBuildInfo(): JSONObject = JSONObject(buildMetadata())
        .put("engineHash", box.engineHash)
        .put("coreHash", box.coreHash)

    private fun captureLabIntent(i: Intent?) {
        val req = i?.getStringExtra("lab")?.trim().orEmpty()
        if (req.isNotEmpty()) {
            val clean = req.replace(Regex("[^A-Za-z0-9_,*-]"), "").take(200)
            labAutostart.set(clean)
            Log.e(MainActivity.TAG, "LAB autostart requested: $clean")
        }
    }

    @SuppressLint("AddJavascriptInterface")
    fun attach(web: WebView, initialIntent: Intent?) {
        captureLabIntent(initialIntent)
        web.addJavascriptInterface(LabBridge(), "StrideLab")
    }

    fun onNewIntent(intent: Intent?, web: WebView?) {
        captureLabIntent(intent)
        if (labAutostart.get().isNotEmpty()) {
            web?.evaluateJavascript("window.STRIDE_LAB && window.STRIDE_LAB.autostart()", null)
        }
    }

    fun detach(web: WebView?) {
        detached = true
        try { web?.removeJavascriptInterface("StrideLab") } catch (_: Throwable) {}
        synchronized(this) {
            if (labLazy.isInitialized()) try { lab.shutdown() } catch (_: Throwable) {}
        }
    }

    private fun activeLab(): PhysicalLab? = synchronized(this) {
        if (detached) null else lab
    }

    private inner class LabBridge {
        @JavascriptInterface
        fun labScenarios(): String = try {
            activity.assets.open("lab/scenarios.json").bufferedReader(Charsets.UTF_8).use { it.readText() }
        } catch (e: Exception) {
            Log.e(MainActivity.TAG, "LAB: cannot read scenarios.json: ${e.message}")
            "{\"scenarios\":[]}"
        }

        @JavascriptInterface
        fun labBuild(): String =
            labBuildInfo().put("maxTestKph", PhysicalLab.MAX_TEST_KPH).toString()

        @JavascriptInterface fun labAutostart(): String = labAutostart.getAndSet("")
        @JavascriptInterface fun labStartRun(ids: String?): String = activeLab()?.startRun(ids.orEmpty(), coordinator.activeLanguage()).orEmpty()
        @JavascriptInterface fun labBegin(id: String?) { activeLab()?.beginScenario(id.orEmpty()) }
        @JavascriptInterface fun labMark(text: String?) { activeLab()?.mark(text.orEmpty()) }
        @JavascriptInterface fun labEnd(id: String?, resultJson: String?) { activeLab()?.endScenario(id.orEmpty(), resultJson.orEmpty()) }
        @JavascriptInterface fun labFinish(summaryJson: String?): String = activeLab()?.finishRun(summaryJson.orEmpty()).orEmpty()
        @JavascriptInterface fun labReports(): String = activeLab()?.listReports() ?: "[]"
    }
}
