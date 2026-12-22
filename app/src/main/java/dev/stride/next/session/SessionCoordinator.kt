package dev.stride.next.session

import dev.stride.next.core.HrSourceMode
import dev.stride.next.core.TreadmillBox
import dev.stride.next.data.AppConfigDefaults
import dev.stride.next.data.JsonCodec
import dev.stride.next.data.ProfileRepository
import dev.stride.next.data.UserProfile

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
    private val lock = Any()

    @Volatile
    private var activeProfileId: String? = null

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
        if (!force && currentId != null && currentId != profileId && box.currentState().hasActiveSession) {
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
            activeProfile()?.let { p ->
                box.configureWorkout(
                    warmupMs = p.workout.warmupMs,
                    warmupKph = p.workout.warmupKph,
                    cooldownMs = p.workout.cooldownMs,
                )
            }
        }
        box.startWorkout()
    }

    /** Ends the active workout using the active person's personal cool-down duration. */
    fun endActiveWorkout() {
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
    fun hrStatusJson(profileId: String? = activeProfileId): String {
        val profile = profileId?.let { repo.profileById(it) }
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
        return JsonCodec.stringify(map)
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
