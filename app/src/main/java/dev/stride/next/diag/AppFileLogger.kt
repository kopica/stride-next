package dev.stride.next.diag

import java.io.File
import java.io.FileOutputStream
import java.io.PrintWriter
import java.io.StringWriter
import java.text.SimpleDateFormat
import java.util.ArrayDeque
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * Lightweight, bounded, rotating file logger for Zone B (`:app`).
 *
 * Designed for Android 7.0 MediaTek consoles where `logcat` drops `I/`/`W/` messages
 * and clears on power cycle:
 * - Writes asynchronously on a single low-priority daemon thread (zero UI-thread I/O).
 * - Strictly bounded on disk (`maxFiles * maxFileBytes`, default 5 × 512 KiB = 2.5 MiB).
 * - Rotation is size-based (immune to offline RTC clock resets).
 * - Keeps an in-RAM ring of the most recent lines for instant Developer Inspector preview.
 * - Pure-JVM testable (`async = false`) with zero Android framework dependencies.
 */
class AppFileLogger(
    private val dir: File,
    private val maxFileBytes: Long = DEFAULT_MAX_FILE_BYTES,
    private val maxFiles: Int = DEFAULT_MAX_FILES,
    private val clockWallMs: () -> Long = { System.currentTimeMillis() },
    private val clockUptimeSec: () -> Long = { System.nanoTime() / 1_000_000_000L },
    private val async: Boolean = true,
) {
    companion object {
        const val FILE_PREFIX = "stride-app"
        const val FILE_EXT = ".log"
        const val DEFAULT_MAX_FILE_BYTES = 512L * 1024L
        const val DEFAULT_MAX_FILES = 5
        private const val MAX_PENDING_TASKS = 500
        private const val RAM_RING_CAPACITY = 150
        private const val MAX_MSG_LEN = 500
    }

    private data class RamEntry(val level: Char, val category: String, val line: String)

    private val ioLock = Any()
    private val ramLock = Any()
    private val ramRing = ArrayDeque<RamEntry>(RAM_RING_CAPACITY)
    private val pending = AtomicInteger(0)
    private val dateFmt = object : ThreadLocal<SimpleDateFormat>() {
        override fun initialValue(): SimpleDateFormat =
            SimpleDateFormat("yyyy-MM-dd HH:mm:ss.SSS", Locale.US)
    }

    private val executor = if (async) {
        Executors.newSingleThreadExecutor { r ->
            Thread(r, "stride-log-io").apply {
                isDaemon = true
                priority = Thread.MIN_PRIORITY
            }
        }
    } else {
        null
    }

    fun logDirPath(): String = dir.absolutePath

    fun i(category: String, message: String) = log('I', category, message, null)
    fun w(category: String, message: String) = log('W', category, message, null)
    fun e(category: String, message: String, throwable: Throwable? = null) = log('E', category, message, throwable)

    fun log(level: Char, category: String, message: String, throwable: Throwable? = null) {
        val cleanCat = category.trim().uppercase(Locale.US).ifEmpty { "APP" }.take(12)
        val cleanMsg = sanitize(message).take(MAX_MSG_LEN)
        val wall = clockWallMs()
        val up = clockUptimeSec().coerceAtLeast(0L)
        val ts = dateFmt.get()?.format(Date(wall)) ?: wall.toString()
        val baseLine = "$ts +${up}s $level/$cleanCat $cleanMsg"
        val fullText = if (throwable != null) {
            val sw = StringWriter()
            throwable.printStackTrace(PrintWriter(sw))
            "$baseLine\n${sw.toString().trimEnd().take(4000)}"
        } else {
            baseLine
        }

        synchronized(ramLock) {
            if (ramRing.size >= RAM_RING_CAPACITY) ramRing.removeFirst()
            ramRing.addLast(RamEntry(level, cleanCat, baseLine))
        }

        val exec = executor
        if (exec == null) {
            appendLineLocked(fullText)
            return
        }
        if (pending.incrementAndGet() > MAX_PENDING_TASKS) {
            pending.decrementAndGet()
            return
        }
        try {
            exec.execute {
                try {
                    appendLineLocked(fullText)
                } finally {
                    pending.decrementAndGet()
                }
            }
        } catch (_: Throwable) {
            pending.decrementAndGet()
        }
    }

    /** Blocks briefly until queued log writes are flushed to disk (safe for crash/shutdown). */
    fun flush(timeoutMs: Long = 1_500L) {
        val exec = executor ?: return
        try {
            exec.submit {}.get(timeoutMs, TimeUnit.MILLISECONDS)
        } catch (_: Throwable) {}
    }

    /** Returns up to [limit] most recent lines from the in-RAM ring, filtered by [filter]. */
    fun recentLines(limit: Int = 60, filter: String = "ALL"): List<String> {
        val max = limit.coerceIn(1, RAM_RING_CAPACITY)
        val f = filter.trim().uppercase(Locale.US)
        val snap = synchronized(ramLock) { ArrayList(ramRing) }
        val filtered = snap.filter { entry ->
            when (f) {
                "", "ALL" -> true
                "ERR", "ERROR", "ERRORS" -> entry.level == 'E' || entry.level == 'W'
                else -> entry.category == f
            }
        }
        return if (filtered.size <= max) {
            filtered.map { it.line }
        } else {
            filtered.subList(filtered.size - max, filtered.size).map { it.line }
        }
    }

    private fun sanitize(raw: String): String =
        raw.replace('\r', ' ').replace('\n', ' ').trim()

    private fun currentFile(): File = File(dir, "$FILE_PREFIX$FILE_EXT")
    private fun rotatedFile(index: Int): File = File(dir, "$FILE_PREFIX.$index$FILE_EXT")

    private fun appendLineLocked(text: String) {
        synchronized(ioLock) {
            try {
                if (!dir.exists()) dir.mkdirs()
                val bytes = (text + "\n").toByteArray(Charsets.UTF_8)
                val target = currentFile()
                if (target.isFile && target.length() + bytes.size > maxFileBytes) {
                    rotateLocked()
                }
                FileOutputStream(target, true).use { fos ->
                    fos.write(bytes)
                    fos.flush()
                }
            } catch (_: Throwable) {
                // Never throw from diagnostic logging
            }
        }
    }

    private fun rotateLocked() {
        val keep = maxFiles.coerceAtLeast(1)
        if (keep <= 1) {
            currentFile().delete()
            return
        }
        val oldest = rotatedFile(keep - 1)
        if (oldest.exists()) oldest.delete()
        for (i in (keep - 2) downTo 1) {
            val src = rotatedFile(i)
            val dst = rotatedFile(i + 1)
            if (src.exists()) {
                if (dst.exists()) dst.delete()
                src.renameTo(dst)
            }
        }
        val cur = currentFile()
        val first = rotatedFile(1)
        if (cur.exists()) {
            if (first.exists()) first.delete()
            cur.renameTo(first)
        }
    }
}

/**
 * Process-wide diagnostic log facade for `:app` (Zone B).
 * Defaults to no-op in pure-JVM unit tests until [install] is called by `StrideAppServices`.
 */
object AppLog {
    @Volatile
    private var delegate: AppFileLogger? = null

    fun install(logger: AppFileLogger) {
        delegate = logger
    }

    fun i(category: String, message: String) {
        delegate?.i(category, message)
    }

    fun w(category: String, message: String) {
        delegate?.w(category, message)
    }

    fun e(category: String, message: String, throwable: Throwable? = null) {
        delegate?.e(category, message, throwable)
    }

    fun flush() {
        delegate?.flush()
    }

    fun recentLines(limit: Int = 60, filter: String = "ALL"): List<String> =
        delegate?.recentLines(limit, filter) ?: emptyList()

    fun logDirPath(): String = delegate?.logDirPath().orEmpty()
}
