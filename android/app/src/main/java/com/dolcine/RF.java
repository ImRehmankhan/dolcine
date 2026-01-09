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

import com.mantz_it.hackrf_android.Hackrf;
import com.mantz_it.hackrf_android.HackrfCallbackInterface;
import com.mantz_it.hackrf_android.HackrfUsbException;

import java.util.HashMap;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;

public class RF extends ReactContextBaseJavaModule implements HackrfCallbackInterface {
    private static final String TAG = "RFModule";
    private static final String ACTION_USB_PERMISSION = "com.dolcine.USB_PERMISSION";
    
    private final ReactApplicationContext reactContext;
    private UsbManager usbManager;
    private PendingIntent permissionIntent;
    private Promise permissionPromise;
    
    // HackRF related variables
    private Hackrf hackrf;
    private boolean isTransmitting = false;
    private Thread transmitThread;
    private volatile boolean stopTransmitRequested = false;
    
    private final BroadcastReceiver usbReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            String action = intent.getAction();
            
            if (ACTION_USB_PERMISSION.equals(action)) {
                synchronized (this) {
                    UsbDevice device = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
                    
                    if (intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)) {
                        if (device != null) {
                            String deviceName = device.getDeviceName();
                            String productName = device.getProductName();
                            String manufacturerName = device.getManufacturerName();
                            
                            String deviceInfo = productName != null ? productName : 
                                              (manufacturerName != null ? manufacturerName : deviceName);
                            
                            String response = "Permissions granted successfully. Connected device is " + 
                                            (deviceInfo != null ? deviceInfo : "null");
                            
                            Log.d(TAG, "USB Permission granted for device: " + deviceInfo);
                            
                            if (permissionPromise != null) {
                                permissionPromise.resolve(response);
                                permissionPromise = null;
                            }
                        } else {
                            if (permissionPromise != null) {
                                permissionPromise.resolve("Permissions granted successfully. Connected device is null");
                                permissionPromise = null;
                            }
                        }
                    } else {
                        Log.d(TAG, "USB Permission denied");
                        if (permissionPromise != null) {
                            permissionPromise.reject("PERMISSION_DENIED", "USB permission denied by user");
                            permissionPromise = null;
                        }
                    }
                }
            }
        }
    };
    
    public RF(ReactApplicationContext reactContext) {
        super(reactContext);
        this.reactContext = reactContext;
        this.usbManager = (UsbManager) reactContext.getSystemService(Context.USB_SERVICE);
        
        // Create pending intent for permission request
        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? 
                   PendingIntent.FLAG_IMMUTABLE : PendingIntent.FLAG_UPDATE_CURRENT;
        this.permissionIntent = PendingIntent.getBroadcast(
            reactContext, 
            0, 
            new Intent(ACTION_USB_PERMISSION), 
            flags
        );
        
        // Register USB receiver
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
    
    // HackRF callback methods
    @Override
    public void onHackrfReady(Hackrf hackrf) {
        Log.d(TAG, "HackRF is ready!");
        this.hackrf = hackrf;
    }
    
    @Override
    public void onHackrfError(String message) {
        Log.e(TAG, "Error while opening HackRF: " + message);
        this.hackrf = null;
    }
    
    @ReactMethod
    public void transmitNow(double sampleRate, double frequency, Promise promise) {
        try {
            // Validate input ranges
            if (sampleRate < 1 || sampleRate > 20) {
                promise.reject("INVALID_SAMPLE_RATE", "Sample rate must be between 1 and 20 MHz. Received: " + sampleRate);
                return;
            }
            
            if (frequency < 1 || frequency > 6000) {
                promise.reject("INVALID_FREQUENCY", "Frequency must be between 1 and 6000 MHz. Received: " + frequency);
                return;
            }
            
            // Check if already transmitting
            if (isTransmitting) {
                promise.reject("ALREADY_TRANSMITTING", "Already transmitting. Call stopTransmit first.");
                return;
            }
            
            Log.d(TAG, "transmitNow called with sampleRate: " + sampleRate + " MHz, frequency: " + frequency + " MHz");
            
            // Check if USB host is supported
            if (!reactContext.getPackageManager().hasSystemFeature("android.hardware.usb.host")) {
                promise.reject("USB_NOT_SUPPORTED", "USB host mode is not supported on this device");
                return;
            }
            
            // Get list of connected USB devices
            HashMap<String, UsbDevice> deviceList = usbManager.getDeviceList();
            
            if (deviceList.isEmpty()) {
                promise.reject("NO_DEVICE", "No USB device connected");
                return;
            }
            
            // Get the first USB device
            UsbDevice device = deviceList.values().iterator().next();
            
            if (device == null) {
                promise.reject("NO_DEVICE", "No USB device found");
                return;
            }
            
            // Check if we already have permission
            if (!usbManager.hasPermission(device)) {
                // Request permission
                Log.d(TAG, "Requesting USB permission for device: " + device.getDeviceName());
                this.permissionPromise = promise;
                usbManager.requestPermission(device, permissionIntent);
                promise.reject("PERMISSION_REQUIRED", "USB permission required. Please grant permission and try again.");
                return;
            }
            
            // Initialize HackRF if not already initialized
            if (hackrf == null) {
                Log.d(TAG, "Initializing HackRF...");
                int queueSize = (int)(sampleRate * 1000000 * 2); // Buffer for 1 second
                if (!Hackrf.initHackrf(reactContext, this, queueSize)) {
                    promise.reject("HACKRF_INIT_FAILED", "Failed to initialize HackRF device");
                    return;
                }
                
                // Wait a bit for initialization
                Thread.sleep(1000);
                
                if (hackrf == null) {
                    promise.reject("HACKRF_NOT_READY", "HackRF device not ready after initialization");
                    return;
                }
            }
            
            // Start transmission in a separate thread
            final double finalSampleRate = sampleRate;
            final double finalFrequency = frequency;
            
            stopTransmitRequested = false;
            transmitThread = new Thread(() -> {
                try {
                    transmitCarrierWave(finalSampleRate, finalFrequency);
                } catch (Exception e) {
                    Log.e(TAG, "Error in transmission thread: " + e.getMessage(), e);
                }
            });
            
            transmitThread.start();
            isTransmitting = true;
            
            promise.resolve("Transmission started at " + frequency + " MHz with sample rate " + sampleRate + " MHz");
            
        } catch (Exception e) {
            Log.e(TAG, "Error in transmitNow: " + e.getMessage(), e);
            promise.reject("ERROR", "An error occurred: " + e.getMessage());
        }
    }
    
    @ReactMethod
    public void stopTransmit(Promise promise) {
        try {
            if (!isTransmitting) {
                promise.reject("NOT_TRANSMITTING", "Not currently transmitting");
                return;
            }
            
            Log.d(TAG, "Requesting transmission stop...");
            stopTransmitRequested = true;
            
            // Wait for the transmission thread to finish
            if (transmitThread != null && transmitThread.isAlive()) {
                transmitThread.join(5000); // Wait up to 5 seconds
            }
            
            isTransmitting = false;
            promise.resolve("Transmission stopped successfully");
            
        } catch (Exception e) {
            Log.e(TAG, "Error in stopTransmit: " + e.getMessage(), e);
            promise.reject("ERROR", "An error occurred while stopping transmission: " + e.getMessage());
        }
    }
    
    @Override
    public void onCatalystInstanceDestroy() {
        super.onCatalystInstanceDestroy();
        try {
            reactContext.unregisterReceiver(usbReceiver);
        } catch (Exception e) {
            Log.e(TAG, "Error unregistering receiver: " + e.getMessage());
        }
    }
    
    private void transmitCarrierWave(double sampleRateMHz, double frequencyMHz) {        
        try {
            int sampleRateHz = (int)(sampleRateMHz * 1000000);
            long frequencyHz = (long)(frequencyMHz * 1000000);
            
            Log.d(TAG, "Setting sample rate to " + sampleRateHz + " Sps...");
            hackrf.setSampleRate(sampleRateHz, 1);
            
            Log.d(TAG, "Setting frequency to " + frequencyHz + " Hz...");
            hackrf.setFrequency(frequencyHz);
            
            // Compute and set baseband filter
            int bbFilter = Hackrf.computeBasebandFilterBandwidth((int)(0.75 * sampleRateHz));
            Log.d(TAG, "Setting BB Filter to " + bbFilter + " Hz...");
            hackrf.setBasebandFilterBandwidth(bbFilter);
            
            // Set TX VGA Gain (0-47 dB, using 20 as default)
            Log.d(TAG, "Setting TX VGA Gain to 20...");
            hackrf.setTxVGAGain(20);
            
            // Set amplifier off for safety
            Log.d(TAG, "Setting Amplifier to off...");
            hackrf.setAmp(false);
            
            Log.d(TAG, "Starting transmission...");
            
            // Start TX and get the queue
            ArrayBlockingQueue<byte[]> queue = hackrf.startTX();
            
            int packetSize = hackrf.getPacketSize();
            Log.d(TAG, "Packet size: " + packetSize + " bytes");
            
            // Generate carrier wave samples
            // For a carrier wave, we generate a simple tone
            // IQ samples: I and Q alternate, each is a signed byte (-128 to 127)
            byte[] carrierSamples = new byte[packetSize];
            
            // Generate a simple carrier wave (DC signal - max amplitude)
            for (int i = 0; i < packetSize; i += 2) {
                carrierSamples[i] = 127;     // I (in-phase)
                carrierSamples[i + 1] = 0;   // Q (quadrature)
            }
            
            long packetsTransmitted = 0;
            
            // Transmit continuously until stop is requested
            while (!stopTransmitRequested) {
                // Get a buffer from the pool
                byte[] buffer = hackrf.getBufferFromBufferPool();
                
                if (buffer == null) {
                    buffer = new byte[packetSize];
                }
                
                // Copy carrier wave samples to buffer
                System.arraycopy(carrierSamples, 0, buffer, 0, packetSize);
                
                // Put the buffer in the queue for transmission
                if (!queue.offer(buffer, 1000, TimeUnit.MILLISECONDS)) {
                    Log.w(TAG, "Queue full, skipping packet");
                    hackrf.returnBufferToBufferPool(buffer);
                } else {
                    packetsTransmitted++;
                    if (packetsTransmitted % 1000 == 0) {
                        Log.d(TAG, "Transmitted " + packetsTransmitted + " packets");
                    }
                }
            }
            
            // Stop transmission
            Log.d(TAG, "Stopping transmission... Transmitted " + packetsTransmitted + " packets total");
            hackrf.stop();
            
            Log.d(TAG, String.format("Transmission finished. Average rate: %.1f MB/s", 
                    hackrf.getAverageTransceiveRate() / 1000000.0));
            
        } catch (HackrfUsbException e) {
            Log.e(TAG, "HackRF USB error: " + e.getMessage(), e);
        } catch (InterruptedException e) {
            Log.e(TAG, "Transmission interrupted: " + e.getMessage(), e);
        } catch (Exception e) {
            Log.e(TAG, "Error in transmitCarrierWave: " + e.getMessage(), e);
        } finally {
            isTransmitting = false;
        }
    }
}
