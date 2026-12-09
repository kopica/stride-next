package dev.stride.next.engine

/**
 * Sealed high-level command contract exposed to `:app` / UI layers.
 *
 * UI layers cannot construct FitPro frames or mutate internal engine registers:
 * every command passing through this boundary is validated (`isFinite()`, bounds,
 * DMK safety latch, and state-machine invariants) inside [TreadmillEngine].
 */
sealed interface TreadmillController {
    fun currentState(): EngineState
    fun startPolling()
    fun stop()

    fun startWorkout()
    fun skipWarmup()
    fun skipCooldown()
    fun pause()
    fun resume()
    fun endWorkout(cooldownMs: Long)
    fun home()

    fun stepSpeed(delta: Double)
    fun setSpeed(kph: Double)
    fun setResumeSpeed(kph: Double)
    fun stepIncline(delta: Double)

    fun cycleFan()
    fun setFan(level: Int)
    fun ackSafetyKey()

    fun wakeState(): String
    fun wakeBoard()

    /** Flush the in-RAM black-box flight recorder to persistent storage and return its path/summary. */
    fun dumpFlightBox(reason: String = "manual"): String?
}
