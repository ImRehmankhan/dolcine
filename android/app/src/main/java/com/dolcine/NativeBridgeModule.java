package com.dolcine;

import android.app.PendingIntent;
import android.content.*;
import android.hardware.usb.*;
import android.os.Build;
import android.util.Log;

import com.facebook.react.bridge.*;

public class NativeBridgeModule extends ReactContextBaseJavaModule {

    private static final String TAG = "NativeBridgeModule";
    private static final String ACTION_USB_PERMISSION = "com.dolcine.USB_PERMISSION";

    private final ReactApplicationContext reactContext;
    private final NativeBridge bridge;

    private UsbDeviceConnection connection;
    private UsbDevice device;

    public NativeBridgeModule(ReactApplicationContext context) {
        super(context);
        this.reactContext = context;
        this.bridge = new NativeBridge();
        registerUsbReceiver();
    }

    @Override
    public String getName() {
        return "NativeBridge";
    }

    @ReactMethod
    public void startSdr(Promise promise) {

        UsbManager manager = (UsbManager) reactContext.getSystemService(Context.USB_SERVICE);

        if (manager == null) {
            promise.reject("USB", "UsbManager not found");
            return;
        }

        for (UsbDevice d : manager.getDeviceList().values()) {

            device = d;

            if (!manager.hasPermission(d)) {

                requestPermission(d, promise);
                return;
            }

            openDevice(manager, d, promise);
            return;
        }

        promise.reject("USB", "No SDR device found");
    }

    private void requestPermission(UsbDevice device, Promise promise) {

        PendingIntent intent = PendingIntent.getBroadcast(
                reactContext,
                0,
                new Intent(ACTION_USB_PERMISSION),
                PendingIntent.FLAG_IMMUTABLE
        );

        UsbManager manager =
                (UsbManager) reactContext.getSystemService(Context.USB_SERVICE);

        manager.requestPermission(device, intent);

        promise.resolve("Permission requested");
    }

    private void openDevice(UsbManager manager, UsbDevice device, Promise promise) {

        connection = manager.openDevice(device);

        if (connection == null) {
            promise.reject("USB", "openDevice failed");
            return;
        }

        int fd = connection.getFileDescriptor();

        Log.d(TAG, "USB FD = " + fd);

        int result = bridge.openSdr(fd);

        if (result < 0) {
            promise.reject("SDR", "Native openSdr failed");
            return;
        }

        bridge.startStream();

        promise.resolve("SDR started");
    }

    private void registerUsbReceiver() {

        IntentFilter filter = new IntentFilter(ACTION_USB_PERMISSION);

        reactContext.registerReceiver(new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {

                if (!ACTION_USB_PERMISSION.equals(intent.getAction()))
                    return;

                synchronized (this) {

                    UsbDevice dev = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
                    boolean granted = intent.getBooleanExtra(
                            UsbManager.EXTRA_PERMISSION_GRANTED, false);

                    if (granted && dev != null) {

                        UsbManager manager =
                                (UsbManager) reactContext.getSystemService(Context.USB_SERVICE);

                        openDevice(manager, dev, null);
                    }
                }
            }
        }, filter);
    }

    @ReactMethod
    public void stopSdr(Promise promise) {

        bridge.stopStream();

        if (connection != null) {
            connection.close();
            connection = null;
        }

        promise.resolve("Stopped");
    }
}