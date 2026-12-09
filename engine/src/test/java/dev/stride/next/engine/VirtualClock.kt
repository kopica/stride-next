package dev.stride.next.engine

/**
 * Deterministic virtual clock for pure-JVM testing of [TreadmillEngine].
 * Advances instantaneously without `Thread.sleep` flakiness.
 */
class VirtualClock(
    initialMonoMs: Long = 10_000L,
    initialWallMs: Long = 1_765_000_000_000L,
) : EngineClock {
    private var monoMs = initialMonoMs
    private var wallMs = initialWallMs
    var wakeCount: Int = 0
        private set
    private var wakePending = false

    override fun elapsedMs(): Long = monoMs
    override fun wallMs(): Long = wallMs

    fun advanceBy(deltaMs: Long) {
        require(deltaMs >= 0L) { "deltaMs must be >= 0" }
        monoMs += deltaMs
        wallMs += deltaMs
    }

    override fun awaitPoll(timeoutMs: Long) {
        if (wakePending) {
            wakePending = false
        } else {
            advanceBy(timeoutMs)
        }
    }

    override fun wakePoll() {
        wakeCount++
        wakePending = true
    }

    fun consumeWake(): Boolean {
        val w = wakePending
        wakePending = false
        return w
    }

    override fun sleepMs(ms: Long) {
        if (ms > 0L) advanceBy(ms)
    }
}
