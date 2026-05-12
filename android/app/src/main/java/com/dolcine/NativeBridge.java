package com.dolcine;

import android.util.Log;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

public class NativeBridge {
    private static final String TAG = "NativeBridge";
    private static boolean nativeLoaded = false;

    static {
        try {
            Log.d(TAG, "Loading native libraries...");

            System.loadLibrary("rtlSdrAndroid");
            nativeLoaded = true;

            Log.d(TAG, "All native libraries loaded successfully");

        } catch (UnsatisfiedLinkError e) {
            Log.e(TAG, "Native library load failed", e);
            nativeLoaded = false;
        }
    }

    public static boolean isNativeLoaded() {
        return nativeLoaded;
    }

    public native long initialize();

    public native void deInit(long pointer);

    public native void close(long pointer);

    public native boolean openAsync(long pointer, int fd, int gain, long samplingrate, long frequency, int port, int ppm, int biast, String address, String devicePath) throws Exception;

    public void announceOnOpen() {
        Log.d(TAG, "SDR device opened");
    }

    

 
}