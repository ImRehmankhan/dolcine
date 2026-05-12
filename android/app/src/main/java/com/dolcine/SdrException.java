package com.dolcine;

public class SdrException extends Exception {
    private final int code;

    public SdrException(int code) {
        super("SDR error code: " + code);
        this.code = code;
    }

    public int getCode() {
        return code;
    }
}
