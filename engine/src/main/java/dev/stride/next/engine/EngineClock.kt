package dev.stride.next.engine

import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit

/**
 * Time & poll-wakeup abstraction for [TreadmillEngine].
 *
 * Allows JUnit tests to drive 10-minute workouts deterministically in milliseconds
 * via a virtual clock without `Thread.sleep` or Android `SystemClock`.
 */
interface EngineClock {
    /** Monotonic milliseconds since boot / start (never jumps across NTP wall-clock shifts). */
    fun elapsedMs(): Long

    /** Wall-clock epoch milliseconds for human timestamps in incident/flight records. */
    fun wallMs(): Long

    /** Park the poll worker for up to [timeoutMs], waking early if [wakePoll] was signaled. */
    fun awaitPoll(timeoutMs: Long)

    /** Signal an immediate poll cycle so urgent commands (e.g. STOP) transmit in ~0 ms. */
    fun wakePoll()

    /** Blocking delay used only during startup handshake retries. */
    fun sleepMs(ms: Long)
}

/** Default JVM monotonic clock backed by `System.nanoTime()` and a binary wakeup semaphore. */
class JvmSystemEngineClock : EngineClock {
    private val originNanos = System.nanoTime()
    private val wake = Semaphore(0)

    override fun elapsedMs(): Long =
        ((System.nanoTime() - originNanos) / 1_000_000L).coerceAtLeast(1L)

    override fun wallMs(): Long = System.currentTimeMillis()

    override fun awaitPoll(timeoutMs: Long) {
        try {
            wake.tryAcquire(timeoutMs, TimeUnit.MILLISECONDS)
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
        }
    }

    override fun wakePoll() {
        if (wake.availablePermits() == 0) wake.release()
    }

    override fun sleepMs(ms: Long) {
        if (ms <= 0L) return
        try {
            Thread.sleep(ms)
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
        }
    }
}
