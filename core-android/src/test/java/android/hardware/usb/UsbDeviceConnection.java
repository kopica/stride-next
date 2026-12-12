package android.hardware.usb;

public class UsbDeviceConnection {
    public boolean claimResult = true;
    public boolean claimed = false;
    public boolean released = false;
    public boolean closed = false;
    public int writeResult = 1;
    public byte[] nextReadReply = null;
    public byte[] lastWritten = null;

    public boolean claimInterface(UsbInterface intf, boolean force) {
        if (!claimResult) return false;
        claimed = true;
        return true;
    }

    public boolean releaseInterface(UsbInterface intf) {
        released = true;
        return true;
    }

    public void close() {
        closed = true;
    }

    public int bulkTransfer(UsbEndpoint endpoint, byte[] buffer, int length, int timeout) {
        if (endpoint.getDirection() == UsbConstants.USB_DIR_OUT) {
            if (writeResult < 0) return writeResult;
            lastWritten = new byte[length];
            System.arraycopy(buffer, 0, lastWritten, 0, length);
            return length;
        }
        if (nextReadReply == null) return -1;
        int n = Math.min(length, nextReadReply.length);
        System.arraycopy(nextReadReply, 0, buffer, 0, n);
        return n;
    }
}
