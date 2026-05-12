package com.dolcine.tools;

public abstract class Log {
    public static void appendLine(String what) {
        android.util.Log.d("RtlSdr", what);
    }

    private Log() {}
}