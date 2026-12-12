package android.os;

public class Handler {
    public Handler() {}

    public Handler(Looper looper) {}

    public boolean post(Runnable r) {
        FakeAndroidScheduler.post(r);
        return true;
    }

    public boolean postDelayed(Runnable r, long delayMillis) {
        FakeAndroidScheduler.postDelayed(r, delayMillis);
        return true;
    }

    public void removeCallbacks(Runnable r) {
        FakeAndroidScheduler.removeCallbacks(r);
    }
}
