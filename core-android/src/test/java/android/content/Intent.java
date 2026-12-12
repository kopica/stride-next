package android.content;

import android.os.Parcelable;
import java.util.HashMap;
import java.util.Map;

public class Intent {
    private String action;
    private String pkg;
    private final Map<String, Boolean> boolExtras = new HashMap<>();
    private final Map<String, Parcelable> parcelableExtras = new HashMap<>();

    public Intent() {}

    public Intent(String action) {
        this.action = action;
    }

    public String getAction() {
        return action;
    }

    public Intent setPackage(String packageName) {
        this.pkg = packageName;
        return this;
    }

    public String getPackage() {
        return pkg;
    }

    public Intent putExtra(String name, boolean value) {
        boolExtras.put(name, value);
        return this;
    }

    public Intent putExtra(String name, Parcelable value) {
        parcelableExtras.put(name, value);
        return this;
    }

    public boolean getBooleanExtra(String name, boolean defaultValue) {
        Boolean v = boolExtras.get(name);
        return v != null ? v : defaultValue;
    }

    @SuppressWarnings("unchecked")
    public <T extends Parcelable> T getParcelableExtra(String name) {
        return (T) parcelableExtras.get(name);
    }
}
