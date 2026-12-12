package android.hardware.usb;

import android.os.Parcel;
import android.os.Parcelable;
import java.util.Arrays;
import java.util.List;

public class UsbDevice implements Parcelable {
    private final int vendorId;
    private final int productId;
    private final List<UsbInterface> interfaces;

    public UsbDevice(int vendorId, int productId, UsbInterface... interfaces) {
        this.vendorId = vendorId;
        this.productId = productId;
        this.interfaces = Arrays.asList(interfaces);
    }

    public int getVendorId() {
        return vendorId;
    }

    public int getProductId() {
        return productId;
    }

    public int getInterfaceCount() {
        return interfaces.size();
    }

    public UsbInterface getInterface(int index) {
        return interfaces.get(index);
    }

    @Override
    public int describeContents() {
        return 0;
    }

    @Override
    public void writeToParcel(Parcel dest, int flags) {}
}
