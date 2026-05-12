package com.dolcine;

import android.app.PendingIntent;
import android.content.*;
import android.hardware.usb.*;
import android.os.Build;
import android.util.Log;

import com.facebook.react.bridge.*;
import com.facebook.react.modules.core.DeviceEventManagerModule;

import org.jtransforms.fft.DoubleFFT_1D;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class NativeBridgeModule extends ReactContextBaseJavaModule {

    private static final String TAG = "NativeBridgeModule";
    private static final String ACTION_USB_PERMISSION = "com.dolcine.USB_PERMISSION";
    private static final String EVENT_SPECTRUM = "onSpectrum";
    private static final int FFT_SIZE = 2048;
    private static final int TCP_CONNECT_TIMEOUT_MS = 5000;

    private final ReactApplicationContext reactContext;
    private final NativeBridge bridge;
    private final ExecutorService sdrExecutor = Executors.newSingleThreadExecutor();

    private long nativePointer = 0L;
    private UsbDeviceConnection connection;
    private UsbDevice device;
    private Promise pendingPromise = null;
    private BroadcastReceiver usbReceiver;
    private volatile boolean sdrRunning = false;

    private static final int DEFAULT_GAIN = 0;
    private static final long DEFAULT_SAMPLE_RATE = 2048000L;
    private static final long DEFAULT_FREQUENCY = 100000000L;
    private static final int DEFAULT_TCP_PORT = 1234;
    private static final int DEFAULT_PPM = 0;
    private static final int DEFAULT_BIAS_T = 0;
    private static final String DEFAULT_ADDRESS = "0.0.0.0";

    public NativeBridgeModule(ReactApplicationContext context) {
        super(context);
        this.reactContext = context;
        this.bridge = new NativeBridge();
        if (NativeBridge.isNativeLoaded()) {
            this.nativePointer = bridge.initialize();
        } else {
            Log.e(TAG, "Native bridge not loaded; SDR functions are disabled");
        }
        registerUsbReceiver();
    }

    @Override
    public String getName() {
        return "NativeBridge";
    }

    @ReactMethod
    public void startSdr(Promise promise) {
        if (!NativeBridge.isNativeLoaded()) {
            promise.reject("NATIVE", "rtlSdrAndroid native library not loaded for this device ABI");
            return;
        }

        if (sdrRunning) {
            promise.resolve("SDR already running");
            return;
        }

        UsbManager manager = (UsbManager) reactContext.getSystemService(Context.USB_SERVICE);
        Log.d(TAG, "startSdr called, UsbManager=" + (manager != null ? "available" : "null"));

        if (manager == null) {
            promise.reject("USB", "UsbManager not found");
            return;
        }

        for (UsbDevice d : manager.getDeviceList().values()) {

            device = d;

            Log.d(TAG, "startSdr checking device: " + d.getDeviceName());

            if (!manager.hasPermission(d)) {
                promise.reject("USB", "USB permission not granted for device: " + d.getDeviceName());
                return;
            }

            Log.d(TAG, "Permission already granted for device: " + d.getDeviceName());

            openDevice(manager, d, promise);
            return;
        }

        promise.reject("USB", "No SDR device found");
    }

    private void requestPermission(UsbDevice device, Promise promise) {
        PendingIntent intent = PendingIntent.getBroadcast(
                reactContext,
                0,
                new Intent(ACTION_USB_PERMISSION).setPackage(reactContext.getPackageName()),
                PendingIntent.FLAG_IMMUTABLE
        );

        UsbManager manager =
            (UsbManager) reactContext.getSystemService(Context.USB_SERVICE);
        this.pendingPromise = promise;

        manager.requestPermission(device, intent);
    }

    private void openDevice(UsbManager manager, UsbDevice device, Promise promise) {

        sdrExecutor.execute(() -> openDeviceInternal(manager, device, promise));
    }

    private void openDeviceInternal(UsbManager manager, UsbDevice device, Promise promise) {

        connection = manager.openDevice(device);

        if (connection == null) {
            rejectPromise(promise, "USB", "openDevice failed");
            return;
        }

        int fd = connection.getFileDescriptor();
        // Use device name as a portable device path (getBusId()/getDeviceId may not exist)

        String devicePath = device.getDeviceName();
        if (devicePath == null || devicePath.isEmpty()) {
            rejectPromise(promise, "USB", "Unable to resolve USB device path");
            return;
        }

        Log.d(TAG, "USB FD = " + fd);

        if (nativePointer == 0L) {
            nativePointer = bridge.initialize();
        }

        boolean started;
        Log.d(TAG, "Attempting to start SDR with native pointer=" + nativePointer + " fd=" + fd + " devicePath=" + devicePath);
        sdrRunning = true;
        try {
            started = bridge.openAsync(
                    nativePointer,
                    fd,
                    DEFAULT_GAIN,
                    DEFAULT_SAMPLE_RATE,
                    DEFAULT_FREQUENCY,
                    DEFAULT_TCP_PORT,
                    DEFAULT_PPM,
                    DEFAULT_BIAS_T,
                    DEFAULT_ADDRESS,
                    devicePath
            );
        } catch (Exception e) {
            sdrRunning = false;
            Log.e(TAG, "Native openAsync threw", e);
            rejectPromise(promise, "SDR", "Native openAsync threw: " + e.getMessage());
            return;
        }

        if (!started) {
            sdrRunning = false;
            rejectPromise(promise, "SDR", "Native openAsync failed");
            return;
        }

        resolvePromise(promise, "SDR started");
    }

    private void resolvePromise(Promise promise, String message) {
        if (promise != null) {
            promise.resolve(message);
        }
    }

    private void rejectPromise(Promise promise, String code, String message) {
        if (promise != null) {
            promise.reject(code, message);
        }
    }

    private void registerUsbReceiver() {

        IntentFilter filter = new IntentFilter();
        filter.addAction(ACTION_USB_PERMISSION);
        filter.addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED);

        usbReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {

                Log.d(TAG, "USB broadcast received: " + intent);

                synchronized (this) {

                    String action = intent.getAction();
                    UsbManager manager = (UsbManager) reactContext.getSystemService(Context.USB_SERVICE);

                    if (UsbManager.ACTION_USB_DEVICE_ATTACHED.equals(action)) {
                        UsbDevice attachedDevice = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
                        Log.d(TAG, "USB device attached: " + (attachedDevice != null ? attachedDevice.getDeviceName() : "null"));

                        if (manager != null && attachedDevice != null && !manager.hasPermission(attachedDevice)) {
                            requestPermission(attachedDevice, null);
                            Log.d(TAG, "Requested USB permission for attached device: " + attachedDevice.getDeviceName());
                        }
                        return;
                    }

                    if (!ACTION_USB_PERMISSION.equals(action))
                        return;

                    UsbDevice dev = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
                    boolean granted = intent.getBooleanExtra(
                            UsbManager.EXTRA_PERMISSION_GRANTED, false);

                    Log.d(TAG, "USB permission result granted=" + granted + ", device=" + (dev != null ? dev.getDeviceName() : "null"));

                    if (!granted) {
                        if (pendingPromise != null) {
                            rejectPromise(pendingPromise, "USB", "USB permission denied or device missing");
                            pendingPromise = null;
                        }
                        return;
                    }

                    Log.d(TAG, "USB permission granted for device: " + (dev != null ? dev.getDeviceName() : "null"));
                    pendingPromise = null;
                }
            }
        };

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            reactContext.registerReceiver(usbReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            reactContext.registerReceiver(usbReceiver, filter);
        }
    }



    
}