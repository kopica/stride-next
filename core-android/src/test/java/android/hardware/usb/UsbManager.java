package android.hardware.usb;

import android.app.PendingIntent;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

public class UsbManager {
    public static final String EXTRA_PERMISSION_GRANTED = "permission";
    public static final String EXTRA_DEVICE = "device";

    public final HashMap<String, UsbDevice> devices = new HashMap<>();
    public final Set<UsbDevice> grantedDevices = new HashSet<>();
    public final List<UsbDevice> permissionRequests = new ArrayList<>();
    public final List<PendingIntent> permissionIntents = new ArrayList<>();
    public UsbDeviceConnection nextConnection = null;
    public RuntimeException throwOnRequestPermission = null;

    public HashMap<String, UsbDevice> getDeviceList() {
        return new HashMap<>(devices);
    }

    public boolean hasPermission(UsbDevice device) {
        return grantedDevices.contains(device);
    }

    public void requestPermission(UsbDevice device, PendingIntent pi) {
        if (throwOnRequestPermission != null) throw throwOnRequestPermission;
        permissionRequests.add(device);
        permissionIntents.add(pi);
    }

    public UsbDeviceConnection openDevice(UsbDevice device) {
        return nextConnection;
    }
}
