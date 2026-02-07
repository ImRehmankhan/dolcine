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
    private volatile Hackrf hackrf;
    private SimpleLogger logger;
    
    private volatile boolean isTransmitting = false;
    private Promise pendingPromise;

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
                        resolvePending(false, "PERMISSION_DENIED", "User denied USB permission");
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
            resolvePending(true, null, null);
        }
    }
    
    @Override
    public void onHackrfError(String message) {
        logger.log("ERROR: HackRF error: " + message);
        synchronized (this) {
            this.hackrf = null;
            resolvePending(false, "HACKRF_ERROR", message);
            isTransmitting = false; // Reset flag just in case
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
            resolvePending(false, "NO_DEVICE", "HackRF device not found");
        } catch (Exception e) {
            logger.log("ERROR: USB error: " + e.getMessage());
            resolvePending(false, "USB_ERROR", e.getMessage());
        }
        return false;
    }
    
    
    @ReactMethod
    public void transmitNow(Promise promise) {
        synchronized (this) {
            if (isTransmitting) {
                promise.reject("BUSY", "Transmission already in progress");
                return;
            }

            if (this.hackrf != null) {
                // Ready to go
                executeTransmission(promise);
            } else {
                // Need init or permission
                if (pendingPromise != null) {
                    promise.reject("BUSY", "Another setup operation is pending");
                    return;
                }
                this.pendingPromise = promise;
                requestUSBPermissionOrInit();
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
            try {
                reactContext.unregisterReceiver(usbReceiver);
            } catch (IllegalArgumentException e) {
                // Receiver not registered
            }
        } catch (Exception e) {
            logger.log("ERROR: Error during cleanup: " + e.getMessage());
        }
    }

    private void resolvePending(boolean success, String code, String message) {
        if (pendingPromise != null) {
            if (success) {
                // If we were waiting to transmit, do it now
                executeTransmission(pendingPromise);
            } else {
                pendingPromise.reject(code, message);
            }
            pendingPromise = null;
        }
    }


    
    private void executeTransmission(Promise promise) {
        if (isTransmitting) {
            promise.reject("BUSY", "Transmission already in progress");
            return;
        }
        isTransmitting = true;

        new Thread(() -> {
            try {
                if (hackrf == null) {
                    isTransmitting = false;
                    promise.reject("HACKRF_NOT_READY", "HackRF became unavailable.");
                    return;
                }
                doTransmit();
                isTransmitting = false;
                promise.resolve("Transmission Completed");
            } catch (Exception e) {
                isTransmitting = false;
                logger.log("ERROR: Transmission failed: " + e.getMessage());
                promise.reject("TX_ERROR", e.getMessage());
            } 
        }).start();
    }   
    

    private void doTransmit() throws HackrfUsbException {
        // Frequency constant, can be passed as argument later
        long frequencyHz = 915_000_000L;
        int sampleRate = 2_000_000;       
        long durationMs = 2000;

        logger.log("Starting transmission at " + (frequencyHz / 1_000_000) + " MHz for " + durationMs + "ms");

        // Configure HackRF
        hackrf.setSampleRate(sampleRate, 1); 
        hackrf.setFrequency(frequencyHz);
        hackrf.setBasebandFilterBandwidth(
                Hackrf.computeBasebandFilterBandwidth((int)(0.75 * sampleRate))
        );
        hackrf.setTxVGAGain(30);   
        hackrf.setAmp(true);     

        // Start TX
        ArrayBlockingQueue<byte[]> txQueue = hackrf.startTX();
        
        if (txQueue == null) {
            throw new HackrfUsbException("Failed to start transmission: TX Queue is null");
        }

        int packetSize = hackrf.getPacketSize();

        logger.log("TX started, packet size: " + packetSize);

        // Constant I/Q
        byte[] buffer = new byte[packetSize];
        for (int i = 0; i < packetSize; i += 2) {
            buffer[i]     = (byte) 127; // I
            buffer[i + 1] = (byte) 0;   // Q
        }

        long endTime = System.currentTimeMillis() + durationMs;

        try {
            while (System.currentTimeMillis() < endTime && hackrf != null) {
                // Use offer with timeout to prevent blocking indefinitely if device stalls
                boolean result = txQueue.offer(buffer.clone(), 100, java.util.concurrent.TimeUnit.MILLISECONDS);
                if (!result) {
                    // Queue full for > 100ms? Device might be stuck or slow.
                    // Check time again or continue.
                    if (System.currentTimeMillis() >= endTime) break;
                }
            }
        } catch (InterruptedException e) {
            logger.log("ERROR: Transmission interrupted: " + e.getMessage());
            Thread.currentThread().interrupt();
        } finally {
            if (hackrf != null) {
                try {
                    hackrf.stop();
                } catch (Exception e) {
                    logger.log("ERROR: Failed to stop HackRF: " + e.getMessage());
                }
            }
            // Force null to ensure clean re-initialization next time
            synchronized (RF.this) {
                hackrf = null;
            }
            logger.log("Transmission stopped");
        }
    }

    private void initializeHackRF() {
        // Use the static initHackrf method which handles permissions and initialization
        // Reduced queue size slightly to keep latency low
        boolean success = Hackrf.initHackrf(reactContext, this, 32); 
        if (!success) {
            logger.log("ERROR: Failed to initialize HackRF");
            resolvePending(false, "INIT_ERROR", "Failed to initialize HackRF device");
        }
    }   
    
    
}
