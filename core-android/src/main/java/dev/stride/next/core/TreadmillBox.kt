package dev.stride.next.core

import android.app.Activity
import android.app.ActivityManager
import android.app.Application
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.content.IntentFilter
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import dev.stride.next.engine.EngineState
import dev.stride.next.engine.FlightRecorder
import dev.stride.next.engine.TreadmillController
import dev.stride.next.engine.TreadmillEngine
import java.util.Collections
import java.util.WeakHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicBoolean

/** Physical USB connection state managed automatically by [TreadmillBox]. */
enum class UsbLinkState {
    WAITING_FOR_BOARD,
    NEED_PERMISSION,
    CONNECTED,
    OPEN_FAILED,
    RELEASED,
}

/** Heart-rate sensor selection policy applied safely inside [TreadmillBox]. */
enum class HrSourceMode {
    AUTO,
    STRAP,
    GRIPS;

    companion object {
        fun fromKey(raw: String?): HrSourceMode = when (raw?.trim()?.lowercase()) {
            "grips" -> GRIPS
            "strap" -> STRAP
            else -> AUTO
        }
    }
}

/**
 * Frozen Console & Motor Control Box contract (`:core-android` + `:engine`).
 *
 * UI applications (`:app`) interact exclusively with this boundary:
 * - Automatic USB discovery, permission prompt, sibling background release, and idle cleanup.
 * - No raw USB disconnect (`stop()`) or polling lifecycle methods are exposed to the UI:
 *   stopping the belt is unambiguously [pauseBelt] or [endWorkout].
 * - Zero UI lambdas execute on the 5 Hz motor poll thread: workout defaults and external BLE
 *   heart-rate readings are pushed as pure bounded primitive values.
 */
interface TreadmillBox {

    fun interface Listener {
        fun onUpdate(state: EngineState, usbState: UsbLinkState)
    }

    val coreHash: String
    val engineHash: String

    fun currentState(): EngineState
    fun usbState(): UsbLinkState
    fun usbError(): String?

    fun addListener(listener: Listener)
    fun removeListener(listener: Listener)

    // --- Safe Workout & Deck Commands ---
    fun startWorkout()
    fun skipWarmup()
    fun skipCooldown()
    /** Immediately decelerate and pause the belt (safe red STOP button action). */
    fun pauseBelt()
    fun resumeBelt()
    /** End the active workout using the configured cool-down duration. */
    fun endWorkout()
    /** End the active workout with an explicit cool-down duration in milliseconds. */
    fun endWorkout(cooldownMs: Long)
    fun home()

    fun stepSpeed(deltaKph: Double)
    fun setSpeed(kph: Double)
    fun setResumeSpeed(kph: Double)
    fun stepIncline(deltaPct: Double)

    fun cycleFan()
    fun setFan(level: Int)
    fun ackSafetyKey()

    fun wakeState(): String
    fun wakeBoard()

    // --- Pure Value Configuration & External Sensors ---
    fun configureWorkout(
        warmupMs: Long = DEFAULT_WARMUP_MS,
        warmupKph: Double = DEFAULT_WARMUP_KPH,
        cooldownMs: Long = DEFAULT_COOLDOWN_MS,
    )

    fun setHeartRateMode(mode: HrSourceMode)
    fun reportExternalHeartRate(bpm: Int)
    fun reportExternalHeartRate(bpm: Int, mode: HrSourceMode) {
        setHeartRateMode(mode)
        reportExternalHeartRate(bpm)
    }

    // --- Black-Box & Physical Lab Observer Hooks ---
    fun dumpFlightBox(reason: String = "manual"): String?
    fun recordMarker(tag: String, text: String)
    fun flightSnapshot(): List<FlightRecorder.Event>

