# RTL-SDR USB Control Transfer Verification Guide

## Issue: USB Control Request Codes

The integration uses standard RTL-SDR control transfer request codes, but these MUST be verified against your actual device firmware.

### Current Implementation

**File**: `android/app/src/main/java/com/dolcine/RTLSDRModule.java`

Current request codes:

```java
private static final int RTL_SET_FREQ = 0x04;    // Frequency setting
private static final int RTL_SET_SAMPLE_RATE = 0x03;  // Sample rate setting
private static final int RTL_SET_GAIN = 0x05;    // Gain setting
```

### Standard RTL-SDR Control Requests

According to RTL-SDR documentation, the control transfer format is:

```
REQUEST_TYPE_OUT (0x40) = Host to Device, Vendor, Device
REQUEST_TYPE_IN  (0xC0) = Device to Host, Vendor, Device

Register-based requests:
- RTL_DEMOD_READ_REG  (0x00) - Read register
- RTL_DEMOD_WRITE_REG (0x10) - Write register
- RTL_USB_SIDEBAND    (0x13) - USB sideband setting
- RTL_SET_FREQ        (0x04) - Set frequency
```

### Verification Steps

#### Step 1: Check Actual Device Response

Add this debug code to verify device is responding:

```java
private void verifyUSBControlTransfers() {
    // Test frequency set command
    byte[] testBuffer = new byte[4];
    int response = usbConnection.controlTransfer(
        USB_REQUEST_TYPE_OUT,  // 0x40
        0x04,                   // Frequency request
        0,0, testBuffer, testBuffer.length, 5000
    );

    if (response < 0) {
        logger.log("❌ FAILURE: Frequency request rejected (code: " + response + ")");
        // Try alternative request codes
    } else {
        logger.log("✅ SUCCESS: Frequency request accepted (bytes: " + response + ")");
    }
}
```

#### Step 2: Check Device Logs

When connecting device, watch for:

```
[CRITICAL #3] USB Control Transfer SUCCESS - Frequency command sent
```

If you see errors, try these alternative request codes:

```java
// Alternative frequency codes sometimes used:
0x01  // Alternative frequency set
0x02  // Alternative frequency set
0x04  // Standard (currently used)
0x08  // Some firmware variants
```

#### Step 3: Verify Against librtlsdr

The reference implementation in `librtlsdr` uses these defines:

```c
#define RTLSDR_EP_OUT    (2 | LIBUSB_ENDPOINT_OUT)
#define RTLSDR_EP_IN     (1 | LIBUSB_ENDPOINT_IN)

// Control transfer IDs
#define RTLSDR_CTRL_IN   0xC0
#define RTLSDR_CTRL_OUT  0x40
#define RTLSDR_CTRL_FW   0x00   // Firmware control
#define RTLSDR_CTRL_U    0x10   // USB control
```

### If Control Transfers Fail

**Symptom**: Frequency/sample rate changes don't take effect

**Root Causes**:

1. Wrong request codes for your firmware version
2. Missing device reset before setting parameters
3. Tuner not initialized
4. Incorrect USB timeout

**Solution**:

1. Check device logs for error codes
2. Try with librtlsdr on Linux to confirm device works
3. Document actual working request codes
4. Update RTLSDRModule.java with correct values

### Device Reset Sequence (if needed)

Add before setting frequency:

```java
private void resetDevice() {
    try {
        // Send device reset command
        byte[] resetBuffer = new byte[1];
        resetBuffer[0] = 0x01;

        int result = usbConnection.controlTransfer(
            USB_REQUEST_TYPE_OUT,
            0x01,  // Reset request
            0,0, resetBuffer, 1, 5000
        );

        logger.log("Device reset: " + (result > 0 ? "OK" : "FAILED"));
    } catch (Exception e) {
        logger.log("ERROR: Reset failed: " + e.getMessage());
    }
}
```

### Testing Checklist

- [ ] Device scans successfully
- [ ] Device opens without permission errors
- [ ] Interface claimed successfully
- [ ] Frequency control transfer returns success (>= 0)
- [ ] Sample rate control transfer returns success
- [ ] Gain control transfer returns success
- [ ] Bulk data received on IN endpoint
- [ ] Can receive signals from known FM station

### References

- **RTL-SDR Github**: https://github.com/rtlsdrblog/rtl-sdr-blog
- **librtlsdr Source**: https://github.com/osmocom/rtl-sdr/blob/master/src/rtl-sdr.c
- **USB Control Transfer Format**: Android UsbDevice documentation

### Key Contact Info

If device doesn't respond:

1. Verify with: `rtl_test -d 0` (on Linux)
2. Check firmware version via: `rtl_eeprom`
3. Confirm tuner type: `rtl_info`

---

**Last Updated**: March 13, 2026  
**Status**: Verification needed on actual hardware
