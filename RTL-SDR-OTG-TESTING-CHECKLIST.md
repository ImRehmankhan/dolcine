# RTL-SDR OTG Connection Testing Checklist

## ✅ Pre-Testing Setup (Complete Before Hardware Connection)

### Step 1: Verify Code Changes

- [ ] Check device_filter.xml has been updated:
  - Vendor ID should be `3034` (0x0BDA in hex = 3034 decimal)
  - Product ID variants: 10290, 10296, 10297, 11394, 10298
- [ ] Run: `git diff android/app/src/main/res/xml/device_filter.xml`
- [ ] Verify changes are correct

### Step 2: Clean Build

```bash
cd d:\DnDsol\Dolcine
npm install
npx expo run:android
```

- [ ] Build completes WITHOUT errors
- [ ] APK installs on test device
- [ ] App launches successfully
- [ ] RTL-SDR page accessible in navigation

---

## 🧪 PHASE 1: Hardware Connection Flow (WITH RTL-SDR Blog V4)

### Pre-Connection Verification

- [ ] RTL-SDR Blog V4 device available
- [ ] USB OTG adapter available (USB Micro-B female to Type-A male)
- [ ] Android device supports USB Host mode (check settings)
- [ ] Android version 6.0+ (API 23+)

### Step 1: Connect via OTG

1. Connect OTG adapter to Android device USB port
2. Connect RTL-SDR to OTG adapter Type-A port
3. Phone should NOT prompt for charging (if it does, use different cable)
4. Wait 2-3 seconds for device to stabilize

### Step 2: Watch System Events

- [ ] Look in notification bar for USB device detected
- [ ] Check if app receives auto-launch request (may happen)
- [ ] No USB error messages should appear

### Step 3: Open App & Scan

1. Open Dolcine app (if not already open)
2. Navigate to RTL-SDR page
3. Status should show: "Ready" or similar
4. Tap "Scan for Devices" button
5. Wait for scan to complete (10-15 seconds)

**Expected Result**:

```
✓ Device found!
   Product: RTL-SDR Blog V4 (or similar)
   Vendor ID: 2930 (0x0BDA)
   Product ID: 10290 (0x2832)
   Serial: [some number]
```

- [ ] Device appears in list
- [ ] Device shows correct vendor/product IDs
- [ ] No "No devices found" error

### Step 4: Connect to Device

1. Tap on detected RTL-SDR device
2. System permission dialog should appear: "Allow [App] to access RTL-SDR device?"
3. Tap "Allow" (or "OK")
4. Watch for permission grant

**Expected Results**:

- [ ] Permission dialog appears
- [ ] After granting permission, device shows as connected
- [ ] Status shows: "✓ Connected: RTL-SDR Blog V4" (or similar)
- [ ] "Disconnect" button appears
- [ ] Presets become available

**Troubleshooting If Device Doesn't Appear**:

1. Check logcat: `adb logcat -s RTLSDRModule | grep -i "found\|scan"`
2. Verify device_filter.xml vendor ID is 3034
3. Try different USB port on device
4. Try different OTG adapter
5. Restart app and try again

---

## 📻 PHASE 2: FM Radio Reception Test

### Prerequisites

- Device successfully connected (from Phase 1)
- Device shows "✓ Connected" status

### Test 1: Apply FM Radio Preset

1. Status: Device should be connected
2. Search: Look for "Quick Presets" section
3. Tap: "FM Radio (98 MHz)" button
4. Wait: Status should update

**Expected**:

```
✓ FM Radio configured (98 MHz, 2.048 MHz sample rate)
```

- [ ] Status shows configuration success
- [ ] Frequency field shows: 98000000
- [ ] Sample rate shows: 2048000
- [ ] No error alerts

### Test 2: Start Signal Reception

1. Tap: "Start Receiving" button
2. Status message should change to "Receiving signals..."
3. Button should change to "Stop Receiving" (red)
4. Sample counter should appear and increment

**Expected Behavior**:

- [ ] Button changes to red "Stop Receiving"
- [ ] Status shows "Receiving signals..."
- [ ] Sample counter displays (e.g., "5,234" increasing)
- [ ] Counter increases every few seconds
- [ ] No errors appear

**What This Means**:

- Sample counter incrementing = Data flowing from device ✅
- Static counter = Device not sending data ❌
- Error alert = USB problem ❌

### Test 3: Monitor Signal Quality