    companion object {
        const val DEFAULT_WARMUP_MS = 120_000L
        const val DEFAULT_COOLDOWN_MS = 120_000L
        const val DEFAULT_WARMUP_KPH = 3.0
        const val MIN_WARMUP_KPH = 1.6
        const val MAX_WARMUP_KPH = 6.0
        const val EXTERNAL_HR_STALE_MS = 10_000L
        const val ACTION_DUMP_FLIGHTBOX = "dev.stride.next.DUMP_FLIGHTBOX"

        /**
         * Return the process-wide hardware [TreadmillBox] singleton bound to the console's
         * USB FitPro controller and automatic Android lifecycle management.
         */
        fun get(
            context: Context,
            siblingPackagesToStop: List<String> = listOf("dev.stride.hud"),
        ): TreadmillBox = RealTreadmillBox.getInstance(context, siblingPackagesToStop)
    }
}

internal class RealTreadmillBox private constructor(
    private val appContext: Context,
    initialSiblings: List<String>,
) : TreadmillBox {

    companion object {
        private const val ACQUIRE_DELAY_MS = 650L
        private val crashHookInstalled = AtomicBoolean(false)
        @Volatile private var instance: RealTreadmillBox? = null

        fun getInstance(context: Context, siblingPackages: List<String>): RealTreadmillBox {
            val existing = instance
            if (existing != null) {
                existing.onContextSeen(context, siblingPackages)
                return existing
            }
            return synchronized(this) {
                val again = instance
                if (again != null) {
                    again.onContextSeen(context, siblingPackages)
                    again
                } else {
                    RealTreadmillBox(context.applicationContext, siblingPackages).also { box ->
                        box.initialize()
                        box.onContextSeen(context, siblingPackages)
                        instance = box
                    }
                }
            }
        }

        private tailrec fun unwrapActivity(ctx: Context?): Activity? = when (ctx) {
            null -> null
            is Activity -> ctx
            is ContextWrapper -> unwrapActivity(ctx.baseContext)
            else -> null
        }
    }

    override val coreHash: String = BuildConfig.CORE_HASH
    override val engineHash: String = BuildConfig.ENGINE_HASH

    private val actionUsbPermission = "${appContext.packageName}.USB_PERMISSION"
    private val mainHandler = Handler(Looper.getMainLooper())
    private val lifecycleLock = Any()

    @Volatile private var siblingPackages: List<String> = initialSiblings
    private val startedActivities = Collections.newSetFromMap(WeakHashMap<Activity, Boolean>())
    private var acquireScheduled = false
    private var hardwareActive = false

    @Volatile private var currentUsbState: UsbLinkState = UsbLinkState.WAITING_FOR_BOARD
    @Volatile private var lastUsbError: String? = null

    // Bounded primitive config values read lock-free by the engine thread
    @Volatile private var warmupMs: Long = TreadmillBox.DEFAULT_WARMUP_MS
    @Volatile private var warmupKph: Double = TreadmillBox.DEFAULT_WARMUP_KPH
    @Volatile private var cooldownMs: Long = TreadmillBox.DEFAULT_COOLDOWN_MS
    @Volatile private var hrMode: HrSourceMode = HrSourceMode.AUTO
    @Volatile private var externalBpm: Int = 0
    @Volatile private var externalBpmAtMs: Long = 0L

    private val listeners = CopyOnWriteArrayList<TreadmillBox.Listener>()

    private val usbTransport = UsbFitProTransport(appContext)
    private val flightPersistence = AndroidFlightPersistence(appContext.filesDir, CORE_TAG)
    private val recorder = FlightRecorder(
        capacity = 3000,
        dumpSink = { reason, jsonl -> flightPersistence.dumpJsonl(reason, jsonl) },
        incidentSink = { monoMs, wallMs, line -> flightPersistence.recordIncident(monoMs, wallMs, line) },
    )

    private val uiDispatcher = MainThreadConflatedDispatcher<Pair<EngineState, UsbLinkState>> { (state, usb) ->
        for (l in listeners) {
            try {
                l.onUpdate(state, usb)
            } catch (t: Throwable) {
                Log.e(CORE_TAG, "listener threw: ${t.javaClass.simpleName}: ${t.message}")
            }
        }
    }

    @Volatile private var engine: TreadmillController = buildFreshEngine()

    private fun buildFreshEngine(): TreadmillController = TreadmillEngine(
        rawTransport = usbTransport,
        clock = AndroidEngineClock(),
        logger = AndroidEngineLogger(CORE_TAG),
        flightRecorder = recorder,
        warmupMsProvider = { warmupMs },
        warmupKphProvider = { warmupKph },
        pulseProvider = { boardPulse -> resolvePulse(boardPulse) },
        onState = { state -> uiDispatcher.dispatch(state to currentUsbState) },
    )

    private fun freshExternalBpm(): Int {
        val bpm = externalBpm
        val age = SystemClock.elapsedRealtime() - externalBpmAtMs
        return if (bpm in 1..250 && age in 0 until TreadmillBox.EXTERNAL_HR_STALE_MS) bpm else 0
    }

    private fun resolvePulse(fromBoard: Int): Int = when (hrMode) {
        HrSourceMode.GRIPS -> fromBoard
        HrSourceMode.STRAP -> freshExternalBpm()
        HrSourceMode.AUTO -> freshExternalBpm().takeIf { it > 0 } ?: fromBoard
    }

    private fun updateUsbState(state: UsbLinkState, err: String? = null) {
        currentUsbState = state
        lastUsbError = err
        uiDispatcher.dispatch(engine.currentState() to state)
    }

    private val acquireRunnable = Runnable {
        val shouldStart = synchronized(lifecycleLock) {
            acquireScheduled = false
            val anyVisible = startedActivities.any { !it.isFinishing && !it.isDestroyed }
            if (!anyVisible || hardwareActive) false else {
                hardwareActive = true
                true
            }
        }
        if (!shouldStart) return@Runnable
        stopSiblingBackgroundApps()
        updateUsbState(UsbLinkState.WAITING_FOR_BOARD)
        usbTransport.startDiscovery(
            onReady = { device -> openAndStartEngine(device) },
            onNeedPermission = { device ->
                updateUsbState(UsbLinkState.NEED_PERMISSION)
                val flags = if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_IMMUTABLE else 0
                val pi = PendingIntent.getBroadcast(
                    appContext, 0, Intent(actionUsbPermission).setPackage(appContext.packageName), flags
                )
                mainHandler.post {
                    try {
                        (appContext.getSystemService(Context.USB_SERVICE) as UsbManager).requestPermission(device, pi)
                    } catch (e: Exception) {
                        Log.e(CORE_TAG, "USB permission request failed: ${e.message}")
                        updateUsbState(UsbLinkState.OPEN_FAILED, e.message)
                    }
                }
            },
        )
    }

    private val permissionReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action != actionUsbPermission) return
            val granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)
            @Suppress("DEPRECATION")
            val device: UsbDevice? = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE)
            if (granted && device != null) {
                val shouldOpen = synchronized(lifecycleLock) {
                    val anyVisible = startedActivities.any { !it.isFinishing && !it.isDestroyed }
                    if (anyVisible) {
                        hardwareActive = true
                        true
                    } else {
                        false
                    }
                }
                if (shouldOpen) {
                    stopSiblingBackgroundApps()
                    openAndStartEngine(device)
                } else {
                    Log.i(CORE_TAG, "ignoring USB permission grant — no visible Activity")
                }
            } else {
                Log.w(CORE_TAG, "USB permission denied")
                synchronized(lifecycleLock) { hardwareActive = false }
                updateUsbState(UsbLinkState.NEED_PERMISSION, "USB permission denied")
            }
        }
    }

    private val dumpReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action != TreadmillBox.ACTION_DUMP_FLIGHTBOX) return
            val path = engine.dumpFlightBox("adb")
            if (path == null) Log.e(CORE_TAG, "FLIGHTBOX DUMP FAILED")
        }
    }

    private fun initialize() {
        installCrashRecorderHook()
        val usbFilter = IntentFilter(actionUsbPermission)
        val dumpFilter = IntentFilter(TreadmillBox.ACTION_DUMP_FLIGHTBOX)
        if (Build.VERSION.SDK_INT >= 33) {
            appContext.registerReceiver(permissionReceiver, usbFilter, Context.RECEIVER_NOT_EXPORTED)
            appContext.registerReceiver(dumpReceiver, dumpFilter, Context.RECEIVER_EXPORTED)
        } else {
            @Suppress("UnspecifiedRegisterReceiverFlag")
            appContext.registerReceiver(permissionReceiver, usbFilter)
            @Suppress("UnspecifiedRegisterReceiverFlag")
            appContext.registerReceiver(dumpReceiver, dumpFilter)
        }

        (appContext as? Application)?.registerActivityLifecycleCallbacks(object : Application.ActivityLifecycleCallbacks {
            override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
            override fun onActivityStarted(activity: Activity) {
                onActivityVisible(activity)
            }
            override fun onActivityResumed(activity: Activity) {
                onActivityVisible(activity)
            }
            override fun onActivityPaused(activity: Activity) {}
            override fun onActivityStopped(activity: Activity) {
                val shouldReleaseIdle = synchronized(lifecycleLock) {
                    startedActivities.remove(activity)
                    startedActivities.none { !it.isFinishing && !it.isDestroyed } && !activity.isChangingConfigurations
                }
                if (shouldReleaseIdle && !engine.currentState().hasActiveSession) {
                    Log.i(CORE_TAG, "app stopped while idle — releasing USB & closing idle UI")
                    releaseHardware(resetIdleEngine = true)
                    if (!activity.isFinishing) activity.finish()
                }
            }
            override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
            override fun onActivityDestroyed(activity: Activity) {
                synchronized(lifecycleLock) { startedActivities.remove(activity) }
            }
        })
    }

    private fun onContextSeen(context: Context, siblings: List<String>) {
        if (siblings.isNotEmpty()) siblingPackages = siblings
        val act = unwrapActivity(context)
        if (act != null && !act.isFinishing && !act.isDestroyed) {
            onActivityVisible(act)
        }
    }

    private fun onActivityVisible(activity: Activity) {
        val schedule = synchronized(lifecycleLock) {
            startedActivities.add(activity)
            if (!hardwareActive && !acquireScheduled) {
                acquireScheduled = true
                true
            } else false
        }
        if (schedule) {
            // Wait briefly until foreground transition settles so any previous app
            // (e.g. dev.stride.hud) enters background/cached state before USB acquire.
            mainHandler.postDelayed(acquireRunnable, ACQUIRE_DELAY_MS)
        }
    }

    private fun openAndStartEngine(device: UsbDevice) {
        val stillActive = synchronized(lifecycleLock) {
            hardwareActive && startedActivities.any { !it.isFinishing && !it.isDestroyed }
        }
        if (!stillActive) {
            Log.i(CORE_TAG, "ignoring USB open — app no longer active")
            return
        }
        val err = usbTransport.open(device)
        if (err != null) {
            Log.e(CORE_TAG, "USB open failed: $err")
            synchronized(lifecycleLock) { hardwareActive = false }
            updateUsbState(UsbLinkState.OPEN_FAILED, err)
            return
        }
        val startPolling = synchronized(lifecycleLock) {
            hardwareActive && startedActivities.any { !it.isFinishing && !it.isDestroyed }
        }
        if (!startPolling) {
            Log.i(CORE_TAG, "closing USB immediately — app stopped during open")
            usbTransport.close()
            return
        }
        updateUsbState(UsbLinkState.CONNECTED)
        engine.startPolling()
    }

    private fun releaseHardware(resetIdleEngine: Boolean) {
        mainHandler.removeCallbacks(acquireRunnable)
        synchronized(lifecycleLock) {
            acquireScheduled = false
            hardwareActive = false
        }
        engine.stop()
        if (resetIdleEngine) {
            engine = buildFreshEngine()
        }
        updateUsbState(UsbLinkState.RELEASED)
    }

    private fun stopSiblingBackgroundApps() {
        val pkgs = siblingPackages
        if (pkgs.isEmpty()) return
        val am = appContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return
        for (pkg in pkgs) {
            if (pkg.isBlank() || pkg == appContext.packageName) continue
            try {
                am.killBackgroundProcesses(pkg)
                Log.i(CORE_TAG, "requested background stop for $pkg before USB acquire")
            } catch (e: Exception) {
                Log.w(CORE_TAG, "could not stop background $pkg: ${e.message}")
            }
        }
    }

    private fun installCrashRecorderHook() {
        if (!crashHookInstalled.compareAndSet(false, true)) return
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { t, e ->
            try {
                recorder.recordIncident(
                    monoMs = SystemClock.elapsedRealtime(),
                    wallMs = System.currentTimeMillis(),
                    line = "UNCAUGHT EXCEPTION on ${t.name}: ${e.javaClass.simpleName}: ${e.message}",
                    autoDumpReason = "crash",
                )
            } catch (_: Throwable) {}
            previous?.uncaughtException(t, e)
        }
    }

    // --- Public TreadmillBox Contract ---

    override fun currentState(): EngineState = engine.currentState()
    override fun usbState(): UsbLinkState = currentUsbState
    override fun usbError(): String? = lastUsbError

    override fun addListener(listener: TreadmillBox.Listener) {
        listeners.addIfAbsent(listener)
        val snap = engine.currentState()
        val usb = currentUsbState
        mainHandler.post {
            if (listeners.contains(listener)) {
                try {
                    listener.onUpdate(snap, usb)
                } catch (t: Throwable) {
                    Log.e(CORE_TAG, "initial listener threw: ${t.javaClass.simpleName}: ${t.message}")
                }
            }
        }
    }

    override fun removeListener(listener: TreadmillBox.Listener) {
        listeners.remove(listener)
    }

    override fun startWorkout() = engine.startWorkout()
    override fun skipWarmup() = engine.skipWarmup()
    override fun skipCooldown() = engine.skipCooldown()
    override fun pauseBelt() = engine.pause()
    override fun resumeBelt() = engine.resume()
    override fun endWorkout() = engine.endWorkout(cooldownMs)
    override fun endWorkout(cooldownMs: Long) = engine.endWorkout(cooldownMs.coerceIn(0L, 3_600_000L))
    override fun home() = engine.home()

    override fun stepSpeed(deltaKph: Double) = engine.stepSpeed(deltaKph)
    override fun setSpeed(kph: Double) = engine.setSpeed(kph)
    override fun setResumeSpeed(kph: Double) = engine.setResumeSpeed(kph)
    override fun stepIncline(deltaPct: Double) = engine.stepIncline(deltaPct)

    override fun cycleFan() = engine.cycleFan()
    override fun setFan(level: Int) = engine.setFan(level)
    override fun ackSafetyKey() = engine.ackSafetyKey()

    override fun wakeState(): String = engine.wakeState()
    override fun wakeBoard() = engine.wakeBoard()

    override fun configureWorkout(warmupMs: Long, warmupKph: Double, cooldownMs: Long) {
        this.warmupMs = warmupMs.coerceIn(0L, 3_600_000L)
        this.warmupKph = if (warmupKph.isFinite() && warmupKph > 0.0) {
            warmupKph.coerceIn(TreadmillBox.MIN_WARMUP_KPH, TreadmillBox.MAX_WARMUP_KPH)
        } else {
            TreadmillBox.DEFAULT_WARMUP_KPH
        }
        this.cooldownMs = cooldownMs.coerceIn(0L, 3_600_000L)
    }

    override fun setHeartRateMode(mode: HrSourceMode) {
        this.hrMode = mode
    }

    override fun reportExternalHeartRate(bpm: Int) {
        if (bpm in 1..250) {
            externalBpm = bpm
            externalBpmAtMs = SystemClock.elapsedRealtime()
        } else {
            externalBpm = 0
            externalBpmAtMs = 0L
        }
    }

    override fun dumpFlightBox(reason: String): String? = engine.dumpFlightBox(reason)

    override fun recordMarker(tag: String, text: String) {
        val safeTag = tag.replace(Regex("[^A-Za-z0-9_-]"), "_").take(24).ifEmpty { "ui" }
        recorder.recordCommand(SystemClock.elapsedRealtime(), System.currentTimeMillis(), safeTag, text.take(200))
    }

    override fun flightSnapshot(): List<FlightRecorder.Event> = recorder.snapshot()
}
