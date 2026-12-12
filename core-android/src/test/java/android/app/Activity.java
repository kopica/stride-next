package android.app;

import android.content.Context;
import android.content.ContextWrapper;

public class Activity extends ContextWrapper {
    public boolean finishing = false;
    public boolean destroyed = false;
    public boolean changingConfigurations = false;
    public int finishCallCount = 0;

    public Activity(Context appContext) {
        super(appContext);
    }

    public boolean isFinishing() {
        return finishing;
    }

    public boolean isDestroyed() {
        return destroyed;
    }

    public boolean isChangingConfigurations() {
        return changingConfigurations;
    }

    public void finish() {
        finishCallCount++;
        finishing = true;
    }
}
