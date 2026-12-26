package dev.stride.next

import android.content.Context
import dev.stride.next.core.TreadmillBox
import dev.stride.next.data.AndroidConfigStore
import dev.stride.next.data.ProfileRepository
import dev.stride.next.session.SessionCoordinator

/**
 * Process-scoped holder for `:app` services alongside [TreadmillBox].
 * Ensures Activity recreations during an active workout preserve BLE heart-rate
 * state, ephemeral Guest profile state, and continuous SUMMARY auto-recording.
 */
class StrideAppServices private constructor(
    context: Context,
    val box: TreadmillBox,
) {
    private val appContext: Context = context.applicationContext
    val repo: ProfileRepository = ProfileRepository(AndroidConfigStore(appContext))
    val strap: HeartRate = HeartRate(appContext) { addr, bpm -> coordinator.onExternalBpm(addr, bpm) }
    val coordinator: SessionCoordinator = SessionCoordinator(box, repo, strap)

    init {
        box.addListener { state, _ -> coordinator.onEngineState(state) }
    }

    companion object {
        @Volatile
        private var instance: StrideAppServices? = null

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
