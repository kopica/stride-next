package dev.stride.next

import android.app.Activity
import android.os.SystemClock
import android.util.Log
import dev.stride.next.engine.EngineClock
import dev.stride.next.engine.EngineLogger
import dev.stride.next.engine.EngineState
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/** Android monotonic clock backed by [SystemClock.elapsedRealtime]. */
class AndroidEngineClock : EngineClock {
    private val pollWake = Semaphore(0)

    override fun elapsedMs(): Long = SystemClock.elapsedRealtime()
    override fun wallMs(): Long = System.currentTimeMillis()

    override fun awaitPoll(timeoutMs: Long) {
        try {
            pollWake.tryAcquire(timeoutMs, TimeUnit.MILLISECONDS)
        } catch (_: InterruptedException) {}
    }

    override fun wakePoll() {
        if (pollWake.availablePermits() == 0) pollWake.release()
    }

    override fun sleepMs(ms: Long) {
        if (ms <= 0L) return
        try {
            Thread.sleep(ms)
        } catch (_: InterruptedException) {}
    }
}

/** Android logcat adapter for `:engine`. */
class AndroidEngineLogger(private val tag: String) : EngineLogger {
    override fun info(msg: String) { Log.i(tag, msg) }
    override fun warn(msg: String) { Log.w(tag, msg) }
    override fun error(msg: String) { Log.e(tag, msg) }
}

/**
 * Rotating black-box persistence for `FlightRecorder` dumps and critical incidents.
 *
 * Uses `Log.e` when reporting saved dump paths and critical incidents so they remain
 * visible on the MediaTek Android 7.0 console where `[log.tag]: [E]` is set globally.
 */
class AndroidFlightPersistence(
    private val filesDir: File,
    private val tag: String = UsbFitProTransport.TAG,
    private val maxDumpFiles: Int = 10,
) {
    private val ioLock = Any()

    fun recordIncident(monoMs: Long, wallMs: Long, line: String) {
        Log.e(tag, "INCIDENT: $line")
        synchronized(ioLock) {
            try {
                val f = File(filesDir, "incidents.log")
                if (f.exists() && f.length() > 64 * 1024) f.delete()
                val stamp = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(Date(wallMs))
                f.appendText("$stamp (up ${monoMs / 1000}s) $line\n")
            } catch (e: Exception) {
                Log.e(tag, "could not write incident record: ${e.message}")
            }
        }
    }

    fun dumpJsonl(reason: String, jsonl: String): String? = synchronized(ioLock) {
        try {
            val dir = File(filesDir, "flightbox")
            if (!dir.exists()) dir.mkdirs()
            val stamp = SimpleDateFormat("yyyyMMdd-HHmmss-SSS", Locale.US).format(Date())
            val safeReason = reason.lowercase(Locale.US)
                .replace(Regex("[^a-z0-9_-]+"), "_")
                .trim('_')
                .take(24)
                .ifEmpty { "dump" }
            val out = File(dir, "flight-$stamp-$safeReason.jsonl")
            out.writeText(jsonl, Charsets.UTF_8)
            pruneOldDumpsLocked(dir)
            Log.e(tag, "FLIGHTBOX DUMPED ($safeReason): ${out.absolutePath}")
            out.absolutePath
        } catch (e: Exception) {
            Log.e(tag, "could not write flightbox dump: ${e.message}")
            null
        }
    }

    private fun pruneOldDumpsLocked(dir: File) {
        val files = dir.listFiles { f -> f.isFile && f.name.endsWith(".jsonl") }
            ?.sortedByDescending { it.name } ?: return
        if (files.size <= maxDumpFiles) return
        for (old in files.drop(maxDumpFiles)) {
            old.delete()
        }
    }
}

/**
 * Non-blocking conflated UI state dispatcher.
 *
 * Ensures the 5 Hz engine thread never waits on WebView/Chromium 51 and never queues
 * stale `evaluateJavascript` frames if the UI thread momentarily stalls on layout/GC.
 */
class ConflatedUiDispatcher(
    private val activity: Activity,
    private val renderOnUi: (EngineState) -> Unit,
) {
    private val pending = AtomicReference<EngineState?>(null)
    private val drainRunnable = Runnable {
        val latest = pending.getAndSet(null) ?: return@Runnable
        if (!activity.isFinishing) renderOnUi(latest)
    }

    fun dispatch(state: EngineState) {
        if (pending.getAndSet(state) == null) {
            activity.runOnUiThread(drainRunnable)
        }
    }
}
