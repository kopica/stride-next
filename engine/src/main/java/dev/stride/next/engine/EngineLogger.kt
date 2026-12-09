package dev.stride.next.engine

/**
 * Platform-neutral diagnostic logger for `:engine` (eliminates `android.util.Log` from JVM engine).
 */
interface EngineLogger {
    fun info(msg: String) {}
    fun warn(msg: String) {}
    fun error(msg: String) {}

    object NoOp : EngineLogger
}
