package com.dolcine;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbManager;
import android.os.Build;

import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;

import com.mantz_it.hackrf_android.Hackrf;
import com.mantz_it.hackrf_android.HackrfCallbackInterface;
import com.mantz_it.hackrf_android.HackrfUsbException;

import java.util.HashMap;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.logging.Logger;

public class RF extends ReactContextBaseJavaModule implements HackrfCallbackInterface {
    private static final String TAG = "RFModule";
    private static final String ACTION_USB_PERMISSION = "com.dolcine.USB_PERMISSION";
    
    // Fixed transmission parameters
    private static final int FREQUENCY_MHZ = 915;
    private static final int SAMPLE_RATE_MHZ = 10; // Reduced to 10M to ensure stability during tests
    
    private final ReactApplicationContext reactContext;
    private UsbManager usbManager;
    private PendingIntent permissionIntent;
    private Hackrf hackrf;
    private SimpleLogger logger;
    
    private Promise pendingPromise; // Store promise to resolve after permission/init

    private final BroadcastReceiver usbReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (ACTION_USB_PERMISSION.equals(intent.getAction())) {
                synchronized (RF.this) {
                    if (intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)) {
                        logger.log("USB Permission granted. Initializing...");
                        initializeHackRF();
                    } else {
                        logger.log("ERROR: USB Permission denied");
                        if (pendingPromise != null) {
                            pendingPromise.reject("PERMISSION_DENIED", "User denied USB permission");
                            pendingPromise = null;
                        }
                    }
                }
            }
        }
    };
    
    public RF(ReactApplicationContext reactContext) {
        super(reactContext);
        this.reactContext = reactContext;
        this.logger = new SimpleLogger(reactContext);
        this.usbManager = (UsbManager) reactContext.getSystemService(Context.USB_SERVICE);
        
        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? 
                   PendingIntent.FLAG_IMMUTABLE : PendingIntent.FLAG_UPDATE_CURRENT;
        this.permissionIntent = PendingIntent.getBroadcast(
            reactContext, 0, new Intent(ACTION_USB_PERMISSION), flags
        );
        
        IntentFilter filter = new IntentFilter(ACTION_USB_PERMISSION);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            reactContext.registerReceiver(usbReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            reactContext.registerReceiver(usbReceiver, filter);
        }
    }
    
    @Override
    public String getName() {
        return "RF";
    }
    
    @Override
    public void onHackrfReady(Hackrf hackrf) {
        logger.log("HackRF is ready!");
        synchronized (this) {
            this.hackrf = hackrf;
            // If we have a pending transmission waiting for initialization, trigger it now
            if (pendingPromise != null) {
                logger.log("Executing pending transmission...");
                executeTransmission(pendingPromise);
                pendingPromise = null;
            }
        }
    }
    
    @Override
    public void onHackrfError(String message) {
        logger.log("ERROR: HackRF error: " + message);
        synchronized (this) {
            this.hackrf = null;
            if (pendingPromise != null) {
                pendingPromise.reject("HACKRF_ERROR", message);
                pendingPromise = null;
            }
        }
    }
    
    
    // Returns true if permission request was sent, false if already ready or no device
    public boolean requestUSBPermissionOrInit() {
        try {
            HashMap<String, UsbDevice> deviceList = usbManager.getDeviceList();
            logger.log("Scanning... Found " + deviceList.size() + " USB devices");
            
            for (UsbDevice device : deviceList.values()) {
                // HackRF One VID:PID = 0x1d50:0x6089
                if (device.getVendorId() == 0x1d50 && device.getProductId() == 0x6089) {
                    logger.log("Found HackRF!");
                    if (!usbManager.hasPermission(device)) {
                        logger.log("Requesting USB permission...");
                        usbManager.requestPermission(device, permissionIntent);
                        return true; // Wait for receiver
                    } else {
                        logger.log("Permission exists.");
                        if (this.hackrf == null) {
                             logger.log("Initializing HackRF...");
                             initializeHackRF();
                             return true; // Wait for onHackrfReady
                        }
                        return false; // Already ready
                    }
                }
            }
            logger.log("NO_DEVICE: HackRF not found.");
            if (pendingPromise != null) {
                pendingPromise.reject("NO_DEVICE", "HackRF device not found");
                pendingPromise = null;
            }
        } catch (Exception e) {
            logger.log("ERROR: USB error: " + e.getMessage());
            if (pendingPromise != null) {
                pendingPromise.reject("USB_ERROR", e.getMessage());
                pendingPromise = null;
            }
        }
        return false;
    }

    @ReactMethod
    public void transmitNow(Promise promise) {
        synchronized (this) {
            if (this.hackrf != null) {
                // Ready to go
                executeTransmission(promise);
            } else {
                // Need init or permission
                if (pendingPromise != null) {
                    promise.reject("BUSY", "Another operation is pending");
                    return;
                }
                this.pendingPromise = promise;
                boolean isWaiting = requestUSBPermissionOrInit();
                
                // If we are not waiting (e.g., error occurred or device not found inside the method),
                // the promise is already rejected inside requestUSBPermissionOrInit
                // EXCEPT if it returned false but hackrf is supposedly null (shouldn't happen due to logic above)
            }
        }
    }

    @Override
    public void invalidate() {
        try {
            if (hackrf != null) {
                hackrf.stop();
                hackrf = null;
            }
            reactContext.unregisterReceiver(usbReceiver);
        } catch (Exception e) {
            logger.log("ERROR: Error during cleanup: " + e.getMessage());
        }
    }


    
    private void executeTransmission(Promise promise) {
        new Thread(() -> {
            try {
                if (hackrf == null) {
                    promise.reject("HACKRF_NOT_READY", "HackRF became unavailable.");
                    return;
                }
                doTransmit();
                promise.resolve("TX done");
            } catch (Exception e) {
                logger.log("ERROR: Transmission failed: " + e.getMessage());
                promise.reject("TX_ERROR", e.getMessage());
            }
        }).start();
    }   
    

    private void doTransmit() throws HackrfUsbException {
        // VERY common test frequency (ISM band)
        long frequencyHz = 915_000_000L;
        int sampleRate = 2_000_000;       

        logger.log("Starting transmission at " + (frequencyHz / 1_000_000) + " MHz");

        // Configure HackRF
        hackrf.setSampleRate(sampleRate, 1); // 1 = minimal gain on amp? No, 1 is denominator usually or LNA. API specific.
        hackrf.setFrequency(frequencyHz);
        hackrf.setBasebandFilterBandwidth(
                Hackrf.computeBasebandFilterBandwidth((int)(0.75 * sampleRate))
        );
        hackrf.setTxVGAGain(30);   // noticeable power
        hackrf.setAmp(true);      // IMPORTANT for testing

        // Start TX
        ArrayBlockingQueue<byte[]> txQueue = hackrf.startTX();
        int packetSize = hackrf.getPacketSize();

        logger.log("TX started, packet size: " + packetSize);

        // Constant I/Q = strong carrier / DC spike
        byte[] buffer = new byte[packetSize];
        for (int i = 0; i < packetSize; i += 2) {
            buffer[i]     = (byte) 127; // I
            buffer[i + 1] = (byte) 0;   // Q
        }

        long endTime = System.currentTimeMillis() + 2000;

        try {
            while (System.currentTimeMillis() < endTime) {
                // Clone buffer efficiently to avoid accidental shared state issues with the library
                // even though for constant data it typically wouldn't matter.
                txQueue.put(buffer.clone());
            }
        } catch (InterruptedException e) {
            logger.log("ERROR: Transmission interrupted: " + e.getMessage());
            Thread.currentThread().interrupt();
        } finally {
            hackrf.stop();
            logger.log("Transmission stopped");
        }
    }

    private void initializeHackRF() {
        // Use the static initHackrf method which handles permissions and initialization
        boolean success = Hackrf.initHackrf(reactContext, this, 50); // queue size of 50
        if (!success) {
            logger.log("ERROR: Failed to initialize HackRF");
            synchronized (this) {
                if (pendingPromise != null) {
                    pendingPromise.reject("INIT_ERROR", "Failed to initialize HackRF device");
                    pendingPromise = null;
                }
            }
        }
    }   
    
    
}
