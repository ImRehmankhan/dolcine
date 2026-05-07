package com.dolcine;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbManager;
import android.os.Build;
import android.util.Log;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;

import java.util.HashMap;
import java.util.Map;

public class NativeBridgeModule extends ReactContextBaseJavaModule {
    private static final String ACTION_USB_PERMISSION = "com.dolcine.USB_PERMISSION";
    private static final String TAG = "NativeBridgeModule";
    private final NativeBridge bridge;
    private final ReactApplicationContext reactContext;
    private PendingStartRequest pendingStartRequest;
    private final BroadcastReceiver usbPermissionReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            String action = intent != null ? intent.getAction() : null;
            if (!ACTION_USB_PERMISSION.equals(action)) {
                return;
            }

            UsbDevice device = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
            boolean granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false);

            Log.d(TAG, "USB permission result | granted=" + granted + " device=" + describeDevice(device));

            if (!granted) {
                Log.e(TAG, "USB permission denied by user");
                pendingStartRequest = null;
                return;
            }

            PendingStartRequest request = pendingStartRequest;
            pendingStartRequest = null;
            if (request != null) {
                Log.d(TAG, "USB permission granted, starting RTL-SDR now");
                UsbManager usbManager = (UsbManager) reactContext.getSystemService(Context.USB_SERVICE);
                if (usbManager != null && device != null) {
                    android.hardware.usb.UsbDeviceConnection conn = usbManager.openDevice(device);
                    if (conn != null) {
                        int fd = conn.getFileDescriptor();
                        Log.d(TAG, "Opened UsbDeviceConnection fd=" + fd + " for device=" + describeDevice(device));
                        startNativeReceivingWithFd(fd, request.frequencyHz, request.iqSamples, request.gainDb);
                    } else {
                        Log.e(TAG, "Failed to open UsbDeviceConnection after permission");
                        startNativeReceiving(request.frequencyHz, request.iqSamples, request.gainDb);
                    }
                } else {
                    startNativeReceiving(request.frequencyHz, request.iqSamples, request.gainDb);
                }
            }
        }
    };

    private static final class PendingStartRequest {
        final double frequencyHz;
        final int iqSamples;
        final double gainDb;

        PendingStartRequest(double frequencyHz, int iqSamples, double gainDb) {
            this.frequencyHz = frequencyHz;
            this.iqSamples = iqSamples;
            this.gainDb = gainDb;
        }
    }

    public NativeBridgeModule(ReactApplicationContext context) {
        super(context);
        reactContext = context;
        bridge = new NativeBridge();
        registerUsbReceiver();
        Log.d(TAG, "NativeBridgeModule initialized");
    }

    @Override
    public String getName() {
        return "NativeBridge";
    }

    @ReactMethod
    public void getString(Promise promise) {
        try {
            Log.d(TAG, "getString() called from JS");
            String result = bridge.stringFromJNI();
            Log.d(TAG, "Native method returned: " + result);
            
            promise.resolve(result);
        } catch (UnsatisfiedLinkError e) {
            Log.e(TAG, "UnsatisfiedLinkError: Native library or method not found", e);
            promise.reject("NATIVE_ERROR", "Native library error: " + e.getMessage(), e);
        } catch (Exception e) {
            Log.e(TAG, "Exception in getString()", e);
            promise.reject("ERROR", e.getMessage(), e);
        }
    }

    @ReactMethod
    public void startReceiving(double frequencyHz, int iqSamples, double gainDb, Promise promise) {
        try {
            int safeFrequencyHz = (int) Math.max(1, Math.round(frequencyHz));
            int safeIqSamples = Math.max(1024, iqSamples);
            int gainTenthdB = (int) Math.round(gainDb * 10.0);

            Log.d(TAG, "startReceiving() from JS | freqHz=" + safeFrequencyHz
                    + " iqSamples=" + safeIqSamples + " gainDb=" + gainDb);

            UsbManager usbManager = (UsbManager) reactContext.getSystemService(Context.USB_SERVICE);
            if (usbManager == null) {
                Log.e(TAG, "UsbManager is not available");
                promise.reject("USB_ERROR", "UsbManager not available");
                return;
            }

            HashMap<String, UsbDevice> devices = usbManager.getDeviceList();
            Log.d(TAG, "USB devices discovered by Android: " + devices.size());

            for (Map.Entry<String, UsbDevice> entry : devices.entrySet()) {
                UsbDevice device = entry.getValue();
                Log.d(TAG, "USB device | key=" + entry.getKey()
                        + " name=" + device.getDeviceName()
                        + " vendorId=" + device.getVendorId()
                        + " productId=" + device.getProductId()
                        + " permission=" + usbManager.hasPermission(device));
            }

            UsbDevice targetDevice = null;
            for (UsbDevice device : devices.values()) {
                targetDevice = device;
                if (usbManager.hasPermission(device)) {
                    break;
                }
            }

            if (targetDevice == null) {
                Log.e(TAG, "No USB devices found. Check OTG cable, host mode, and RTL-SDR connection.");
                promise.reject("USB_DEVICE_NOT_FOUND", "No USB device was detected by Android");
                return;
            }

            if (!usbManager.hasPermission(targetDevice)) {
                pendingStartRequest = new PendingStartRequest(safeFrequencyHz, safeIqSamples, gainDb);
                PendingIntent permissionIntent = PendingIntent.getBroadcast(
                        reactContext,
                        0,
                        new Intent(ACTION_USB_PERMISSION),
                        pendingIntentFlags()
                );

                Log.d(TAG, "Requesting USB permission for device: " + describeDevice(targetDevice));
                usbManager.requestPermission(targetDevice, permissionIntent);
                promise.resolve("USB permission requested. Approve the dialog to start RTL-SDR.");
                return;
            }

            // If we already have permission, open connection and pass fd to native
            android.hardware.usb.UsbDeviceConnection conn = usbManager.openDevice(targetDevice);
            if (conn != null) {
                int fd = conn.getFileDescriptor();
                Log.d(TAG, "Device has permission - opened connection fd=" + fd);
                startNativeReceivingWithFd(fd, safeFrequencyHz, safeIqSamples, gainDb);
            } else {
                Log.d(TAG, "Device has permission but failed to open connection - falling back to index-based start");
                Thread worker = new Thread(() -> {
                    try {
                        bridge.startReceiving(safeFrequencyHz, safeIqSamples, gainTenthdB);
                    } catch (Throwable t) {
                        Log.e(TAG, "startReceiving native thread failed", t);
                    }
                }, "rtl-sdr-worker");
                worker.start();
            }

            promise.resolve("RTL-SDR start requested");
        } catch (Exception e) {
            Log.e(TAG, "Exception in startReceiving()", e);
            promise.reject("START_ERROR", e.getMessage(), e);
        }
    }

    @ReactMethod
    public void stopReceiving(Promise promise) {
        try {
            Log.d(TAG, "stopReceiving() from JS");
            bridge.closeSDR();
            promise.resolve("RTL-SDR stop requested");
        } catch (Exception e) {
            Log.e(TAG, "Exception in stopReceiving()", e);
            promise.reject("STOP_ERROR", e.getMessage(), e);
        }
    }

    private void startNativeReceiving(double frequencyHz, int iqSamples, double gainDb) {
        int safeFrequencyHz = (int) Math.max(1, Math.round(frequencyHz));
        int safeIqSamples = Math.max(1024, iqSamples);
        int gainTenthdB = (int) Math.round(gainDb * 10.0);

        Thread worker = new Thread(() -> {
            try {
                Log.d(TAG, "Calling native startReceiving | freqHz=" + safeFrequencyHz
                        + " iqSamples=" + safeIqSamples + " gainDb=" + gainDb);
                bridge.startReceiving(safeFrequencyHz, safeIqSamples, gainTenthdB);
            } catch (Throwable t) {
                Log.e(TAG, "startNativeReceiving failed", t);
            }
        }, "rtl-sdr-worker");
        worker.start();
    }

    private void startNativeReceivingWithFd(int fd, double frequencyHz, int iqSamples, double gainDb) {
        int safeFrequencyHz = (int) Math.max(1, Math.round(frequencyHz));
        int safeIqSamples = Math.max(1024, iqSamples);
        int gainTenthdB = (int) Math.round(gainDb * 10.0);

        Thread worker = new Thread(() -> {
            try {
                Log.d(TAG, "Calling native startReceivingWithFd | fd=" + fd + " freqHz=" + safeFrequencyHz
                        + " iqSamples=" + safeIqSamples + " gainDb=" + gainDb);
                bridge.startReceivingWithFd(fd, safeFrequencyHz, safeIqSamples, gainTenthdB);
            } catch (Throwable t) {
                Log.e(TAG, "startNativeReceivingWithFd failed", t);
            }
        }, "rtl-sdr-worker-fd");
        worker.start();
    }

    private void registerUsbReceiver() {
        IntentFilter filter = new IntentFilter(ACTION_USB_PERMISSION);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            reactContext.registerReceiver(usbPermissionReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            reactContext.registerReceiver(usbPermissionReceiver, filter);
        }
        Log.d(TAG, "USB permission receiver registered");
    }

    private int pendingIntentFlags() {
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return flags;
    }

    private String describeDevice(UsbDevice device) {
        if (device == null) {
            return "null";
        }
        return device.getDeviceName() + "(vid=" + device.getVendorId() + ",pid=" + device.getProductId() + ")";
    }
}