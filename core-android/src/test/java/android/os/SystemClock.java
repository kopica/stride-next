package android.os;

public final class SystemClock {
    private SystemClock() {}

    public static long elapsedRealtime() {
        return FakeAndroidScheduler.elapsedRealtime();
    }
}
