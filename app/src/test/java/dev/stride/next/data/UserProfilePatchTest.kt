package dev.stride.next.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class UserProfilePatchTest {

    private fun baseProfile(): UserProfile = UserProfile(
        id = "alice",
        name = "Alice",
        color = "#39e0ff",
        icon = "runner",
        language = "fr",
        unitSystem = "metric",
        speedMode = "speed",
        hudId = "track",
        centerView = "track",
        hr = HrPrefs(
            source = "strap",
            address = "AA:BB:CC:DD:EE:01",
            name = "Polar H10",
            zoneConfig = HeartRateZoneConfig(age = 38, zoneCount = 5, calculationMethod = "PERCENT_MAX"),
        ),
        workout = WorkoutPrefs(warmupMin = 2, warmupKph = 3.5, cooldownMin = 3),
        history = listOf(WorkoutSession(timestampMs = 1_000L, durationSec = 600, distanceM = 1_500.0, mode = "free")),
    )

    @Test
    fun partialPatchPreservesUntouchedFields() {
        val patched = baseProfile().applyPatch(mapOf("language" to "en"))
        assertEquals("en", patched.language)
        assertEquals("Alice", patched.name)
        assertEquals("AA:BB:CC:DD:EE:01", patched.hr.address)
        assertEquals("Polar H10", patched.hr.name)
        assertEquals("strap", patched.hr.source)
        assertEquals(38, patched.hr.zoneConfig.age)
        assertEquals(2, patched.workout.warmupMin)
        assertEquals(3.5, patched.workout.warmupKph, 1e-6)
        assertEquals(3, patched.workout.cooldownMin)
        assertEquals(1, patched.history.size)
    }

    @Test
    fun invalidEnumsAndFormattingAreNormalized() {
        val longIcon = "abcdefghijklmnopqrstuvwxyz123456"
        val patched = baseProfile().applyPatch(
            mapOf(
                "hudId" to "BAD HUD!!",
                "centerView" to "unknown",
                "speedMode" to "invalid",
                "unitSystem" to "furlongs",
                "language" to "de",
                "color" to "not-a-color",
                "icon" to "  $longIcon  ",
                "name" to "  Marie   Claire  ",
            )
        )
        assertEquals(AppConfigDefaults.DEFAULT_HUD_ID, patched.hudId)
        assertEquals(AppConfigDefaults.DEFAULT_CENTER_VIEW, patched.centerView)
        assertEquals(AppConfigDefaults.DEFAULT_SPEED_MODE, patched.speedMode)
        assertEquals(AppConfigDefaults.DEFAULT_UNIT_SYSTEM, patched.unitSystem)
        assertEquals(AppConfigDefaults.DEFAULT_LANG, patched.language)
        assertEquals(AppConfigDefaults.DEFAULT_AVATAR_COLOR, patched.color)
        assertEquals(24, patched.icon.length)
        assertEquals("Marie Claire", patched.name)
    }

    @Test
    fun workoutBoundsAreClamped() {
        val low = baseProfile().applyPatch(
            mapOf("warmupMin" to -2, "cooldownMin" to -1, "warmupKph" to 0.5)
        )
        assertEquals(0, low.workout.warmupMin)
        assertEquals(0, low.workout.cooldownMin)
        assertEquals(AppConfigDefaults.MIN_WARMUP_KPH, low.workout.warmupKph, 1e-6)

        val high = baseProfile().applyPatch(
            mapOf("warmupMin" to 99, "cooldownMin" to 10, "warmupKph" to 12.0)
        )
        assertEquals(5, high.workout.warmupMin)
        assertEquals(5, high.workout.cooldownMin)
        assertEquals(AppConfigDefaults.MAX_WARMUP_KPH, high.workout.warmupKph, 1e-6)

        val zeroSpeed = baseProfile().applyPatch(mapOf("warmupKph" to 0.0))
        assertEquals(AppConfigDefaults.DEFAULT_WARMUP_KPH, zeroSpeed.workout.warmupKph, 1e-6)
    }

    @Test
    fun hrZoneConfigPatchValidatesManualBounds() {
        val valid = baseProfile().applyPatch(
            mapOf(
                "hrZoneConfig" to mapOf(
                    "age" to 42,
                    "zoneCount" to 4,
                    "calculationMethod" to "MANUAL",
                    "manualBoundsBpm" to listOf(120, 140, 160),
                )
            )
        )
        assertEquals(42, valid.hr.zoneConfig.age)
        assertEquals(4, valid.hr.zoneConfig.zoneCount)
        assertEquals("MANUAL", valid.hr.zoneConfig.calculationMethod)
        assertEquals(listOf(120, 140, 160), valid.hr.zoneConfig.manualBoundsBpm)

        val invalid = baseProfile().applyPatch(
            mapOf(
                "hrZoneConfig" to mapOf(
                    "zoneCount" to 4,
                    "calculationMethod" to "MANUAL",
                    "manualBoundsBpm" to listOf(150, 140, 160),
                )
            )
        )
        assertEquals("PERCENT_MAX", invalid.hr.zoneConfig.calculationMethod)
        assertTrue(invalid.hr.zoneConfig.manualBoundsBpm.isEmpty())
    }

    @Test
    fun hudPrefsPatchMergesPerHudAndRoundTrips() {
        val step1 = baseProfile().applyPatch(
            mapOf(
                "hudPrefs" to mapOf(
                    "studio" to mapOf(
                        "hrRange" to "all",
                        "leftPage" to 1,
                        "rightPage" to 2,
                        "hcTimeMode" to "session",
                    )
                )
            )
        )
        val step2 = step1.applyPatch(
            mapOf(
                "hudPrefs" to mapOf(
                    "studio" to mapOf("spRange" to "30m"),
                    "track" to mapOf("hcRange" to "30m"),
                )
            )
        )
        val json = JsonCodec.stringify(step2.toMap())
        val parsed = JsonCodec.parseObject(json)!!
        val restored = UserProfile.fromMap(parsed, emptySet())!!

        val hudPrefs = restored.extensions["hudPrefs"] as Map<*, *>
        val studio = hudPrefs["studio"] as Map<*, *>
        val track = hudPrefs["track"] as Map<*, *>
        assertEquals("all", studio["hrRange"])
        assertEquals("30m", studio["spRange"])
        assertEquals(1, (studio["leftPage"] as Number).toInt())
        assertEquals(2, (studio["rightPage"] as Number).toInt())
        assertEquals("session", studio["hcTimeMode"])
        assertEquals("30m", track["hcRange"])
    }

    @Test
    fun hudPrefsPatchSanitizesInvalidEntries() {
        val patched = baseProfile().applyPatch(
            mapOf(
                "hudPrefs" to mapOf(
                    "BAD HUD!!" to mapOf("hrRange" to "all"),
                    "studio" to mapOf(
                        "hrRange" to "  all  ",
                        "nested" to mapOf("a" to 1),
                        "bad key!" to "ignored",
                    ),
                )
            )
        )
        val hudPrefs = patched.extensions["hudPrefs"] as Map<*, *>
        assertTrue("BAD HUD!!" !in hudPrefs)
        val studio = hudPrefs["studio"] as Map<*, *>
        assertEquals("all", studio["hrRange"])
        assertTrue("nested" !in studio)
        assertTrue("bad key!" !in studio)
    }

    @Test
    fun hudPrefsEnforcesStudio14Keys32CapNullDelete32CharTruncateAndNonFinite() {
        val studioPatch = linkedMapOf<String, Any?>(
            "leftPage" to 0, "rightPage" to 1, "hrRange" to "10m", "spRange" to "30m",
            "hcTimeMode" to "zone", "uniMode" to 1, "uniSeries" to "spd,inc",
            "uniRange" to "all", "uniScale" to "auto",
            "top0" to "dist,lap", "top1" to "time,ztm", "top2" to "pace,apce,gap",
            "top3" to "cal,wat", "top4" to "elev,vam",
            "longVal" to "a".repeat(50),
            "nanVal" to Double.NaN,
            "infVal" to Double.POSITIVE_INFINITY,
        )
        for (i in 0 until 25) studioPatch["extra_$i"] = i
        val patched = baseProfile().applyPatch(mapOf("hudPrefs" to mapOf("studio" to studioPatch)))
        val studio = (patched.extensions["hudPrefs"] as Map<*, *>)["studio"] as Map<*, *>
        assertEquals(AppConfigDefaults.MAX_HUD_PREF_KEYS, studio.size)
        assertEquals("auto", studio["uniScale"])
        assertEquals("elev,vam", studio["top4"])
        assertEquals(32, (studio["longVal"] as String).length)
        assertTrue("nanVal" !in studio)
        assertTrue("infVal" !in studio)

        val deleted = patched.applyPatch(mapOf("hudPrefs" to mapOf("studio" to mapOf("top4" to null))))
        val studioAfter = (deleted.extensions["hudPrefs"] as Map<*, *>)["studio"] as Map<*, *>
        assertTrue("top4" !in studioAfter)
    }
}