1. Let receiver run for 30 seconds
2. Watch sample counter
3. Expected sample rate: ~2 million samples/second
4. So counter should reach ~60,000,000 in 30 seconds

**Calculation**:

```
Sample Rate: 2,048,000 Hz
Duration: 30 seconds
Expected Samples: 2,048,000 × 30 = 61,440,000

Sample counter shows bytes received / 2 (IQ pairs)
So expect: ~30-60 million in logcat messages
```

- [ ] Sample counter increases steadily
- [ ] No sudden resets or errors
- [ ] Logcat shows [CRITICAL #3] messages

### Test 4: Stop Reception

1. Tap: "Stop Receiving" button
2. Button should change back to green "Start Receiving"
3. Status should show "Stopped"
4. Sample counter should freeze

- [ ] Reception stops cleanly
- [ ] No errors appear
- [ ] Can start receiving again instantly

---

## 📊 PHASE 3: Advanced Parameter Testing

### Test 1: Manual Frequency Setting

1. Device must be connected
2. Look for "Configuration" section
3. Change frequency to: `100000000` (100 MHz)
4. Tap "Set" button

**Expected**:

```
Frequency: 100.000 MHz
```

- [ ] Status confirms frequency set
- [ ] No USB error

**Repeat with**:

- [ ] 88000000 (88 MHz - Low FM)
- [ ] 108000000 (108 MHz - High FM)
- [ ] 1090000000 (1090 MHz - ADS-B/Aircraft)
- [ ] 162400000 (162.4 MHz - Weather)

### Test 2: Invalid Frequency (Boundary Testing)

Try these invalid values to test error handling:

- 23000000 (below minimum 24 MHz)
- 1800000000 (above maximum 1.7 GHz)

**Expected**:

```
Error: Invalid frequency
Must be between 24 MHz and 1.7 GHz
```

- [ ] Error message appears for values outside range
- [ ] Device not damaged by invalid input
- [ ] App recovers and works normally

### Test 3: Sample Rate Setting

1. Change sample rate to: `1024000`
2. Tap "Set"
3. Start receiving
4. Verify counter updates appropriately

**Repeat with**:

- [ ] 2048000 (standard)
- [ ] 1024000 (lower bandwidth)
- [ ] 1544000 (alternate)

### Test 4: Gain Settings

1. Tap "Set" with current gain: `-1`
2. Verify status shows: "Gain: Auto"
3. Change gain to: `20`
4. Tap "Set"
5. Verify status shows: "Gain: 20"

**Expected Behavior**:

- [ ] Auto gain works
- [ ] Manual gain values (0-49) work
- [ ] Status reflects current setting

---

## 🔴 PHASE 4: Error Handling & Edge Cases

### Test 1: Disconnect Without Stopping

1. While receiving signals, tap "Disconnect"
2. Check for clean termination

**Expected**:

- [ ] Reception stops automatically
- [ ] No errors
- [ ] Can scan and reconnect immediately

### Test 2: Quick Reconnect

1. Connect device
2. Wait 2 seconds
3. Tap "Disconnect"
4. Tap "Scan for Devices" again
5. Should find device again
6. Reconnect

**Expected**:

- [ ] Device found again instantly
- [ ] Normal connection flow
- [ ] No crashes or hangs

### Test 3: App Background/Foreground

1. App in foreground receiving signals
2. Tap home button (app to background)
3. Wait 10 seconds
4. Return to app

**Expected**:

- [ ] App doesn't crash
- [ ] Connection maintained (or properly closed)
- [ ] Can resume or reconnect

### Test 4: Long Reception Duration

1. Set FM radio preset (98 MHz)
2. Start receiving
3. Let run for 5 minutes
4. Monitor sample counter
5. Check device temperature (feel the USB dongle)

**Expected**:

- [ ] Continuous counter increment (no drops)
- [ ] No errors after extended run
- [ ] Device not excessively hot

---

## 📋 Data Collection & Logging

### Enable Debug Logging

```bash
adb logcat -s RTLSDRModule,RTLSDRService > rtl_sdr_test.log &
```

### During Testing, Document:

- [ ] Time test started
- [ ] Device model/serial
- [ ] Android version
- [ ] Frequency tested
- [ ] Sample rate used
- [ ] Gain setting
- [ ] Duration of reception
- [ ] Bytes received
- [ ] Any errors encountered

### Critical Log Markers to Look For:

```
[CRITICAL #1] Device opened successfully    ← Should see this
[CRITICAL #1] Interface 0 claimed           ← Should see this
[CRITICAL #3] Waiting for bulk data...      ← Should see this
[CRITICAL #3] SUCCESS! Received [n] bytes   ← Keep seeing these
```

---

## ✅ SUCCESS CRITERIA

### Minimum Requirements (Must All Pass)

1. ✅ Device scans successfully
2. ✅ Device connects without permission errors
3. ✅ Frequency can be set
4. ✅ Reception starts and produces samples
5. ✅ Reception stops cleanly
6. ✅ Device can disconnect
7. ✅ Can reconnect immediately

### Recommended Additional Tests

1. ✅ FM radio reception functional
2. ✅ Weather satellite frequency works
3. ✅ ADS-B frequency works
4. ✅ ISM band frequency works
5. ✅ Extended 5-minute reception
6. ✅ Gain auto/manual switch
7. ✅ Sample rate change while receiving

### Production Readiness (All of Above + These)

1. ✅ No crashes over 1 hour continuous
2. ✅ No memory leaks detected
3. ✅ Device stays cool (not hot)
4. ✅ Battery drain acceptable
5. ✅ 100% permission grant success rate
6. ✅ USB connects on first try 95%+ of time

---

## 🚨 TROUBLESHOOTING QUICK REFERENCE

| Symptom                     | Cause                        | Fix                                         |
| --------------------------- | ---------------------------- | ------------------------------------------- |
| No devices found            | Filter vendor ID wrong       | Update device_filter.xml (vendor-id="3034") |
| Permission denied           | No USB_PERMISSION            | Check AndroidManifest.xml                   |
| Device opens but no data    | Interface not claimed        | Restart app, restart device                 |
| Sample counter stuck at 0   | Control transfers failed     | Check USB control request codes             |
| App crashes on connect      | Memory or threading issue    | Restart app, check logcat                   |
| Very slow counter increment | Low sample rate or data loss | Increase timeout, check USB cable           |
| Device disconnects randomly | Bad cable or port            | Try different OTG/cable/port                |

---

## 📞 If Everything Fails

### Emergency Debug Mode

Add this to RTLSDRModule.java to get maximum logging:

```java
// Add to openDevice() method
logger.log("[DEBUG] Device interfaces: " + device.getInterfaceCount());
logger.log("[DEBUG] Configuration count: " + device.getConfigurationCount());
for (int i = 0; i < device.getInterfaceCount(); i++) {
    UsbInterface iface = device.getInterface(i);
    logger.log("[DEBUG] Interface " + i + " endpoints: " + iface.getEndpointCount());
    for (int j = 0; j < iface.getEndpointCount(); j++) {
        UsbEndpoint ep = iface.getEndpoint(j);
        logger.log("[DEBUG] EP" + j + ": addr=0x" + Integer.toHexString(ep.getAddress()) +
                   " type=" + ep.getType() + " dir=" + ep.getDirection());
    }
}
```

### Last Resort: Test on Linux

If app fails but you have a Linux computer:

```bash
# Verify device works
rtl_test -d 0

# Check tuner type
rtl_info

# Scan frequencies
rtl_fm -f 100000000 -M fm -s 200k -r 48k | play
```

If Linux works but Android doesn't → Likely Android/USB specific issue

---

## 📝 Test Results Template

```
TEST DATE: ________________
DEVICE MODEL: Android __________ Version: ________
RTL-SDR MODEL: ________________ Firmware: ________

PHASE 1: CONNECTION
- Device Scan: ☐ PASS ☐ FAIL
- Device Found: ☐ YES ☐ NO
- Permission Dialog: ☐ YES ☐ NO
- Connection Status: ☐ CONNECTED ☐ ERROR

PHASE 2: FM RECEPTION
- Preset Applied: ☐ YES ☐ NO
- Reception Started: ☐ YES ☐ NO
- Sample Counter: ____________
- Duration: ________________

PHASE 3: PARAMETERS
- Frequency Set: ☐ PASS ☐ FAIL
- Sample Rate Set: ☐ PASS ☐ FAIL
- Gain Set: ☐ PASS ☐ FAIL

ERRORS ENCOUNTERED: _______________________________________________
NOTES: __________________________________________________________
```

---

**Test Status**: Ready for Hardware ✅  
**Last Updated**: March 13, 2026  
**Critical Fix Applied**: Device filter vendor ID updated
