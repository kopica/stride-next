package android.content;

import java.io.File;

public class ContextWrapper extends Context {
    private Context mBase;

    public ContextWrapper(Context base) {
        this.mBase = base;
    }

    public Context getBaseContext() {
        return mBase;
    }

    protected void attachBaseContext(Context base) {
        this.mBase = base;
    }

    @Override
    public Context getApplicationContext() {
        return mBase != null ? mBase.getApplicationContext() : this;
    }

    @Override
    public String getPackageName() {
        return mBase != null ? mBase.getPackageName() : "dev.stride.next.test";
    }

    @Override
    public File getFilesDir() {
        return mBase != null ? mBase.getFilesDir() : new File(System.getProperty("java.io.tmpdir"), "stride-test");
    }

    @Override
    public Object getSystemService(String name) {
        return mBase != null ? mBase.getSystemService(name) : null;
    }

    @Override
    public Intent registerReceiver(BroadcastReceiver receiver, IntentFilter filter) {
        return mBase != null ? mBase.registerReceiver(receiver, filter) : null;
    }

    @Override
    public Intent registerReceiver(BroadcastReceiver receiver, IntentFilter filter, int flags) {
        return mBase != null ? mBase.registerReceiver(receiver, filter, flags) : null;
    }
}
