package android.os;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;

/**
 * Deterministic virtual monotonic clock and main-looper scheduler for JVM unit tests
 * in `:core-android`. Replaces Android's stubbed SystemClock/Handler/Looper at test runtime
 * without touching any core.lock-sealed files.
 */
public final class FakeAndroidScheduler {

    private static final class Task {
        final long runAtMs;
        final long seq;
        final Runnable runnable;

        Task(long runAtMs, long seq, Runnable runnable) {
            this.runAtMs = runAtMs;
            this.seq = seq;
            this.runnable = runnable;
        }
    }

    private static final Object LOCK = new Object();
    private static long elapsedMs = 10_000L;
    private static long nextSeq = 0L;
    private static final List<Task> TASKS = new ArrayList<>();
    private static final List<String> LOGS = new ArrayList<>();

    private FakeAndroidScheduler() {}

    public static void reset() {
        synchronized (LOCK) {
            elapsedMs = 10_000L;
            nextSeq = 0L;
            TASKS.clear();
            LOGS.clear();
        }
        Build.VERSION.SDK_INT = 24;
    }

    public static long elapsedRealtime() {
        synchronized (LOCK) {
            return elapsedMs;
        }
    }

    public static void setElapsedRealtime(long ms) {
        synchronized (LOCK) {
            elapsedMs = ms;
        }
    }

    public static void post(Runnable r) {
        postDelayed(r, 0L);
    }

    public static void postDelayed(Runnable r, long delayMs) {
        if (r == null) return;
        synchronized (LOCK) {
            long at = elapsedMs + Math.max(0L, delayMs);
            TASKS.add(new Task(at, nextSeq++, r));
        }
    }

    public static void removeCallbacks(Runnable r) {
        if (r == null) return;
        synchronized (LOCK) {
            Iterator<Task> it = TASKS.iterator();
            while (it.hasNext()) {
                if (it.next().runnable == r) {
                    it.remove();
                }
            }
        }
    }

    public static int pendingCount() {
        synchronized (LOCK) {
            return TASKS.size();
        }
    }

    /** Executes all tasks due at or before the current virtual timestamp. */
    public static int drainDue() {
        return advanceBy(0L);
    }

    /**
     * Advances the virtual clock by {@code deltaMs}, executing every scheduled task in
     * chronological order at its exact scheduled timestamp.
     */
    public static int advanceBy(long deltaMs) {
        long target;
        synchronized (LOCK) {
            target = elapsedMs + Math.max(0L, deltaMs);
        }
        int executed = 0;
        final int maxSteps = 20_000;
        while (executed < maxSteps) {
            Task next = null;
            synchronized (LOCK) {
                int bestIdx = -1;
                for (int i = 0; i < TASKS.size(); i++) {
                    Task cand = TASKS.get(i);
                    if (cand.runAtMs <= target) {
                        if (next == null
                                || cand.runAtMs < next.runAtMs
                                || (cand.runAtMs == next.runAtMs && cand.seq < next.seq)) {
                            next = cand;
                            bestIdx = i;
                        }
                    }
                }
                if (next != null) {
                    TASKS.remove(bestIdx);
                    if (next.runAtMs > elapsedMs) {
                        elapsedMs = next.runAtMs;
                    }
                } else {
                    if (target > elapsedMs) {
                        elapsedMs = target;
                    }
                    break;
                }
            }
            next.runnable.run();
            executed++;
        }
        return executed;
    }

    public static void recordLog(String level, String tag, String msg) {
        synchronized (LOCK) {
            LOGS.add(level + "/" + tag + ": " + msg);
        }
    }

    public static List<String> logs() {
        synchronized (LOCK) {
            return new ArrayList<>(LOGS);
        }
    }
}
