package dev.stride.next.core

import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import dev.stride.next.engine.EngineClock
import dev.stride.next.engine.EngineLogger
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

internal const val CORE_TAG = "StrideNext"

/** Android monotonic clock backed by [SystemClock.elapsedRealtime]. */
internal class AndroidEngineClock : EngineClock {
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
internal class AndroidEngineLogger(private val tag: String = CORE_TAG) : EngineLogger {
    override fun info(msg: String) { Log.i(tag, msg) }
    override fun warn(msg: String) { Log.w(tag, msg) }
    override fun error(msg: String) { Log.e(tag, msg) }
}

/**
 * Rotating black-box persistence for `FlightRecorder` dumps and critical incidents.
 *
 * Uses `Log.e` when reporting saved dump paths and critical incidents so they remain
 * visible on MediaTek Android 7.0 consoles where `[log.tag]: [E]` is set globally.
 */
internal class AndroidFlightPersistence(
    private val filesDir: File,
    private val tag: String = CORE_TAG,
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
            pruneOldDumpsLocked(dir, keep = out)
            Log.e(tag, "FLIGHTBOX DUMPED ($safeReason): ${out.absolutePath}")
            out.absolutePath
        } catch (e: Exception) {
            Log.e(tag, "could not write flightbox dump: ${e.message}")
            null
        }
    }

    private fun pruneOldDumpsLocked(dir: File, keep: File) {
        val files = dir.listFiles { f -> f.isFile && f.name.endsWith(".jsonl") }
            ?.sortedWith(compareByDescending<File> { it.lastModified() }.thenByDescending { it.name })
            ?: return
        if (files.size <= maxDumpFiles) return
        val keepPath = keep.absolutePath
        var toDelete = files.size - maxDumpFiles
        for (idx in files.size - 1 downTo 0) {
            if (toDelete <= 0) break
            val candidate = files[idx]
            if (candidate.absolutePath == keepPath) continue
            candidate.delete()
            toDelete--
        }
    }
}

/**
 * Process-level non-blocking conflated UI dispatcher on [Looper.getMainLooper].
 *
 * Insulates the 5 Hz FitPro safety thread from UI/WebView stalls, avoids retaining any
 * `Activity` instance across configuration changes, and catches any listener exception.
 */
internal class MainThreadConflatedDispatcher<T>(
    private val deliverOnMain: (T) -> Unit,
) {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val pending = AtomicReference<T?>(null)
    private val drainRunnable = Runnable {
        val latest = pending.getAndSet(null) ?: return@Runnable
        try {
            deliverOnMain(latest)
        } catch (t: Throwable) {
            Log.e(CORE_TAG, "UI listener error (isolated from engine): ${t.javaClass.simpleName}: ${t.message}")
        }
    }

    fun dispatch(value: T) {
        if (pending.getAndSet(value) == null) {
            mainHandler.post(drainRunnable)
        }
    }
}
