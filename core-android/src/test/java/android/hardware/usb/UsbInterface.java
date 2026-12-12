package android.hardware.usb;

import java.util.Arrays;
import java.util.List;

public class UsbInterface {
    private final List<UsbEndpoint> endpoints;

    public UsbInterface(UsbEndpoint... endpoints) {
        this.endpoints = Arrays.asList(endpoints);
    }

    public int getEndpointCount() {
        return endpoints.size();
    }

    public UsbEndpoint getEndpoint(int index) {
        return endpoints.get(index);
    }
}
