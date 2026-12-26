package dev.stride.next.session

import dev.stride.next.core.HrSourceMode
import dev.stride.next.core.TreadmillBox
import dev.stride.next.data.AppConfigDefaults
import dev.stride.next.data.GlobalConfig
import dev.stride.next.data.JsonCodec
import dev.stride.next.data.JsonCodec.bool
import dev.stride.next.data.JsonCodec.int
import dev.stride.next.data.JsonCodec.str
import dev.stride.next.data.ProfileRepository
import dev.stride.next.data.UserProfile
import dev.stride.next.data.WorkoutSession
import dev.stride.next.engine.EngineState
import kotlin.math.roundToInt

/**
 * Coordinates the currently selected [UserProfile] with the frozen [TreadmillBox]
 * and the personal BLE [HeartRateController].
 *
 * Responsibilities:
 * - Applies per-person warm-up/cool-down settings to [TreadmillBox.configureWorkout].
 * - Switches BLE heart-rate strap exclusively to the selected person's paired strap,
 *   zeroing external BPM immediately on profile switch so one user's pulse never
 *   leaks into another user's session.
 * - Filters stale/stray BLE callbacks when no profile expects a strap.
 * - Protects active workouts from accidental profile deselection.
 */
class SessionCoordinator(
    private val box: TreadmillBox,
    private val repo: ProfileRepository,
    private val hr: HeartRateController,
) {
    data class DeleteProfileResult(
        val ok: Boolean,
        val error: String,
        val activeProfile: UserProfile?,
    )

    data class RecordSessionResult(
        val ok: Boolean,
        val error: String,
        val profile: UserProfile?,
    )

    private val lock = Any()

    @Volatile
    private var activeProfileId: String? = null
    private var observedActive = false
    private var sessionSeq = 0L
    private var autoRecordedSeq = 0L
    private var autoRecordedProfileId: String? = null
    private var recordedClientSeq = 0L

    /** Snapshot of the currently active profile (`null` when on Home screen). */
    fun activeProfile(): UserProfile? {
        val id = activeProfileId ?: return null
        return repo.profileById(id)
    }

    fun activeProfileId(): String? = activeProfileId

    /** Effective UI language: active person's language if selected, else shared Home language. */
    fun activeLanguage(): String = activeProfile()?.language ?: repo.global().language

    /**
     * Selects a person (or `GUEST_ID` if allowed), pushes their workout & HR config
     * to [TreadmillBox], and connects strictly to their personal BLE chest strap.
     *
     * Refuses switching profiles while another person has an active workout session
     * unless [force] is `true`.
     */
    fun selectProfile(profileId: String, force: Boolean = false): UserProfile? = synchronized(lock) {
        val currentId = activeProfileId
        if (!force && currentId != profileId && box.currentState().hasActiveSession) {
            return null
        }
        val profile = repo.profileById(profileId) ?: return null
        val changed = currentId != profile.id
        activeProfileId = profile.id
        applyProfileToHardwareLocked(profile, clearBpmOnSwitch = changed)
        profile
    }

    /**
     * Returns to the shared Home screen (no active profile), disconnecting any personal
     * BLE chest strap and zeroing external BPM.
     *
     * Returns `false` if a workout is currently active and [force] is `false`.
     */
    fun clearActiveProfile(resetGuest: Boolean = true, force: Boolean = false): Boolean = synchronized(lock) {
        if (!force && box.currentState().hasActiveSession) return false
        val wasGuest = activeProfileId == AppConfigDefaults.GUEST_ID
        resetHardwareToHomeLocked()
        if (wasGuest && resetGuest) {
            repo.resetGuest()
        }
        true
    }

    /**
     * Re-applies the active person's settings to [TreadmillBox] and [HeartRateController]
     * after they edit their personal preferences (warm-up/cool-down, HR source, strap).
     */
    fun refreshActiveProfile(): UserProfile? = synchronized(lock) {
        val id = activeProfileId ?: return null
        val profile = repo.profileById(id)
        if (profile == null) {
            // Profile was removed or Guest disabled
            resetHardwareToHomeLocked()
            return null
        }
        applyProfileToHardwareLocked(profile, clearBpmOnSwitch = false)
        profile
    }

    private fun resetHardwareToHomeLocked() {
        activeProfileId = null
        hr.disconnect()
        box.reportExternalHeartRate(0)
        box.setHeartRateMode(HrSourceMode.AUTO)
        box.configureWorkout(
            warmupMs = TreadmillBox.DEFAULT_WARMUP_MS,
            warmupKph = TreadmillBox.DEFAULT_WARMUP_KPH,
            cooldownMs = TreadmillBox.DEFAULT_COOLDOWN_MS,
        )
    }

    /** Must be called after removing a profile so deleted users cannot stay active. */
    fun onProfileRemoved(removedId: String) = synchronized(lock) {
        if (activeProfileId == removedId) {
            clearActiveProfile(resetGuest = false, force = true)
        }
    }

    /** Atomically updates shared console settings while keeping an active Guest workout protected. */
    fun saveGlobalPatch(patch: Map<String, Any?>): GlobalConfig = synchronized(lock) {
        val guestWorkoutActive = activeProfileId == AppConfigDefaults.GUEST_ID && box.currentState().hasActiveSession
        val updated = repo.updateGlobal { g ->
            val nextAllowGuest = if ("allowGuest" in patch) patch.bool("allowGuest", g.allowGuest) else g.allowGuest
            g.copy(
                language = if ("language" in patch) patch.str("language", g.language) else g.language,
                allowGuest = if (guestWorkoutActive && !nextAllowGuest) true else nextAllowGuest,
                brightness = if ("brightness" in patch) patch.str("brightness", g.brightness) else g.brightness,
                sleepMin = if ("sleepMin" in patch) patch.int("sleepMin", g.sleepMin) else g.sleepMin,
                uiScale = if ("uiScale" in patch) patch.int("uiScale", g.uiScale) else g.uiScale,
                clock24h = if ("clock24h" in patch) patch.bool("clock24h", g.clock24h) else g.clock24h,
            )
        }
        if (!updated.allowGuest && activeProfileId == AppConfigDefaults.GUEST_ID) {
            refreshActiveProfile()
        }
        updated
    }

    /** Atomically resets global settings (and optionally all profiles) unless a workout blocks wiping. */
    fun resetGlobalIfAllowed(keepProfiles: Boolean): Boolean = synchronized(lock) {
        if (!keepProfiles && box.currentState().hasActiveSession) return false
        repo.resetGlobal(keepProfiles = keepProfiles)
        if (!keepProfiles) {
            clearActiveProfile(resetGuest = true, force = true)
        } else {
            refreshActiveProfile()
        }
        true
    }

    /** Atomically deletes a profile unless that profile currently has an active workout. */
    fun deleteProfileIfAllowed(profileId: String): DeleteProfileResult = synchronized(lock) {
        if (box.currentState().hasActiveSession && activeProfileId == profileId) {
            return DeleteProfileResult(ok = false, error = "workout_active", activeProfile = activeProfile())
        }
        val removed = repo.removeProfile(profileId)
        if (removed && activeProfileId == profileId) {
            clearActiveProfile(resetGuest = false, force = true)
        }
        DeleteProfileResult(
            ok = removed,
            error = if (removed) "" else "not_found",
            activeProfile = null,
        )
    }

    /**
     * Observes engine state transitions to auto-record completed workouts on SUMMARY
     * even if the WebView is detached or recreated during workout completion.
     */
    fun onEngineState(state: EngineState) = synchronized(lock) {
        if (state.hasActiveSession) {
            if (!observedActive) {
                observedActive = true
                sessionSeq++
            }
            return
        }
        if (observedActive && state.mode == "summary") {
            val activeId = activeProfileId
            if (activeId != null &&
                activeId != AppConfigDefaults.GUEST_ID &&
                state.elapsedSec >= 10.0 &&
                autoRecordedSeq != sessionSeq &&
                recordedClientSeq != sessionSeq
            ) {
                val baseSession = WorkoutSession(
                    timestampMs = System.currentTimeMillis(),
                    durationSec = state.elapsedSec.roundToInt().coerceAtLeast(10),
                    distanceM = if (state.distanceM.isFinite()) state.distanceM.coerceAtLeast(0.0) else 0.0,
                    mode = "free",
                )
                repo.updateProfile(activeId) { p ->
                    p.copy(history = listOf(baseSession) + p.history)
                }
                autoRecordedSeq = sessionSeq
                autoRecordedProfileId = activeId
            }
        }
        observedActive = false
    }

    /** Records (or enriches in-place if auto-recorded) the completed workout session idempotently. */
    fun recordSession(
        durationSec: Int,
        distanceM: Double,
        mode: String?,
        hrSnapshotJson: String?,
    ): RecordSessionResult = synchronized(lock) {
        val activeId = activeProfileId ?: return RecordSessionResult(false, "no_profile", null)
        if (activeId == AppConfigDefaults.GUEST_ID || durationSec < 10) {
            return RecordSessionResult(false, "ignored", null)
        }
        if (sessionSeq > 0L && recordedClientSeq == sessionSeq) {
            return RecordSessionResult(false, "already_recorded", activeProfile())
        }
        val rawSnap = hrSnapshotJson.orEmpty()
        val snap = if (rawSnap.isNotBlank()) JsonCodec.parseObject(rawSnap) else null
        val hrMethod = (snap?.str("method", "") ?: "").trim().take(32)
        val hrBounds = (snap?.get("boundsBpm") as? List<*>)
            ?.mapNotNull { (it as? Number)?.toInt()?.takeIf { b -> b in 40..230 } }
            ?.take(4) ?: emptyList()
        val hrSecs = (snap?.get("zoneSecs") as? List<*>)
            ?.mapNotNull { (it as? Number)?.toInt()?.coerceAtLeast(0) }
            ?.take(5) ?: emptyList()
        val cleanDist = if (distanceM.isFinite()) distanceM.coerceAtLeast(0.0) else 0.0
        val cleanMode = mode.orEmpty().trim().take(24).ifBlank { "free" }

        val updated = if (sessionSeq > 0L && autoRecordedSeq == sessionSeq && autoRecordedProfileId == activeId) {
            repo.updateProfile(activeId) { p ->
                val head = p.history.firstOrNull()
                if (head != null) {
                    val enriched = head.copy(
                        durationSec = durationSec,
                        distanceM = cleanDist,
                        mode = cleanMode,
                        hrMethod = hrMethod,
                        hrBoundsBpm = hrBounds,
                        hrZoneSecs = hrSecs,
                    )
                    p.copy(history = listOf(enriched) + p.history.drop(1))
                } else {
                    val fresh = WorkoutSession(
                        timestampMs = System.currentTimeMillis(),
                        durationSec = durationSec,
                        distanceM = cleanDist,
                        mode = cleanMode,
                        hrMethod = hrMethod,
                        hrBoundsBpm = hrBounds,
                        hrZoneSecs = hrSecs,
                    )
                    p.copy(history = listOf(fresh) + p.history)
                }
            }
        } else {
            val session = WorkoutSession(
                timestampMs = System.currentTimeMillis(),
                durationSec = durationSec,
                distanceM = cleanDist,
                mode = cleanMode,
                hrMethod = hrMethod,
                hrBoundsBpm = hrBounds,
                hrZoneSecs = hrSecs,
            )
            repo.updateProfile(activeId) { p ->
                p.copy(history = listOf(session) + p.history)
            }
        }
        if (updated != null && sessionSeq > 0L) {
            recordedClientSeq = sessionSeq
            autoRecordedSeq = sessionSeq
            autoRecordedProfileId = activeId
        }
        RecordSessionResult(
            ok = updated != null,
            error = if (updated == null) "not_found" else "",
            profile = updated,
        )
    }

    /** Starts a BLE scan (call only after Android location/BLE permission is granted). */
    fun startHrScan() {
        hr.scan()
    }

    fun stopHrScan() {
        hr.stopScan()
    }

    /** Pairs a BLE heart-rate strap exclusively to [profileId] and connects it if active. */
    fun pairStrapForProfile(profileId: String, address: String, name: String): UserProfile? = synchronized(lock) {
        hr.stopScan()
        val updated = repo.pairHeartRateStrap(profileId, address, name) ?: return null
        if (activeProfileId == updated.id) {
            applyProfileToHardwareLocked(updated, clearBpmOnSwitch = true)
        }
        updated
    }

    /** Reconnects [profileId]'s paired BLE monitor, or does nothing if already connected or inactive. */
    fun reconnectHrForProfile(profileId: String): Boolean = synchronized(lock) {
        if (activeProfileId != profileId) return false
        val p = repo.profileById(profileId) ?: return false
        val addr = p.hr.address
        if (addr.isBlank() || p.hr.source == AppConfigDefaults.HR_GRIPS) return false
        if (hr.connected && hr.activeAddress().equals(addr, ignoreCase = true)) return false
        hr.disconnect()
        box.reportExternalHeartRate(0)
        hr.connect(addr)
        true
    }

    /** Forgets the paired BLE heart-rate strap for [profileId] only. */
    fun forgetStrapForProfile(profileId: String): UserProfile? = synchronized(lock) {
        val updated = repo.forgetHeartRateStrap(profileId) ?: return null
        if (activeProfileId == updated.id) {
            hr.disconnect()
            box.reportExternalHeartRate(0)
            box.setHeartRateMode(HrSourceMode.fromKey(updated.hr.source))
        }
        updated
    }

    /**
     * Receives live BPM callbacks from [HeartRateController] and forwards them to
     * [TreadmillBox] ONLY when the currently active profile actually expects BLE HR.
     * Prevents ghost readings after disconnect or while on Home / `grips`-only profiles.
     */
    fun onExternalBpm(bpm: Int) = onExternalBpm(hr.activeAddress(), bpm)

    fun onExternalBpm(sourceAddress: String, bpm: Int) = synchronized(lock) {
        if (bpm <= 0) {
            box.reportExternalHeartRate(0)
            return
        }
        val profile = activeProfile()
        if (profile == null ||
            profile.hr.source == AppConfigDefaults.HR_GRIPS ||
            !profile.hr.hasStrap
        ) {
            box.reportExternalHeartRate(0)
            return
        }
        // Only accept readings from the active person's own strap
        if (!sourceAddress.equals(profile.hr.address, ignoreCase = true) ||
            !hr.activeAddress().equals(profile.hr.address, ignoreCase = true)
        ) {
            box.reportExternalHeartRate(0)
            return
        }
        box.reportExternalHeartRate(bpm)
    }

    /** Starts a workout using the active person's latest warm-up/cool-down configuration. */
    fun startWorkout() {
        synchronized(lock) {
            if (box.currentState().hasActiveSession) return
            activeProfile()?.let { p ->
                box.configureWorkout(
                    warmupMs = p.workout.warmupMs,
                    warmupKph = p.workout.warmupKph,
                    cooldownMs = p.workout.cooldownMs,
                )
            }
            box.startWorkout()
        }
    }

    /** Ends the active workout using the active person's personal cool-down duration (cancels countdown safely). */
    fun endActiveWorkout() {
        val state = box.currentState()
        if (state.awaitingStart) {
            box.pauseBelt()
            return
        }
        val cdMs = activeProfile()?.workout?.cooldownMs ?: TreadmillBox.DEFAULT_COOLDOWN_MS
        box.endWorkout(cdMs)
    }

    /** Disconnects BLE cleanly on Activity shutdown (without touching USB in TreadmillBox). */
    fun shutdown() {
        synchronized(lock) {
            hr.disconnect()
            box.reportExternalHeartRate(0)
        }
    }

    /** JSON status snapshot for the active (or specified) person's personal HR monitor. */
    fun hrStatusJson(profileId: String? = null): String = synchronized(lock) {
        val targetId = profileId ?: activeProfileId
        val profile = targetId?.let { repo.profileById(it) }
        val pairedAddr = profile?.hr?.address.orEmpty()
        val pairedName = profile?.hr?.name.orEmpty()
        val isBound = pairedAddr.isNotBlank() &&
            activeProfileId == profile?.id &&
            hr.activeAddress().equals(pairedAddr, ignoreCase = true)

        val isConnected = isBound && hr.connected
        val map = linkedMapOf<String, Any?>(
            "available" to hr.available,
            "scanning" to hr.scanning,
            "connected" to isConnected,
            "bpm" to (if (isConnected) hr.bpm() else 0),
            "battery" to (if (isConnected) hr.battery else -1),
            "source" to (profile?.hr?.source ?: AppConfigDefaults.DEFAULT_HR_SOURCE),
            "name" to pairedName,
            "address" to pairedAddr,
        )
        JsonCodec.stringify(map)
    }

    fun hrFoundJson(): String {
        val list = hr.discoveredDevices().map { d ->
            linkedMapOf<String, Any?>(
                "address" to d.address,
                "name" to d.name,
                "rssi" to d.rssi,
            )
        }
        return JsonCodec.stringify(list)
    }

    private fun applyProfileToHardwareLocked(profile: UserProfile, clearBpmOnSwitch: Boolean) {
        box.configureWorkout(
            warmupMs = profile.workout.warmupMs,
            warmupKph = profile.workout.warmupKph,
            cooldownMs = profile.workout.cooldownMs,
        )
        val hrMode = HrSourceMode.fromKey(profile.hr.source)
        box.setHeartRateMode(hrMode)

        if (hrMode == HrSourceMode.GRIPS || !profile.hr.hasStrap) {
            hr.disconnect()
            box.reportExternalHeartRate(0)
            return
        }

        val currentAddr = hr.activeAddress()
        val sameStrap = currentAddr.equals(profile.hr.address, ignoreCase = true)
        if (!sameStrap) {
            box.reportExternalHeartRate(0)
            hr.connect(profile.hr.address)
        } else {
            if (clearBpmOnSwitch) {
                box.reportExternalHeartRate(0)
            }
            if (!hr.connected) {
                hr.connect(profile.hr.address)
            } else if (!clearBpmOnSwitch) {
                box.reportExternalHeartRate(hr.bpm())
            }
        }
    }
}
