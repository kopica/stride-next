package dev.stride.next.data

import dev.stride.next.InMemoryConfigStore
import dev.stride.next.core.TreadmillBox
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ProfileRepositoryTest {

    @Test
    fun crudProfilesAndSlugGeneration() {
        val store = InMemoryConfigStore()
        val repo = ProfileRepository(store)

        val eve = repo.addProfile("  Éve  ")
        assertNotNull(eve)
        assertEquals("eve", eve!!.id)
        assertEquals("Éve", eve.name)
        assertEquals("fr", eve.language)
        assertEquals("metric", eve.unitSystem)
        assertEquals("track", eve.hudId)

        // Duplicate name rejected case-insensitively
        assertNull(repo.addProfile("éve"))
        assertNull(repo.addProfile("   "))

        // Second person gets distinct color and id
        val bob = repo.addProfile("Bob")
        assertNotNull(bob)
        assertEquals("bob", bob!!.id)
        assertTrue(bob.color != eve.color)

        // Rename preserves immutable id
        val renamed = repo.renameProfile(eve.id, "Céline")
        assertNotNull(renamed)
        assertEquals("eve", renamed!!.id)
        assertEquals("Céline", renamed.name)

        // Cannot rename to collide with Bob
        assertNull(repo.renameProfile(eve.id, "BOB"))

        // Persist & reload round-trip
        val reloaded = ProfileRepository(InMemoryConfigStore(json = store.json))
        assertEquals(2, reloaded.profiles().size)
        assertEquals("Céline", reloaded.profileById("eve")?.name)
        assertEquals("Bob", reloaded.profileById("bob")?.name)

        assertTrue(reloaded.removeProfile("bob"))
        assertFalse(reloaded.removeProfile("bob"))
        assertEquals(1, reloaded.profiles().size)
    }

    @Test
    fun perPersonSettingsAreStrictlyIsolatedAndClamped() {
        val store = InMemoryConfigStore()
        val repo = ProfileRepository(store)
        val alice = repo.addProfile("Alice")!!
        val bob = repo.addProfile("Bob")!!

        val updatedAlice = repo.updateProfile(alice.id) { p ->
            p.copy(
                language = "en",
                unitSystem = "imperial",
                speedMode = "pace",
                hudId = "pacer",
                workout = WorkoutPrefs(
                    warmupMin = 99,     // clamped to 5
                    warmupKph = 15.0,   // clamped to MAX_WARMUP_KPH (6.0)
                    cooldownMin = -3,   // clamped to 0
                ),
            )
        }!!
        repo.pairHeartRateStrap(alice.id, "aa:bb:cc:dd:ee:01", "Polar H10")

        val freshAlice = repo.profileById(alice.id)!!
        val freshBob = repo.profileById(bob.id)!!

        // Alice got her exact exclusive settings (clamped safely)
        assertEquals("en", freshAlice.language)
        assertEquals("imperial", freshAlice.unitSystem)
        assertEquals("pace", freshAlice.speedMode)
        assertEquals("pacer", freshAlice.hudId)
        assertEquals(5, freshAlice.workout.warmupMin)
        assertEquals(TreadmillBox.MAX_WARMUP_KPH, freshAlice.workout.warmupKph, 1e-6)
        assertEquals(0, freshAlice.workout.cooldownMin)
        assertEquals("AA:BB:CC:DD:EE:01", freshAlice.hr.address)
        assertEquals("Polar H10", freshAlice.hr.name)

        // Bob is 100% untouched
        assertEquals("fr", freshBob.language)
        assertEquals("metric", freshBob.unitSystem)
        assertEquals("speed", freshBob.speedMode)
        assertEquals("track", freshBob.hudId)
        assertEquals(2, freshBob.workout.warmupMin)
        assertEquals(3.0, freshBob.workout.warmupKph, 1e-6)
        assertEquals(2, freshBob.workout.cooldownMin)
        assertEquals("", freshBob.hr.address)

        // NaN / too-low warmupKph clamped safely
        val lowWarmup = repo.updateProfile(bob.id) { p ->
            p.copy(workout = WorkoutPrefs(warmupKph = 0.2))
        }!!
        assertEquals(TreadmillBox.MIN_WARMUP_KPH, lowWarmup.workout.warmupKph, 1e-6)

        val nanWarmup = repo.updateProfile(bob.id) { p ->
            p.copy(workout = WorkoutPrefs(warmupKph = Double.NaN))
        }!!
        assertEquals(TreadmillBox.DEFAULT_WARMUP_KPH, nanWarmup.workout.warmupKph, 1e-6)
        assertEquals(updatedAlice.id, freshAlice.id)
    }

    @Test
    fun pairingStrapPromotesGripsModeToAutoAndForgetOnlyAffectsTarget() {
        val repo = ProfileRepository(InMemoryConfigStore())
        val alice = repo.addProfile("Alice")!!
        val bob = repo.addProfile("Bob")!!

        val customZones = HeartRateZoneConfig(
            age = 48,
            maxHrFormula = "TANAKA",
            restingHr = 52,
            calculationMethod = "KARVONEN_HRR",
            zoneCount = 4,
        )
        repo.updateProfile(alice.id) { it.copy(hr = HrPrefs(source = "grips", zoneConfig = customZones)) }
        repo.pairHeartRateStrap(bob.id, "11:22:33:44:55:66", "Garmin HRM")

        val pairedAlice = repo.pairHeartRateStrap(alice.id, "AA:11:22:33:44:55", "Polar H10")!!
        assertEquals("auto", pairedAlice.hr.source)
        assertEquals("AA:11:22:33:44:55", pairedAlice.hr.address)
        // Regression test: pairing a strap must preserve custom HR zone settings
        assertEquals(48, pairedAlice.hr.zoneConfig.age)
        assertEquals("TANAKA", pairedAlice.hr.zoneConfig.maxHrFormula)
        assertEquals(52, pairedAlice.hr.zoneConfig.restingHr)
        assertEquals("KARVONEN_HRR", pairedAlice.hr.zoneConfig.calculationMethod)
        assertEquals(4, pairedAlice.hr.zoneConfig.zoneCount)

        repo.forgetHeartRateStrap(alice.id)
        val afterForget = repo.profileById(alice.id)!!
        assertEquals("", afterForget.hr.address)
        assertEquals(48, afterForget.hr.zoneConfig.age)
        assertEquals("KARVONEN_HRR", afterForget.hr.zoneConfig.calculationMethod)
        assertEquals("11:22:33:44:55:66", repo.profileById(bob.id)!!.hr.address)
    }

    @Test
    fun guestProfileIsEphemeralAndRespectsAllowGuest() {
        val store = InMemoryConfigStore()
        val repo = ProfileRepository(store)
        val initialWrites = store.writes

        val updatedGuest = repo.updateProfile(AppConfigDefaults.GUEST_ID) {
            it.copy(language = "en", unitSystem = "imperial", hudId = "pacer")
        }
        assertNotNull(updatedGuest)
        assertEquals("en", repo.profileById(AppConfigDefaults.GUEST_ID)?.language)
        assertEquals("imperial", repo.profileById(AppConfigDefaults.GUEST_ID)?.unitSystem)
        // Updating Guest does not persist to disk or pollute profiles list
        assertEquals(initialWrites, store.writes)
        assertTrue(repo.profiles().isEmpty())

        repo.resetGuest()
        assertEquals("fr", repo.profileById(AppConfigDefaults.GUEST_ID)?.language)
        assertEquals("metric", repo.profileById(AppConfigDefaults.GUEST_ID)?.unitSystem)

        // Disabling allowGuest blocks Guest lookups/updates
        repo.updateGlobal { it.copy(allowGuest = false) }
        assertNull(repo.profileById(AppConfigDefaults.GUEST_ID))
        assertNull(repo.updateProfile(AppConfigDefaults.GUEST_ID) { it.copy(language = "en") })
    }

    @Test
    fun migratesLegacySharedPreferencesCleanlyWithoutLeakingSingleStrap() {
        val legacy = LegacySettingsSnapshot(
            people = listOf(
                LegacySettingsSnapshot.LegacyPerson("alice", "Alice", "mph"),
                LegacySettingsSnapshot.LegacyPerson("bob", "Bob", "pace"),
            ),
            defaultWalker = "Alice",
            allowGuest = false,
            language = "en",
            warmupMin = 3,
            cooldownMin = 1,
            warmupKph = 4.0,
            hrSource = "strap",
            hrAddr = "aa:bb:cc:dd:ee:ff",
            hrName = "Polar H10",
            sleepMin = 15,
            brightness = "bright",
            uiScale = 110,
        )
        val store = InMemoryConfigStore(legacy = legacy)
        val repo = ProfileRepository(store)

        assertEquals("en", repo.global().language)
        assertFalse(repo.global().allowGuest)
        assertEquals(15, repo.global().sleepMin)
        assertEquals("bright", repo.global().brightness)
        assertEquals(110, repo.global().uiScale)

        val alice = repo.profileById("alice")!!
        val bob = repo.profileById("bob")!!

        assertEquals("imperial", alice.unitSystem)
        assertEquals("speed", alice.speedMode)
        assertEquals(3, alice.workout.warmupMin)
        assertEquals(4.0, alice.workout.warmupKph, 1e-6)
        assertEquals(1, alice.workout.cooldownMin)
        // Only defaultWalker Alice inherits the legacy single strap
        assertEquals("strap", alice.hr.source)
        assertEquals("AA:BB:CC:DD:EE:FF", alice.hr.address)

        assertEquals("metric", bob.unitSystem)
        assertEquals("pace", bob.speedMode)
        assertEquals("", bob.hr.address)
        assertEquals("auto", bob.hr.source)
        // Migration persisted v1 document immediately
        assertEquals(1, store.writes)
    }

    @Test
    fun multiUserMigrationWithoutDefaultWalkerDoesNotLeakStrap() {
        val legacy = LegacySettingsSnapshot(
            people = listOf(
                LegacySettingsSnapshot.LegacyPerson("a", "Alice", "kph"),
                LegacySettingsSnapshot.LegacyPerson("b", "Bob", "kph"),
            ),
            defaultWalker = "",
            hrAddr = "AA:BB:CC:DD:EE:FF",
            hrName = "Shared Strap",
        )
        val repo = ProfileRepository(InMemoryConfigStore(legacy = legacy))
        assertEquals("", repo.profileById("a")!!.hr.address)
        assertEquals("", repo.profileById("b")!!.hr.address)
    }

    @Test
    fun preservesFutureExtensionsAndRecoversFromCorruptJson() {
        val raw = """
            {
              "schemaVersion": 1,
              "global": { "language": "fr", "extensions": { "haUrl": "http://ha.local" } },
              "profiles": [
                {
                  "id": "alice",
                  "name": "Alice",
                  "hudId": "future_hud_9",
                  "extensions": { "hrMax": 185, "haPerson": "person.alice" }
                }
              ],
              "extensions": { "customRoot": true }
            }
        """.trimIndent()

        val store = InMemoryConfigStore(json = raw)
        val repo = ProfileRepository(store)
        val alice = repo.profileById("alice")!!
        assertEquals("future_hud_9", alice.hudId)
        assertEquals(185L, alice.extensions["hrMax"])
        assertEquals("http://ha.local", repo.global().extensions["haUrl"])

        // Mutation still preserves extensions
        repo.updateProfile("alice") { it.copy(language = "en") }
        val reloaded = ProfileRepository(InMemoryConfigStore(json = store.json))
        assertEquals("person.alice", reloaded.profileById("alice")?.extensions?.get("haPerson"))
        assertEquals(true, reloaded.document().extensions["customRoot"])

        // Corrupt JSON triggers backup and falls back safely instead of throwing
        val brokenStore = InMemoryConfigStore(json = "{corrupt")
        val broken = ProfileRepository(brokenStore)
        assertEquals(1, brokenStore.corruptBackups)
        assertTrue(broken.profiles().isEmpty())
        assertEquals("fr", broken.global().language)
    }

    @Test
    fun legacySingleUserWithWhitespaceRetainsStrapAndResetGlobalPreservesExtensions() {
        val legacy = LegacySettingsSnapshot(
            people = listOf(LegacySettingsSnapshot.LegacyPerson("a", "  Alice  ", "kph")),
            defaultWalker = "",
            hrSource = "strap",
            hrAddr = "AA:BB:CC:DD:EE:FF",
            hrName = "Polar H10",
        )
        val repo = ProfileRepository(InMemoryConfigStore(legacy = legacy))
        assertEquals("AA:BB:CC:DD:EE:FF", repo.profileById("a")!!.hr.address)

        // resetGlobal(keepProfiles = true) preserves root extensions while syncing guest language
        val store = InMemoryConfigStore(
            json = """{"schemaVersion":1,"global":{"language":"en"},"profiles":[{"id":"a","name":"Alice"}],"extensions":{"keepMe":42}}"""
        )
        val repo2 = ProfileRepository(store)
        repo2.resetGlobal(keepProfiles = true)
        assertEquals(42L, repo2.document().extensions["keepMe"])
        assertEquals(1, repo2.profiles().size)
        assertEquals("fr", repo2.guestProfile().language)
    }

    @Test
    fun heartRateZoneConfigNormalizesAndMigratesLegacyFlatFields() {
        val badManual = HeartRateZoneConfig(
            age = 5,
            maxHrFormula = "UNKNOWN",
            customMaxHr = 300,
            restingHr = 20,
            lthr = 250,
            calculationMethod = "MANUAL",
            zoneCount = 4,
            manualBoundsBpm = listOf(140, 130, 160), // not strictly ascending
        ).normalized()
        assertEquals(10, badManual.age)
        assertEquals("FOX", badManual.maxHrFormula)
        assertEquals(230, badManual.customMaxHr)
        assertEquals(30, badManual.restingHr)
        assertEquals(220, badManual.lthr)
        assertEquals("PERCENT_MAX", badManual.calculationMethod)
        assertTrue(badManual.manualBoundsBpm.isEmpty())

        // Legacy flat HrPrefs fields migrate cleanly
        val migrated = HrPrefs.fromMap(
            mapOf(
                "source" to "auto",
                "zoneCount" to 3,
                "maxHr" to 180,
                "zoneBounds" to listOf(125, 155),
            )
        )
        assertEquals(3, migrated.zoneConfig.zoneCount)
        assertEquals("MANUAL", migrated.zoneConfig.maxHrFormula)
        assertEquals(180, migrated.zoneConfig.customMaxHr)
        assertEquals("MANUAL", migrated.zoneConfig.calculationMethod)
        assertEquals(listOf(125, 155), migrated.zoneConfig.manualBoundsBpm)
    }

    @Test
    fun existingCorruptEmptyOrUnreadableDocumentNeverFallsBackToLegacyMigration() {
        val legacy = LegacySettingsSnapshot(
            people = listOf(LegacySettingsSnapshot.LegacyPerson("legacy_alice", "LegacyAlice", "kph")),
            language = "en",
        )

        val corruptStore = InMemoryConfigStore(json = "{corrupt", legacy = legacy)
        val corruptRepo = ProfileRepository(corruptStore)
        assertEquals(1, corruptStore.corruptBackups)
        assertEquals(0, corruptStore.writes)
        assertTrue(corruptRepo.profiles().isEmpty())

        val emptyStore = InMemoryConfigStore(json = "", legacy = legacy)
        val emptyRepo = ProfileRepository(emptyStore)
        assertEquals(1, emptyStore.corruptBackups)
        assertEquals(0, emptyStore.writes)
        assertTrue(emptyRepo.profiles().isEmpty())

        val unreadableStore = InMemoryConfigStore(json = null, legacy = legacy, fileExists = true)
        val unreadableRepo = ProfileRepository(unreadableStore)
        assertEquals(1, unreadableStore.corruptBackups)
        assertEquals(0, unreadableStore.writes)
        assertTrue(unreadableRepo.profiles().isEmpty())
    }

    @Test
    fun workoutHistoryPreservesNewestFirstInsertionOrderOnOfflineRtcReset() {
        val repo = ProfileRepository(InMemoryConfigStore())
        val alice = repo.addProfile("Alice")!!
        val existing = (1..30).map { i ->
            WorkoutSession(
                timestampMs = 1_780_000_000_000L + i * 60_000L,
                durationSec = 600 + i,
                distanceM = 1_000.0 + i,
                mode = "free",
            )
        }
        val offlineResetWorkout = WorkoutSession(
            timestampMs = 1_000_000L, // 1970 RTC fallback
            durationSec = 1_800,
            distanceM = 5_000.0,
            mode = "free",
        )
        val updated = repo.updateProfile(alice.id) { p ->
            p.copy(history = listOf(offlineResetWorkout) + existing)
        }!!
        assertEquals(30, updated.history.size)
        assertEquals(1_000_000L, updated.history.first().timestampMs)
        assertEquals(1_800, updated.history.first().durationSec)
    }
}
