package dev.stride.next.core;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

import android.app.Activity;
import android.app.ActivityManager;
import android.app.Application;
import android.content.Context;
import android.content.ContextWrapper;
import android.content.Intent;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbEndpoint;
import android.hardware.usb.UsbInterface;
import android.hardware.usb.UsbManager;
import android.os.Build;
import android.os.FakeAndroidScheduler;
import dev.stride.next.engine.EngineState;
import dev.stride.next.engine.FitProTransport;
import dev.stride.next.engine.FlightRecorder;
import java.io.File;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.function.BooleanSupplier;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class RealTreadmillBoxLogicTest {

    @Rule
    public TemporaryFolder tempDir = new TemporaryFolder();

    private Application app;
    private ActivityManager activityManager;
    private UsbManager usbManager;

    @Before
    public void setUp() throws Exception {
        FakeAndroidScheduler.reset();
        resetRealTreadmillBoxSingleton();
        app = new Application();
        app.configureTestApp("dev.stride.next", tempDir.getRoot());
        activityManager = new ActivityManager();
        usbManager = new UsbManager();
        app.setSystemService(Context.ACTIVITY_SERVICE, activityManager);
        app.setSystemService(Context.USB_SERVICE, usbManager);
    }

    @After
    public void tearDown() throws Exception {
        stopActiveBoxIfAny();
        resetRealTreadmillBoxSingleton();
        FakeAndroidScheduler.reset();
    }

    private void stopActiveBoxIfAny() {
        try {
            Field instField = RealTreadmillBox.class.getDeclaredField("instance");
            instField.setAccessible(true);
            Object inst = instField.get(null);
            if (inst == null) return;
            Method release = RealTreadmillBox.class.getDeclaredMethod("releaseHardware", boolean.class);
            release.setAccessible(true);
            release.invoke(inst, false);
        } catch (Throwable ignored) {}
    }

    private void resetRealTreadmillBoxSingleton() throws Exception {
        Field instField = RealTreadmillBox.class.getDeclaredField("instance");
        instField.setAccessible(true);
        instField.set(null, null);
    }

    private UsbDevice fitProDevice(boolean withValidEndpoints) {
        UsbInterface iface = withValidEndpoints
                ? new UsbInterface(
                        new UsbEndpoint(UsbConstants.USB_ENDPOINT_XFER_INT, UsbConstants.USB_DIR_IN),
                        new UsbEndpoint(UsbConstants.USB_ENDPOINT_XFER_INT, UsbConstants.USB_DIR_OUT))
                : new UsbInterface(
                        new UsbEndpoint(UsbConstants.USB_ENDPOINT_XFER_INT, UsbConstants.USB_DIR_IN));
        return new UsbDevice(FitProTransport.USB_VID, FitProTransport.USB_PID, iface);
    }

    private void waitUntil(long timeoutMs, BooleanSupplier predicate) throws Exception {
        long deadline = System.currentTimeMillis() + timeoutMs;
        while (System.currentTimeMillis() < deadline) {
            FakeAndroidScheduler.drainDue();
            if (predicate.getAsBoolean()) return;
            Thread.sleep(10L);
        }
        FakeAndroidScheduler.drainDue();
        assertTrue("Condition not met within " + timeoutMs + "ms", predicate.getAsBoolean());
    }

    @Test
    public void singletonUnwrapsContextWrapperAndRespects650msAcquireDebounce() {
        Activity activity = new Activity(app);
        ContextWrapper wrapped = new ContextWrapper(activity);

        TreadmillBox box1 = TreadmillBox.Companion.get(
                wrapped, Arrays.asList("dev.stride.hud", "dev.stride.next", ""));
        TreadmillBox box2 = TreadmillBox.Companion.get(app, Collections.singletonList("dev.stride.hud"));
        assertSame(box1, box2);
        assertEquals(BuildConfig.CORE_HASH, box1.getCoreHash());
        assertEquals(BuildConfig.ENGINE_HASH, box1.getEngineHash());

        // Before 650 ms debounce expires, sibling app must NOT be stopped yet
        FakeAndroidScheduler.advanceBy(649L);
        assertTrue(activityManager.killedPackages.isEmpty());

        // At 650 ms, sibling package is stopped (own package and blank entries are skipped)
        FakeAndroidScheduler.advanceBy(1L);
        assertEquals(Collections.singletonList("dev.stride.hud"), activityManager.killedPackages);
        assertEquals(UsbLinkState.WAITING_FOR_BOARD, box1.usbState());
    }

    @Test
    public void permissionRequestDeniedThenGrantedConnectsBoardAndIdleStopReleasesUsb() throws Exception {
        UsbDevice device = fitProDevice(true);
        UsbDeviceConnection conn = new UsbDeviceConnection();
        usbManager.devices.put("/dev/bus/usb/001/002", device);
        usbManager.nextConnection = conn;

        Activity activity = new Activity(app);
        TreadmillBox box = TreadmillBox.Companion.get(activity, Collections.singletonList("dev.stride.hud"));
        List<UsbLinkState> observedStates = new ArrayList<>();
        box.addListener((EngineState state, UsbLinkState usb) -> observedStates.add(usb));
        FakeAndroidScheduler.drainDue();

        // Trigger 650 ms acquire -> board found without permission -> NEED_PERMISSION
        FakeAndroidScheduler.advanceBy(650L);
        waitUntil(1500L, () -> usbManager.permissionRequests.size() == 1
                && box.usbState() == UsbLinkState.NEED_PERMISSION);
        assertSame(device, usbManager.permissionRequests.get(0));

        // Permission denied broadcast -> resets hardwareActive and records error
        Intent deniedIntent = new Intent("dev.stride.next.USB_PERMISSION")
                .putExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)
                .putExtra(UsbManager.EXTRA_DEVICE, device);
        app.dispatchBroadcast(deniedIntent);
        FakeAndroidScheduler.drainDue();
        assertEquals(UsbLinkState.NEED_PERMISSION, box.usbState());
        assertEquals("USB permission denied", box.usbError());

        // Permission granted broadcast -> stops sibling, opens HID interface, transitions to CONNECTED
        usbManager.grantedDevices.add(device);
        Intent grantedIntent = new Intent("dev.stride.next.USB_PERMISSION")
                .putExtra(UsbManager.EXTRA_PERMISSION_GRANTED, true)
                .putExtra(UsbManager.EXTRA_DEVICE, device);
        app.dispatchBroadcast(grantedIntent);
        FakeAndroidScheduler.drainDue();

        assertEquals(UsbLinkState.CONNECTED, box.usbState());
        assertNull(box.usbError());
        assertTrue(conn.claimed);
        assertEquals(2, activityManager.killedPackages.size());

        // Configuration change stop must NOT release USB
        activity.changingConfigurations = true;
        app.dispatchActivityStopped(activity);
        FakeAndroidScheduler.drainDue();
        assertEquals(UsbLinkState.CONNECTED, box.usbState());
        assertEquals(0, activity.finishCallCount);

        // Normal background stop while idle MUST release USB, close connection, and finish Activity
        activity.changingConfigurations = false;
        app.dispatchActivityStopped(activity);
        FakeAndroidScheduler.drainDue();
        assertEquals(UsbLinkState.RELEASED, box.usbState());
        assertTrue(conn.released);
        assertTrue(conn.closed);
        assertEquals(1, activity.finishCallCount);
        assertTrue(observedStates.contains(UsbLinkState.CONNECTED));
        assertTrue(observedStates.contains(UsbLinkState.RELEASED));

        // Re-opening a fresh Activity on the same singleton re-acquires cleanly after 650 ms
        UsbDeviceConnection conn2 = new UsbDeviceConnection();
        usbManager.nextConnection = conn2;
        Activity activity2 = new Activity(app);
        TreadmillBox.Companion.get(activity2, Collections.singletonList("dev.stride.hud"));
        FakeAndroidScheduler.advanceBy(650L);
        waitUntil(1500L, () -> box.usbState() == UsbLinkState.CONNECTED);
        assertTrue(conn2.claimed);
    }

    @Test
    public void activeSessionPreservesUsbWhenActivityStopsAndReleasesAfterReturningToWelcome() throws Exception {
        UsbDevice device = fitProDevice(true);
        UsbDeviceConnection conn = new UsbDeviceConnection();
        usbManager.devices.put("dev0", device);
        usbManager.grantedDevices.add(device);
        usbManager.nextConnection = conn;

        Activity activity = new Activity(app);
        TreadmillBox box = TreadmillBox.Companion.get(activity, Collections.singletonList("dev.stride.hud"));

        FakeAndroidScheduler.advanceBy(650L);
        waitUntil(1500L, () -> box.usbState() == UsbLinkState.CONNECTED);

        // Start a workout -> real TreadmillEngine immediately enters active session
        box.startWorkout();
        assertTrue(box.currentState().getHasActiveSession());

        // Activity goes to background during an active workout -> USB must stay CONNECTED
        app.dispatchActivityStopped(activity);
        FakeAndroidScheduler.drainDue();
        assertEquals(UsbLinkState.CONNECTED, box.usbState());
        assertFalse(conn.closed);
        assertEquals(0, activity.finishCallCount);

        // End session back to WELCOME and stop Activity -> USB is now released
        app.dispatchActivityStarted(activity);
        box.endWorkout(0L);
        box.home();
        assertFalse(box.currentState().getHasActiveSession());

        app.dispatchActivityStopped(activity);
        FakeAndroidScheduler.drainDue();
        assertEquals(UsbLinkState.RELEASED, box.usbState());
        assertTrue(conn.closed);
        assertEquals(1, activity.finishCallCount);
    }

    @Test
    public void openFailureReportsOpenFailedWithErrorMessage() throws Exception {
        UsbDevice device = fitProDevice(true);
        usbManager.devices.put("dev0", device);
        usbManager.grantedDevices.add(device);
        usbManager.nextConnection = null; // simulates another app holding USB

        Activity activity = new Activity(app);
        TreadmillBox box = TreadmillBox.Companion.get(activity, Collections.singletonList("dev.stride.hud"));
        FakeAndroidScheduler.advanceBy(650L);
        waitUntil(1500L, () -> box.usbState() == UsbLinkState.OPEN_FAILED);
        assertNotNull(box.usbError());
        assertTrue(box.usbError().contains("openDevice() null"));
    }

    @Test
    public void workoutConfigClampingExternalHrMarkerSanitizationAndAdbDump() throws Exception {
        RealTreadmillBox box = (RealTreadmillBox) TreadmillBox.Companion.get(
                app, Collections.singletonList("dev.stride.hud"));

        // Listener isolation on initial delivery
        List<UsbLinkState> delivered = new ArrayList<>();
        box.addListener((st, usb) -> { throw new RuntimeException("bad UI listener"); });
        box.addListener((st, usb) -> delivered.add(usb));
        FakeAndroidScheduler.drainDue();
        assertEquals(1, delivered.size());

        // Clamp workout config values
        box.configureWorkout(-500L, 50.0, 99_000_000L);
        Field warmupMsField = RealTreadmillBox.class.getDeclaredField("warmupMs");
        Field warmupKphField = RealTreadmillBox.class.getDeclaredField("warmupKph");
        Field cooldownMsField = RealTreadmillBox.class.getDeclaredField("cooldownMs");
        warmupMsField.setAccessible(true);
        warmupKphField.setAccessible(true);
        cooldownMsField.setAccessible(true);
        assertEquals(0L, warmupMsField.getLong(box));
        assertEquals(TreadmillBox.MAX_WARMUP_KPH, warmupKphField.getDouble(box), 1e-6);
        assertEquals(3_600_000L, cooldownMsField.getLong(box));

        // Invalid warmupKph falls back to DEFAULT_WARMUP_KPH
        box.configureWorkout(60_000L, Double.NaN, 30_000L);
        assertEquals(TreadmillBox.DEFAULT_WARMUP_KPH, warmupKphField.getDouble(box), 1e-6);

        // Resolve HR across AUTO, GRIPS, STRAP and 10 s staleness
        Method resolvePulse = RealTreadmillBox.class.getDeclaredMethod("resolvePulse", int.class);
        resolvePulse.setAccessible(true);
        box.reportExternalHeartRate(152, HrSourceMode.AUTO);
        assertEquals(152, resolvePulse.invoke(box, 118));

        box.setHeartRateMode(HrSourceMode.GRIPS);
        assertEquals(118, resolvePulse.invoke(box, 118));

        box.setHeartRateMode(HrSourceMode.STRAP);
        assertEquals(152, resolvePulse.invoke(box, 118));

        FakeAndroidScheduler.advanceBy(TreadmillBox.EXTERNAL_HR_STALE_MS);
        assertEquals(0, resolvePulse.invoke(box, 118));

        box.setHeartRateMode(HrSourceMode.AUTO);
        assertEquals(118, resolvePulse.invoke(box, 118));

        // Out-of-range BPM clears external HR
        box.reportExternalHeartRate(0, HrSourceMode.STRAP);
        assertEquals(0, resolvePulse.invoke(box, 118));

        // Marker sanitization (invalid chars replaced, tag capped at 24 chars, text at 200 chars)
        StringBuilder longText = new StringBuilder();
        for (int i = 0; i < 250; i++) longText.append('A');
        box.recordMarker("lab / test!@#12345678901234567890", longText.toString());
        List<FlightRecorder.Event> events = box.flightSnapshot();
        assertEquals(1, events.size());
        String line = events.get(0).toJsonLine();
        assertTrue(line.contains("lab___test___12345678901"));
        assertFalse(line.contains(longText.substring(0, 201)));

        // ADB dump broadcast triggers flightbox JSONL file creation
        app.dispatchBroadcast(new Intent(TreadmillBox.ACTION_DUMP_FLIGHTBOX));
        File dumpDir = new File(tempDir.getRoot(), "flightbox");
        File[] dumps = dumpDir.listFiles((dir, name) -> name.endsWith("-adb.jsonl"));
        assertNotNull(dumps);
        assertEquals(1, dumps.length);
    }

    @Test
    public void android33RegistersReceiversWithExplicitExportFlags() {
        Build.VERSION.SDK_INT = 33;
        TreadmillBox.Companion.get(app, Collections.singletonList("dev.stride.hud"));
        List<Application.RegisteredReceiver> receivers = app.getRegisteredReceivers();
        assertEquals(2, receivers.size());

        Application.RegisteredReceiver perm = null;
        Application.RegisteredReceiver dump = null;
        for (Application.RegisteredReceiver r : receivers) {
            if (r.filter.hasAction("dev.stride.next.USB_PERMISSION")) perm = r;
            if (r.filter.hasAction(TreadmillBox.ACTION_DUMP_FLIGHTBOX)) dump = r;
        }
        assertNotNull(perm);
        assertNotNull(dump);
        assertEquals(Context.RECEIVER_NOT_EXPORTED, perm.flags);
        assertEquals(Context.RECEIVER_EXPORTED, dump.flags);
    }

    @Test
    public void usbFitProTransportHandlesOpenErrorsExchangeAndClose() {
        UsbFitProTransport transport = new UsbFitProTransport(app);

        // 1. openDevice returns null
        UsbDevice validDev = fitProDevice(true);
        usbManager.nextConnection = null;
        assertEquals("openDevice() null — another app holds it", transport.open(validDev));
        assertFalse(transport.isOpen());

        // 2. claimInterface fails
        UsbDeviceConnection failClaim = new UsbDeviceConnection();
        failClaim.claimResult = false;
        usbManager.nextConnection = failClaim;
        assertEquals("claimInterface() failed", transport.open(validDev));
        assertTrue(failClaim.closed);
        assertFalse(transport.isOpen());

        // 3. missing OUT endpoint
        UsbDevice badDev = fitProDevice(false);
        UsbDeviceConnection connBad = new UsbDeviceConnection();
        usbManager.nextConnection = connBad;
        assertEquals("no interrupt IN+OUT pair found", transport.open(badDev));
        assertTrue(connBad.closed);

        // 4. valid open, exchange success, write failure, and clean close
        UsbDeviceConnection connOk = new UsbDeviceConnection();
        connOk.nextReadReply = new byte[] {0x01, 0x02, 0x03};
        usbManager.nextConnection = connOk;
        assertNull(transport.open(validDev));
        assertTrue(transport.isOpen());

        byte[] reply = transport.exchange(new byte[] {0x10, 0x20});
        assertNotNull(reply);
        assertEquals(3, reply.length);
        assertEquals((byte) 0x10, connOk.lastWritten[0]);

        connOk.writeResult = -1;
        assertNull(transport.exchange(new byte[] {0x10}));

        transport.close();
        assertFalse(transport.isOpen());
        assertTrue(connOk.released);
        assertTrue(connOk.closed);
    }
}
