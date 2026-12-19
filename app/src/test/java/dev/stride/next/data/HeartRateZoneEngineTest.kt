package dev.stride.next.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HeartRateZoneEngineTest {

    @Test
    fun maxHrFormulasComputeExactValues() {
        val fox = HeartRateZoneConfig(age = 40, maxHrFormula = MaxHrFormula.FOX)
        assertEquals(180, fox.effectiveMaxHr())

        val tanaka = HeartRateZoneConfig(age = 40, maxHrFormula = MaxHrFormula.TANAKA)
        assertEquals(180, tanaka.effectiveMaxHr()) // 208 - 28 = 180

        val tanaka35 = HeartRateZoneConfig(age = 35, maxHrFormula = MaxHrFormula.TANAKA)
        assertEquals(184, tanaka35.effectiveMaxHr()) // round(208 - 24.5) = 184

        val manual = HeartRateZoneConfig(age = 40, maxHrFormula = MaxHrFormula.MANUAL, customMaxHr = 195)
        assertEquals(195, manual.effectiveMaxHr())
        assertEquals(172, manual.effectiveLthr()) // round(195 * 0.88) = 172
    }

    @Test
    fun percentMaxBoundsFor3_4_5Zones() {
        // maxHr = 200 -> exact integer math
        val base = HeartRateZoneConfig(
            maxHrFormula = MaxHrFormula.MANUAL,
            customMaxHr = 200,
            calculationMethod = HrCalcMethod.PERCENT_MAX,
        )
        assertEquals(listOf(150, 176), HeartRateZoneEngine.computeBoundsBpm(base.copy(zoneCount = 3)))
        assertEquals(listOf(120, 150, 180), HeartRateZoneEngine.computeBoundsBpm(base.copy(zoneCount = 4)))
        assertEquals(listOf(120, 140, 160, 180), HeartRateZoneEngine.computeBoundsBpm(base.copy(zoneCount = 5)))
    }

    @Test
    fun karvonenHrrBoundsFor3_4_5Zones() {
        // maxHr = 200, restingHr = 60 -> HRR = 140
        val base = HeartRateZoneConfig(
            maxHrFormula = MaxHrFormula.MANUAL,
            customMaxHr = 200,
            restingHr = 60,
            calculationMethod = HrCalcMethod.KARVONEN_HRR,
        )
        // 3 zones: 60 + 140*0.65 = 151, 60 + 140*0.83 = 176.2 -> 176
        assertEquals(listOf(151, 176), HeartRateZoneEngine.computeBoundsBpm(base.copy(zoneCount = 3)))
        // 4 zones (Google/Fitbit): 60 + 140*0.40 = 116, 60 + 140*0.60 = 144, 60 + 140*0.85 = 179
        assertEquals(listOf(116, 144, 179), HeartRateZoneEngine.computeBoundsBpm(base.copy(zoneCount = 4)))
        // 5 zones: 60 + 140*0.60 = 144, 158, 172, 186
        assertEquals(listOf(144, 158, 172, 186), HeartRateZoneEngine.computeBoundsBpm(base.copy(zoneCount = 5)))
    }

    @Test
    fun percentLthrBoundsFor3_4_5Zones() {
        val base = HeartRateZoneConfig(
            maxHrFormula = MaxHrFormula.MANUAL,
            customMaxHr = 200,
            lthr = 170,
            calculationMethod = HrCalcMethod.PERCENT_LTHR,
        )
        // 3 zones: round(170*0.85)=145, round(170*1.00)=170
        assertEquals(listOf(145, 170), HeartRateZoneEngine.computeBoundsBpm(base.copy(zoneCount = 3)))
        // 4 zones: round(170*0.81)=138, round(170*0.90)=153, 170
        assertEquals(listOf(138, 153, 170), HeartRateZoneEngine.computeBoundsBpm(base.copy(zoneCount = 4)))
        // 5 zones: round(170*0.81)=138, round(170*0.90)=153, round(170*0.94)=160, 170
        assertEquals(listOf(138, 153, 160, 170), HeartRateZoneEngine.computeBoundsBpm(base.copy(zoneCount = 5)))
    }

    @Test
    fun displayPercentMatchesMethod() {
        val cfgHrr = HeartRateZoneConfig(
            maxHrFormula = MaxHrFormula.MANUAL,
            customMaxHr = 200,
            restingHr = 60,
            calculationMethod = HrCalcMethod.KARVONEN_HRR,
        )
        val resHrr = HeartRateZoneEngine.displayPercent(130, cfgHrr)!!
        assertEquals(50, resHrr.percent)
        assertEquals("% FCR", resHrr.suffix)

        val cfgLthr = cfgHrr.copy(lthr = 160, calculationMethod = HrCalcMethod.PERCENT_LTHR)
        val resLthr = HeartRateZoneEngine.displayPercent(144, cfgLthr)!!
        assertEquals(90, resLthr.percent)
        assertEquals("% LTHR", resLthr.suffix)

        val cfgMax = cfgHrr.copy(calculationMethod = HrCalcMethod.PERCENT_MAX)
        val resMax = HeartRateZoneEngine.displayPercent(150, cfgMax)!!
        assertEquals(75, resMax.percent)
        assertEquals("% FC max", resMax.suffix)
    }

    @Test
    fun boundaryAndEdgeCases() {
        val bounds = listOf(120, 140, 160, 180) // 5 zones
        // Below Z1 minimum -> still maps safely to Z1 (index 0)
        assertEquals(0, HeartRateZoneEngine.zoneIndexForBpm(72, bounds))
        // Exactly on lower boundary of Z2 (120) -> Z2 (index 1)
        assertEquals(1, HeartRateZoneEngine.zoneIndexForBpm(120, bounds))
        // 1 bpm below boundary -> Z1 (index 0)
        assertEquals(0, HeartRateZoneEngine.zoneIndexForBpm(119, bounds))
        // Exactly on top boundary (180) -> Z5 (index 4)
        assertEquals(4, HeartRateZoneEngine.zoneIndexForBpm(180, bounds))
        // Above maxHr (212) -> Z5 (index 4)
        assertEquals(4, HeartRateZoneEngine.zoneIndexForBpm(212, bounds))
    }

    @Test
    fun manualBoundsValidationRejectsNonAscending() {
        assertTrue(HeartRateZoneEngine.isStrictlyIncreasing(listOf(115, 135, 155)))
        assertFalse(HeartRateZoneEngine.isStrictlyIncreasing(listOf(135, 135, 155)))
        assertFalse(HeartRateZoneEngine.isStrictlyIncreasing(listOf(140, 130, 155)))

        var threw = false
        try {
            HeartRateZoneEngine.validateManualBounds(listOf(140, 130, 155), 4)
        } catch (e: IllegalArgumentException) {
            threw = true
        }
        assertTrue(threw)
    }

    @Test
    fun bluetoothSignalLossPreservesZoneTimersWithoutIncrementing() {
        val cfg = HeartRateZoneConfig(
            maxHrFormula = MaxHrFormula.MANUAL,
            customMaxHr = 200,
            calculationMethod = HrCalcMethod.PERCENT_MAX,
            zoneCount = 4,
        )
        val tracker = HrZoneTracker(cfg)
        assertEquals(1, tracker.tick(130, 5)) // Z2 (+5s)
        assertEquals(2, tracker.tick(160, 3)) // Z3 (+3s)
        assertEquals(listOf(0, 5, 3, 0), tracker.zoneSeconds())

        // Signal lost: null and 0 BPM must NOT increment any zone and must preserve existing totals
        assertNull(tracker.tick(null, 10))
        assertNull(tracker.tick(0, 10))
        assertEquals(listOf(0, 5, 3, 0), tracker.zoneSeconds())

        // Reconnect resumes cleanly
        assertEquals(2, tracker.tick(162, 2))
        assertEquals(listOf(0, 5, 5, 0), tracker.zoneSeconds())
    }
}
