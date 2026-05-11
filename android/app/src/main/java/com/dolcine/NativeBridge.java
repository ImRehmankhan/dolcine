package com.dolcine;

public class NativeBridge {

    static {
        System.loadLibrary("rtlsdr");
        System.loadLibrary("native-lib");
    }

    public native String stringFromJNI();

    // ONLY native SDR entry points
    public native int openSdr(int fd);

    public native void startStream();

    public native void stopStream();
}