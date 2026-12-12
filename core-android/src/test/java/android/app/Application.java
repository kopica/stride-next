package android.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.ContextWrapper;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Bundle;
import java.io.File;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public class Application extends ContextWrapper {

    public interface ActivityLifecycleCallbacks {
        void onActivityCreated(Activity activity, Bundle savedInstanceState);
        void onActivityStarted(Activity activity);
        void onActivityResumed(Activity activity);
        void onActivityPaused(Activity activity);
        void onActivityStopped(Activity activity);
        void onActivitySaveInstanceState(Activity activity, Bundle outState);
        void onActivityDestroyed(Activity activity);
    }

    public static final class RegisteredReceiver {
        public final BroadcastReceiver receiver;
        public final IntentFilter filter;
        public final int flags;

        RegisteredReceiver(BroadcastReceiver receiver, IntentFilter filter, int flags) {
            this.receiver = receiver;
            this.filter = filter;
            this.flags = flags;
        }
    }

    private final List<ActivityLifecycleCallbacks> lifecycleCallbacks = new ArrayList<>();
    private final List<RegisteredReceiver> registeredReceivers = new ArrayList<>();
    private final Map<String, Object> systemServices = new HashMap<>();
    private String pkgName = "dev.stride.next.test";
    private File filesDir;

    public Application() {
        super(null);
    }

    public void configureTestApp(String packageName, File filesDir) {
        this.pkgName = packageName;
        this.filesDir = filesDir;
    }

    public void setSystemService(String name, Object service) {
        systemServices.put(name, service);
    }

    @Override
    public Context getApplicationContext() {
        return this;
    }

    @Override
    public String getPackageName() {
        return pkgName;
    }

    @Override
    public File getFilesDir() {
        return filesDir != null ? filesDir : super.getFilesDir();
    }

    @Override
    public Object getSystemService(String name) {
        return systemServices.get(name);
    }

    @Override
    public Intent registerReceiver(BroadcastReceiver receiver, IntentFilter filter) {
        registeredReceivers.add(new RegisteredReceiver(receiver, filter, 0));
        return null;
    }

    @Override
    public Intent registerReceiver(BroadcastReceiver receiver, IntentFilter filter, int flags) {
        registeredReceivers.add(new RegisteredReceiver(receiver, filter, flags));
        return null;
    }

    public void registerActivityLifecycleCallbacks(ActivityLifecycleCallbacks callback) {
        lifecycleCallbacks.add(callback);
    }

    public List<ActivityLifecycleCallbacks> getLifecycleCallbacks() {
        return new ArrayList<>(lifecycleCallbacks);
    }

    public List<RegisteredReceiver> getRegisteredReceivers() {
        return new ArrayList<>(registeredReceivers);
    }

    public void dispatchBroadcast(Intent intent) {
        for (RegisteredReceiver r : new ArrayList<>(registeredReceivers)) {
            if (r.filter.hasAction(intent.getAction())) {
                r.receiver.onReceive(this, intent);
            }
        }
    }

    public void dispatchActivityStarted(Activity activity) {
        for (ActivityLifecycleCallbacks cb : new ArrayList<>(lifecycleCallbacks)) {
            cb.onActivityStarted(activity);
        }
    }

    public void dispatchActivityResumed(Activity activity) {
        for (ActivityLifecycleCallbacks cb : new ArrayList<>(lifecycleCallbacks)) {
            cb.onActivityResumed(activity);
        }
    }

    public void dispatchActivityStopped(Activity activity) {
        for (ActivityLifecycleCallbacks cb : new ArrayList<>(lifecycleCallbacks)) {
            cb.onActivityStopped(activity);
        }
    }

    public void dispatchActivityDestroyed(Activity activity) {
        for (ActivityLifecycleCallbacks cb : new ArrayList<>(lifecycleCallbacks)) {
            cb.onActivityDestroyed(activity);
        }
    }
}
