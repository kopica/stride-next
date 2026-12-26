package dev.stride.next.diag

import dev.stride.next.FakeTreadmillBox
import dev.stride.next.core.UsbLinkState
import dev.stride.next.engine.EngineSession
import dev.stride.next.engine.FlightRecorder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class AppFileLoggerTest {

    @get:Rule
    val tmp = TemporaryFolder()

    @Test
    fun rotatesFilesBySizeAndRespectsMaxFilesCap() {
        val dir = tmp.newFolder("logs")
        var wall = 1_700_000_000_000L
        var up = 10L
        val logger = AppFileLogger(
            dir = dir,
            maxFileBytes = 220L,
            maxFiles = 3,
            clockWallMs = { wall += 1000L; wall },
            clockUptimeSec = { up += 1L; up },
            async = false,
        )

        repeat(20) { idx ->
            logger.i("BLE", "event-$idx padding-to-force-size-based-rotation-cleanly")
        }

        val files = dir.listFiles()?.map { it.name }?.sorted().orEmpty()
        assertEquals(listOf("stride-app.1.log", "stride-app.2.log", "stride-app.log"), files)
        assertFalse(File(dir, "stride-app.3.log").exists())

        val latestText = File(dir, "stride-app.log").readText(Charsets.UTF_8)
        assertTrue(latestText.contains("event-19"))
        assertTrue(latestText.contains("I/BLE"))
    }

    @Test
    fun recentLinesFiltersByCategoryAndErrorsAndSanitizesNewlines() {
        val dir = tmp.newFolder("logs2")
        val logger = AppFileLogger(
            dir = dir,
            async = false,
            clockWallMs = { 1_700_000_000_000L },
            clockUptimeSec = { 42L },
        )

        logger.i("APP", "boot\nline2")
        logger.i("BLE", "scan started")
        logger.w("BLE", "handshake timeout")
        logger.e("JS", "TypeError: undefined")
        logger.i("BOX", "usb=CONNECTED")

        val all = logger.recentLines(limit = 10, filter = "ALL")
        assertEquals(5, all.size)
        assertTrue(all[0].contains("+42s I/APP boot line2"))

        val ble = logger.recentLines(limit = 10, filter = "BLE")
        assertEquals(2, ble.size)
        assertTrue(ble.all { it.contains("/BLE ") })

        val errs = logger.recentLines(limit = 10, filter = "ERR")
        assertEquals(2, errs.size)
        assertTrue(errs[0].contains("W/BLE"))
        assertTrue(errs[1].contains("E/JS"))

        val capped = logger.recentLines(limit = 2, filter = "ALL")
        assertEquals(2, capped.size)
        assertTrue(capped[1].contains("I/BOX usb=CONNECTED"))
    }

    @Test
    fun boxStateLoggerRecordsOnlyEdgesAndDrainsCriticalFlightEventsOnce() {
        val entries = mutableListOf<String>()
        val recorder = FlightRecorder(capacity = 32)
        val box = FakeTreadmillBox().apply {
            flightProvider = { recorder.snapshot() }
        }
        val boxLogger = BoxStateLogger(
            box = box,
            sink = { lvl, cat, msg -> entries += "$lvl/$cat $msg" },
            clockMs = { 10_000L },
        )

        val idle = box.state
        boxLogger.onUpdate(idle, UsbLinkState.WAITING_FOR_BOARD)
        val countAfterFirst = entries.size
        // Identical 5 Hz tick must produce zero log lines
        boxLogger.onUpdate(idle, UsbLinkState.WAITING_FOR_BOARD)
        assertEquals(countAfterFirst, entries.size)

        // Add normal exchange (ignored) + firewall + incident + rejected cmd
        recorder.recordExchange(100L, 1000L, byteArrayOf(1), byteArrayOf(2), 500L, "ok")
        recorder.recordFirewallBlock(101L, 1001L, byteArrayOf(3), "blocked moving frame during DMK")
        recorder.recordIncident(102L, 1002L, "DMK safety key removed")
        recorder.recordCommand(103L, 1003L, "setSpeed", "REJECTED:NaN")

        boxLogger.onUpdate(
            idle.copy(session = EngineSession.PAUSED, dmk = true, boardOk = false),
            UsbLinkState.CONNECTED,
        )
        assertTrue(entries.any { it.contains("I/BOX usb=CONNECTED") })
        assertTrue(entries.any { it.contains("W/BOX dmk=true") })
        assertTrue(entries.any { it.contains("W/BOX boardOk=false") })
        assertTrue(entries.any { it.contains("E/BOX [FIREWALL #2]") })
        assertTrue(entries.any { it.contains("E/BOX [INCIDENT #3]") })
        assertTrue(entries.any { it.contains("W/BOX [CMD #4]") })

        // Re-draining same snapshot does not duplicate events
        val countBeforeRedrain = entries.size
        boxLogger.drainFlightCriticalEvents()
        assertEquals(countBeforeRedrain, entries.size)
    }
}
