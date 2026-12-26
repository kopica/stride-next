package dev.stride.next

import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import dev.stride.next.core.TreadmillBox
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * « Test développeur » — guided physical test bench recorder.
 *
 * Strictly an OBSERVER: it never talks to the engine or the FitPro board. It only
 *  1. drops `lab` markers into [TreadmillBox] black-box recorder,
 *  2. streams every black-box event recorded during a scenario into `<run>/<scenario>.jsonl`
 *     (incremental flush every [FLUSH_MS], so the 3 000-event RAM ring can never overflow
 *     a long scenario),
 *  3. writes `<run>/report.json` after every scenario (an abandoned run still keeps its data).
 *
 * Reports live in the app-specific external dir (`/sdcard/Android/data/dev.stride.next/files/lab`)
 * so `adb pull` works on debug AND release builds without `run-as` or root.
 */
class PhysicalLab(
    private val baseDir: File,
    private val box: TreadmillBox,
    private val buildInfo: JSONObject,
    private val tag: String = "StrideNext",
) {
    companion object {
        const val FLUSH_MS = 15_000L
        const val MAX_RUNS = 20
        const val MAX_TEST_KPH = 16.0
    }

    private val lock = Any()
    private val io = HandlerThread("stride-lab-io").apply { start() }
    private val ioHandler = Handler(io.looper)

    private var runDir: File? = null
    private var report: JSONObject? = null
    private var scenarioId: String? = null
    private var scenarioFile: File? = null
    private var scenarioStartWall = 0L
    private var lastSeq = 0L
    private var eventsWritten = 0

    private val flushTick = object : Runnable {
        override fun run() {
            synchronized(lock) {
                if (scenarioFile == null) return
                flushScenarioLocked()
                ioHandler.postDelayed(this, FLUSH_MS)
            }
        }
    }

    private fun wall() = System.currentTimeMillis()
    private fun safeId(s: String) = s.replace(Regex("[^A-Za-z0-9_-]"), "_").take(32).ifEmpty { "X" }

    fun mark(text: String) {
        box.recordMarker("lab", text.take(200))
    }

    /** Starts a new run and returns its id (folder name). */
    fun startRun(scenarioIdsCsv: String, language: String): String = synchronized(lock) {
        finishScenarioLocked(null)
        val baseStamp = SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(Date())
        var stamp = baseStamp
        var suffix = 2
        while (File(baseDir, stamp).exists()) {
            stamp = "${baseStamp}_$suffix"
            suffix++
        }
        val dir = File(baseDir, stamp)
        dir.mkdirs()
        runDir = dir
        report = JSONObject()
            .put("schema", 1)
            .put("runId", stamp)
            .put("startedWall", wall())
            .put("language", language)
            .put("maxTestKph", MAX_TEST_KPH)
            .put("requested", JSONArray(scenarioIdsCsv.split(',').map { it.trim() }.filter { it.isNotEmpty() }))
            .put("build", buildInfo)
            .put("scenarios", JSONArray())
            .put("finished", false)
        writeReportLocked()
        pruneRunsLocked()
        mark("run-start id=$stamp scenarios=$scenarioIdsCsv")
        Log.e(tag, "LAB RUN STARTED: ${dir.absolutePath}")
        stamp
    }

    fun beginScenario(id: String) {
        synchronized(lock) {
            val dir = runDir ?: return
            finishScenarioLocked(null)
            val sid = safeId(id)
            scenarioId = sid
            scenarioStartWall = wall()
            eventsWritten = 0
            // Include the ~10 s of black-box context that preceded the scenario start.
            val snap = box.flightSnapshot()
            val lastEv = snap.lastOrNull()
            val ctxFrom = lastEv?.monoMs?.minus(10_000L) ?: 0L
            lastSeq = snap.firstOrNull { it.monoMs >= ctxFrom }?.seq?.minus(1) ?: (lastEv?.seq ?: 0L)
            scenarioFile = File(dir, "$sid.jsonl").also { if (it.exists()) it.delete() }
            mark("scenario-begin $sid")
            ioHandler.removeCallbacks(flushTick)
            ioHandler.postDelayed(flushTick, FLUSH_MS)
        }
    }

    private fun flushScenarioLocked() {
        val f = scenarioFile ?: return
        val fresh = box.flightSnapshot().filter { it.seq > lastSeq }
        if (fresh.isEmpty()) return
        if (fresh.first().seq > lastSeq + 1 && lastSeq > 0) {
            Log.e(tag, "LAB: black-box ring overflow — lost ${fresh.first().seq - lastSeq - 1} events")
        }
        try {
            f.appendText(fresh.joinToString(separator = "\n", postfix = "\n") { it.toJsonLine() }, Charsets.UTF_8)
            lastSeq = fresh.last().seq
            eventsWritten += fresh.size
        } catch (e: Exception) {
            Log.e(tag, "LAB: could not write trace: ${e.message}")
        }
    }

    /** Ends the current scenario with the UI-side result (steps, live verdict, user answer). */
    fun endScenario(id: String, resultJson: String) = synchronized(lock) {
        val sid = safeId(id)
        val parsed = try { JSONObject(resultJson) } catch (_: Exception) { JSONObject().put("raw", resultJson.take(4000)) }
        parsed.put("id", sid)
        if (scenarioId == null) {
            // Skipped before labBegin (e.g. failed prerequisite or user pressed SKIP on briefing)
            if (report != null) {
                val nowWall = wall()
                parsed.put("startedWall", nowWall).put("endedWall", nowWall).put("traceEvents", 0)
                report?.optJSONArray("scenarios")?.put(parsed)
                writeReportLocked()
                mark("scenario-skip $sid live=${parsed.optString("live")}")
            }
            return
        }
        if (scenarioId != sid) parsed.put("warning", "end without matching begin")
        finishScenarioLocked(parsed)
    }

    private fun finishScenarioLocked(result: JSONObject?) {
        val sid = scenarioId ?: return
        if (result != null) mark("scenario-end $sid live=${result.optString("live")} user=${result.optString("user")}")
        else mark("scenario-abort $sid")
        ioHandler.removeCallbacks(flushTick)
        flushScenarioLocked()
        val entry = (result ?: JSONObject().put("id", sid).put("live", "aborted"))
            .put("startedWall", scenarioStartWall)
            .put("endedWall", wall())
            .put("trace", "$sid.jsonl")
            .put("traceEvents", eventsWritten)
        report?.optJSONArray("scenarios")?.put(entry)
        writeReportLocked()
        scenarioId = null
        scenarioFile = null
    }

    /** Closes the run and returns the absolute report path ("" when no run is open). */
    fun finishRun(summaryJson: String): String = synchronized(lock) {
        finishScenarioLocked(null)
        val r = report ?: return ""
        r.put("finished", true).put("finishedWall", wall())
        try { r.put("summary", JSONObject(summaryJson)) } catch (_: Exception) {}
        writeReportLocked()
        mark("run-end id=${r.optString("runId")}")
        val path = File(runDir, "report.json").absolutePath
        Log.e(tag, "LAB REPORT READY: $path")
        report = null
        runDir = null
        path
    }

    /** Lightweight list of the most recent runs for the « Test développeur » screen. */
    fun listReports(): String = synchronized(lock) {
        val out = JSONArray()
        val dirs = baseDir.listFiles { f -> f.isDirectory }?.sortedByDescending { it.name } ?: emptyList()
        for (d in dirs.take(10)) {
            val rf = File(d, "report.json")
            val r = try { JSONObject(rf.readText()) } catch (_: Exception) { continue }
            val sc = r.optJSONArray("scenarios") ?: JSONArray()
            val items = JSONArray()
            for (i in 0 until sc.length()) {
                val s = sc.optJSONObject(i) ?: continue
                items.put(JSONObject().put("id", s.optString("id")).put("live", s.optString("live")).put("user", s.optString("user")))
            }
            out.put(
                JSONObject().put("runId", r.optString("runId")).put("finished", r.optBoolean("finished"))
                    .put("commit", r.optJSONObject("build")?.optString("commit") ?: "")
                    .put("scenarios", items)
            )
        }
        out.toString()
    }

    fun shutdown() {
        synchronized(lock) {
            if (report != null) {
                finishScenarioLocked(null)
                writeReportLocked()
            }
        }
        io.quitSafely()
    }

    private fun writeReportLocked() {
        val dir = runDir ?: return
        val r = report ?: return
        try {
            val content = r.toString(2)
            val target = File(dir, "report.json")
            val tmp = File(dir, "report.json.tmp")
            tmp.writeText(content, Charsets.UTF_8)
            if (!tmp.renameTo(target)) {
                target.writeText(content, Charsets.UTF_8)
                tmp.delete()
            }
        } catch (e: Exception) {
            Log.e(tag, "LAB: could not write report: ${e.message}")
        }
    }

    private fun pruneRunsLocked() {
        val activeName = runDir?.name
        val dirs = baseDir.listFiles { f -> f.isDirectory }
            ?.filter { it.name != activeName }
            ?.sortedByDescending { it.name }
            ?: return
        val keepOld = (MAX_RUNS - if (activeName != null) 1 else 0).coerceAtLeast(0)
        for (old in dirs.drop(keepOld)) old.deleteRecursively()
    }
}
