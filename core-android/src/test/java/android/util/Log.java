package android.util;

import android.os.FakeAndroidScheduler;

public final class Log {
    private Log() {}

    public static int d(String tag, String msg) {
        FakeAndroidScheduler.recordLog("D", tag, msg);
        return 0;
    }

    public static int i(String tag, String msg) {
        FakeAndroidScheduler.recordLog("I", tag, msg);
        return 0;
    }

    public static int w(String tag, String msg) {
        FakeAndroidScheduler.recordLog("W", tag, msg);
        return 0;
    }

    public static int e(String tag, String msg) {
        FakeAndroidScheduler.recordLog("E", tag, msg);
        return 0;
    }
}
