package dev.stride.next

import android.content.Context
import android.os.Build
import android.os.SystemClock
import dev.stride.next.core.TreadmillBox
import dev.stride.next.data.AndroidConfigStore
import dev.stride.next.data.ProfileRepository
import dev.stride.next.diag.AppFileLogger
import dev.stride.next.diag.AppLog
import dev.stride.next.diag.BoxStateLogger
import dev.stride.next.session.SessionCoordinator
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Process-scoped holder for `:app` services alongside [TreadmillBox].
 * Ensures Activity recreations during an active workout preserve BLE heart-rate
 * state, ephemeral Guest profile state, continuous SUMMARY auto-recording, and
 * persistent rotating diagnostic logs (`files/logs/stride-app.log`).
 */
class StrideAppServices private constructor(
    context: Context,
    val box: TreadmillBox,
) {
    private val appContext: Context = context.applicationContext
    val logger: AppFileLogger = run {
        val logDir = appContext.getExternalFilesDir("logs") ?: File(appContext.filesDir, "logs")
        AppFileLogger(
            dir = logDir,
            clockUptimeSec = { SystemClock.elapsedRealtime() / 1000L },
        ).also { AppLog.install(it) }
    }
    val repo: ProfileRepository = ProfileRepository(AndroidConfigStore(appContext))
    val strap: HeartRate = HeartRate(appContext) { addr, bpm -> coordinator.onExternalBpm(addr, bpm) }
    val coordinator: SessionCoordinator = SessionCoordinator(box, repo, strap)
    private val boxLogger: BoxStateLogger = BoxStateLogger(box)

    init {
        installCrashHook()
        AppLog.i(
            "APP",
            "boot v=${BuildConfig.VERSION_NAME}(${BuildConfig.VERSION_CODE}) commit=${BuildConfig.GIT_COMMIT}" +
                " dirty=${BuildConfig.GIT_DIRTY} debug=${BuildConfig.DEBUG} android=${Build.VERSION.RELEASE}" +
                " core=${box.coreHash} engine=${box.engineHash} profiles=${repo.profiles().size} dir=${logger.logDirPath()}",
        )
        box.addListener { state, usb ->
            coordinator.onEngineState(state)
            boxLogger.onUpdate(state, usb)
        }
    }

    companion object {
        @Volatile
        private var instance: StrideAppServices? = null
        private val crashHookInstalled = AtomicBoolean(false)

        private fun installCrashHook() {
            if (!crashHookInstalled.compareAndSet(false, true)) return
            val prev = Thread.getDefaultUncaughtExceptionHandler()
            Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
                try {
                    AppLog.e("CRASH", "Uncaught exception on ${thread.name}", throwable)
                    AppLog.flush()
                } catch (_: Throwable) {}
                prev?.uncaughtException(thread, throwable)
            }
        }

        fun get(context: Context): StrideAppServices {
            // Always pass the caller context (typically Activity) to TreadmillBox first
            // so RealTreadmillBox.onContextSeen() observes foreground Activity transitions.
            val box = TreadmillBox.get(context)
            val existing = instance
            if (existing != null) return existing
            return synchronized(this) {
                instance ?: StrideAppServices(context, box).also { instance = it }
            }
        }
    }
}
