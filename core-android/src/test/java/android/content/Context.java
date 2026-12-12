package android.content;

import java.io.File;

public abstract class Context {
    public static final String USB_SERVICE = "usb";
    public static final String ACTIVITY_SERVICE = "activity";
    public static final int RECEIVER_EXPORTED = 2;
    public static final int RECEIVER_NOT_EXPORTED = 4;

    public abstract Context getApplicationContext();
    public abstract String getPackageName();
    public abstract File getFilesDir();
    public abstract Object getSystemService(String name);
    public abstract Intent registerReceiver(BroadcastReceiver receiver, IntentFilter filter);
    public abstract Intent registerReceiver(BroadcastReceiver receiver, IntentFilter filter, int flags);
}
