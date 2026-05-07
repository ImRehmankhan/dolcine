package com.dolcine;

import android.util.Log;

public class NativeBridge {
    private static final String TAG = "NativeBridge";

    static {
        try {
            Log.d(TAG, "Loading native libraries...");

            // Load RTL-SDR first (it already depends on libusb internally)
            System.loadLibrary("rtlsdr");
            Log.d(TAG, "librtlsdr loaded");

            // Load JNI bridge
            System.loadLibrary("native-lib");
            Log.d(TAG, "native-lib loaded");

            Log.d(TAG, "All native libraries loaded successfully");

        } catch (UnsatisfiedLinkError e) {
            Log.e(TAG, "Native library load failed", e);
            throw e;
        }
    }

    // Basic test
    public native String stringFromJNI();

    // RTL-SDR control
    public native void startReceiving(int frequencyHz, int iqSamples, int gainTenthdB);
    public native void startReceivingWithFd(int fd, int frequencyHz, int iqSamples, int gainTenthdB);
    public native void initializeSDR();
    public native void readSDRData();
    public native void closeSDR();

    // Wrapper methods with logging
    public void initializeSDRWithLogs() {
        try {
            Log.d(TAG, "Initializing RTL-SDR device...");
            initializeSDR();
            Log.d(TAG, "RTL-SDR device initialized successfully.");
        } catch (Exception e) {
            Log.e(TAG, "Failed to initialize RTL-SDR device", e);
        }
    }

    public void readSDRDataWithLogs() {
        try {
            Log.d(TAG, "Reading data from RTL-SDR device...");
            readSDRData();
            Log.d(TAG, "Data read successfully from RTL-SDR device.");
        } catch (Exception e) {
            Log.e(TAG, "Failed to read data from RTL-SDR device", e);
        }
    }

    public void closeSDRWithLogs() {
        try {
            Log.d(TAG, "Closing RTL-SDR device...");
            closeSDR();
            Log.d(TAG, "RTL-SDR device closed successfully.");
        } catch (Exception e) {
            Log.e(TAG, "Failed to close RTL-SDR device", e);
        }
    }
}