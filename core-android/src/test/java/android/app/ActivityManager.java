package android.app;

import java.util.ArrayList;
import java.util.List;

public class ActivityManager {
    public final List<String> killedPackages = new ArrayList<>();
    public RuntimeException throwOnKill = null;

    public void killBackgroundProcesses(String packageName) {
        if (throwOnKill != null) throw throwOnKill;
        killedPackages.add(packageName);
    }
}
