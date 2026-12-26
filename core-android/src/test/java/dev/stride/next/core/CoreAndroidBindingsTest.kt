package dev.stride.next.core

import android.os.FakeAndroidScheduler
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class CoreAndroidBindingsTest {

    @get:Rule
    val tempDir = TemporaryFolder()

    @Before
    fun setUp() {
        FakeAndroidScheduler.reset()
    }

    @Test
    fun hrSourceModeParsingHandlesCaseWhitespaceAndDefaults() {
        assertEquals(HrSourceMode.GRIPS, HrSourceMode.fromKey("grips"))
        assertEquals(HrSourceMode.GRIPS, HrSourceMode.fromKey("  GRIPS "))
        assertEquals(HrSourceMode.STRAP, HrSourceMode.fromKey("Strap"))
        assertEquals(HrSourceMode.AUTO, HrSourceMode.fromKey("auto"))
        assertEquals(HrSourceMode.AUTO, HrSourceMode.fromKey(""))
        assertEquals(HrSourceMode.AUTO, HrSourceMode.fromKey("unknown"))
        assertEquals(HrSourceMode.AUTO, HrSourceMode.fromKey(null))
    }

    @Test
    fun conflatedDispatcherCoalescesRapidBurstsAndIsolatesExceptions() {
        val delivered = mutableListOf<Int>()
        var failOn = -1
        val dispatcher = MainThreadConflatedDispatcher<Int> { v ->
            if (v == failOn) throw IllegalStateException("render crash")
            delivered += v
        }

        // Rapid burst before main looper drains -> only latest value is delivered
        dispatcher.dispatch(1)
        dispatcher.dispatch(2)
        dispatcher.dispatch(3)
        assertEquals(0, delivered.size)
        FakeAndroidScheduler.drainDue()
        assertEquals(listOf(3), delivered)

        // Exception inside callback is caught and does not break future deliveries
        failOn = 4
        dispatcher.dispatch(4)
        FakeAndroidScheduler.drainDue()
        assertEquals(listOf(3), delivered)

        dispatcher.dispatch(5)
        FakeAndroidScheduler.drainDue()
        assertEquals(listOf(3, 5), delivered)
    }

    @Test
    fun flightPersistenceWritesSanitizedDumpsPrunesOldFilesAndRotatesIncidents() {
        val persistence = AndroidFlightPersistence(
            filesDir = tempDir.root,
            tag = "TestCore",
            maxDumpFiles = 3,
        )

        val path = persistence.dumpJsonl("Crash / Weird!! Reason ###", "{\"k\":1}\n")
        assertNotNull(path)
        val dumped = File(path!!)
        assertTrue(dumped.exists())
        assertEquals("{\"k\":1}\n", dumped.readText(Charsets.UTF_8))
        assertTrue(dumped.name.startsWith("flight-"))
        assertTrue(dumped.name.endsWith("-crash_weird_reason.jsonl"))

        // Create extra dumps so pruning enforces maxDumpFiles = 3
        val dumpDir = File(tempDir.root, "flightbox")
        for (i in 1..5) {
            File(dumpDir, "flight-20260101-00000$i-000-old.jsonl").writeText("old-$i")
        }
        persistence.dumpJsonl("   ", "latest")
        val remaining = dumpDir.listFiles { f -> f.isFile && f.name.endsWith(".jsonl") }!!.toList()
        assertEquals(3, remaining.size)
        assertTrue(remaining.any { it.name.endsWith("-dump.jsonl") })

        // Simulate offline RTC reset to 1970: brand-new dump must still be kept even with older-sorting name
        val newerExisting = File(dumpDir, "flight-20990101-000001-000-future.jsonl")
        newerExisting.writeText("future")
        newerExisting.setLastModified(System.currentTimeMillis() + 60_000L)
        val rtcResetPath = persistence.dumpJsonl("rtc_reset", "keep-me")
        assertNotNull(rtcResetPath)
        assertTrue("Newly written dump must not be pruned", File(rtcResetPath!!).exists())

        // Incident log appends and rotates when exceeding 64 KiB
        persistence.recordIncident(monoMs = 15_000L, wallMs = 1_700_000_000_000L, line = "first incident")
        val incFile = File(tempDir.root, "incidents.log")
        assertTrue(incFile.exists())
        assertTrue(incFile.readText().contains("(up 15s) first incident"))

        incFile.writeText("x".repeat(65 * 1024))
        persistence.recordIncident(monoMs = 20_000L, wallMs = 1_700_000_005_000L, line = "after rotation")
        val rotatedContent = incFile.readText()
        assertTrue(rotatedContent.length < 1024)
        assertTrue(rotatedContent.contains("after rotation"))
    }

    @Test
    fun androidEngineClockReadsVirtualMonotonicTimeAndWakesPoll() {
        val clock = AndroidEngineClock()
        FakeAndroidScheduler.setElapsedRealtime(42_500L)
        assertEquals(42_500L, clock.elapsedMs())
        assertTrue(clock.wallMs() > 0L)

        // wakePoll releases a permit so awaitPoll returns immediately
        clock.wakePoll()
        clock.wakePoll() // idempotent when a permit is already available
        val startNanos = System.nanoTime()
        clock.awaitPoll(5_000L)
        val elapsedMs = (System.nanoTime() - startNanos) / 1_000_000L
        assertTrue("awaitPoll should wake immediately, took ${elapsedMs}ms", elapsedMs < 500L)
    }
}
