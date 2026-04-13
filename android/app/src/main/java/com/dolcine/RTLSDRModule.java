package com.dolcine;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbEndpoint;
import android.hardware.usb.UsbInterface;
import android.hardware.usb.UsbManager;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.modules.core.DeviceEventManagerModule;

import java.util.HashMap;
import java.util.Map;

public class RTLSDRModule extends ReactContextBaseJavaModule {
    private static final String TAG = "RTLSDRModule";
    private static final String ACTION_USB_PERMISSION = "com.dolcine.USB_PERMISSION";
    
    // RTL-SDR USB control transfer constants
    private static final int VENDOR_ID_REALTEK = 0x0BDA;
    private static final int PRODUCT_ID_RTL2832 = 0x2832;
    private static final int PRODUCT_ID_RTL2838 = 0x2838;
    private static final int PRODUCT_ID_RTL2839 = 0x2839;
    
    // USB control transfer types
    private static final int USB_REQUEST_TYPE_IN = 0xC0;    // Device to Host, Vendor, Device
    private static final int USB_REQUEST_TYPE_OUT = 0x40;   // Host to Device, Vendor, Device
    
    // RTL-SDR register addresses
    private static final int RTL2832_ADDR_TUNER = 0x1400;
    private static final int RTL_DEMOD_READ_REG = 0x00;
    private static final int RTL_DEMOD_WRITE_REG = 0x10;
    private static final int RTL_USB_SIDEBAND = 0x13;
    private static final int RTL_SET_FREQ = 0x04;
    
    // Tuner I2C addresses
    private static final int E4K_TUNER_I2C = 0xC0;
    private static final int FC0012_TUNER_I2C = 0xC6;
    private static final int FC2580_TUNER_I2C = 0x56;
    private static final int R820T_TUNER_I2C = 0xA0;

    private UsbManager usbManager;
    private UsbDeviceConnection usbConnection;
    private UsbDevice currentDevice;
    private Context context;
    private SimpleLogger logger;
    private int currentFrequency = 100000000; // Default 100 MHz
    private int currentSampleRate = 2048000;  // Default 2.048 MHz
    private int currentGain = -1;              // Auto gain
    
    private boolean isReceiving = false;
    private long sampleCount = 0;
    private int lastBytesRead = 0;

    private final BroadcastReceiver usbReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            String action = intent.getAction();

            if (ACTION_USB_PERMISSION.equals(action)) {
                synchronized (this) {
                    UsbDevice device;
                    if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU) {
                        device = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE, UsbDevice.class);
                    } else {
                        device = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
                    }
                    
                    if (intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)) {
                        logger.log("[PERMISSION] USB permission GRANTED for: " + (device != null ? device.getDeviceName() : "unknown"));
                        onDevicePermissionGranted(device);
                    } else {
                        logger.log("[PERMISSION] Permission DENIED for device: " + (device != null ? device.getDeviceName() : "unknown"));
                        if (device != null) {
                            sendEvent("onPermissionDenied", device.getDeviceName());
                        }
                    }
                }
            } else if (UsbManager.ACTION_USB_DEVICE_ATTACHED.equals(action)) {
                UsbDevice device;
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU) {
                    device = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE, UsbDevice.class);
                } else {
                    device = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
                }
                
                if (device != null) {
                    logger.log("USB Device attached: " + device.getDeviceName());
                    sendEvent("onDeviceAttached", device.getDeviceName());
                }
            } else if (UsbManager.ACTION_USB_DEVICE_DETACHED.equals(action)) {
                UsbDevice device;
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU) {
                    device = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE, UsbDevice.class);
                } else {
                    device = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
                }
                
                if (device != null) {
                    logger.log("USB Device detached: " + device.getDeviceName());
                    sendEvent("onDeviceDetached", device.getDeviceName());
                }
            }
        }
    };

    public RTLSDRModule(ReactApplicationContext reactContext) {
        super(reactContext);
        this.context = reactContext;
        this.usbManager = (UsbManager) reactContext.getSystemService(Context.USB_SERVICE);
        this.logger = new SimpleLogger(reactContext);
        registerUSBReceiver();
    }

    @Override
    public String getName() {
        return "RTLSDRModule";
    }

    private void registerUSBReceiver() {
        IntentFilter intentFilter = new IntentFilter();
        intentFilter.addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED);
        intentFilter.addAction(UsbManager.ACTION_USB_DEVICE_DETACHED);
        intentFilter.addAction(ACTION_USB_PERMISSION);

        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU) {
            context.registerReceiver(usbReceiver, intentFilter, Context.RECEIVER_EXPORTED);
        } else {
            context.registerReceiver(usbReceiver, intentFilter);
        }
    }

    @ReactMethod
    public void scanDevices(Promise promise) {
        try {
            WritableArray devices = Arguments.createArray();
            
            if (usbManager == null) {
                promise.reject("ERROR", "USB Manager not available");
                return;
            }

            HashMap<String, UsbDevice> connectedDevices = usbManager.getDeviceList();
            
            for (UsbDevice device : connectedDevices.values()) {
                if (isRTLSDRDevice(device)) {
                    WritableMap deviceInfo = createDeviceMap(device);
                    devices.pushMap(deviceInfo);
                    logger.log("Found RTL-SDR device: " + device.getDeviceName());
                    
                    if (!usbManager.hasPermission(device)) {
                        logger.log("[SCAN] Requesting USB permission for: " + device.getDeviceName());
                        PendingIntent permissionIntent = PendingIntent.getBroadcast(
                            context,
                            device.getDeviceId(), // Use device ID as request code
                            new Intent(ACTION_USB_PERMISSION),
                            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
                        );
                        usbManager.requestPermission(device, permissionIntent);
                    } else {
                        logger.log("[SCAN] Device already has permission: " + device.getDeviceName());
                    }
                }
            }

            promise.resolve(devices);
        } catch (Exception e) {
            logger.log("ERROR: Error scanning devices: " + e.getMessage());
            promise.reject("SCAN_ERROR", e.getMessage());
        }
    }

    @ReactMethod
    public void connectDevice(String deviceName, Promise promise) {
        try {
            if (usbManager == null) {
                promise.reject("ERROR", "USB Manager not available");
                return;
            }

            HashMap<String, UsbDevice> connectedDevices = usbManager.getDeviceList();
            UsbDevice device = connectedDevices.get(deviceName);

            if (device == null) {
                promise.reject("DEVICE_NOT_FOUND", "Device not found: " + deviceName);
                return;
            }

            logger.log("[CRITICAL #1] Connecting to device: " + deviceName);
            logger.log("   VendorID: 0x" + Integer.toHexString(device.getVendorId()));
            logger.log("   ProductID: 0x" + Integer.toHexString(device.getProductId()));

            if (!usbManager.hasPermission(device)) {
                logger.log("[CRITICAL #1] Device has NO permission yet");
                logger.log("   Requesting USB permission from user...");
                
                PendingIntent permissionIntent = PendingIntent.getBroadcast(
                    context, 
                    device.getDeviceId(),
                    new Intent(ACTION_USB_PERMISSION), 
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
                );
                usbManager.requestPermission(device, permissionIntent);
                promise.resolve("PERMISSION_REQUESTED");
            } else {
                logger.log("[CRITICAL #1] Device already has permission - opening directly");
                openDevice(device, promise);
            }
        } catch (Exception e) {
            logger.log("ERROR: [CRITICAL #1] Error connecting device: " + e.getMessage());
            promise.reject("CONNECT_ERROR", e.getMessage());
        }
    }

    private void onDevicePermissionGranted(UsbDevice device) {
        try {
            openDevice(device, null);
            sendEvent("onDeviceConnected", createDeviceMap(device));
        } catch (Exception e) {
            logger.log("ERROR: Error opening device: " + e.getMessage());
        }
    }

    private void openDevice(UsbDevice device, Promise promise) {
        try {
            currentDevice = device;
            usbConnection = usbManager.openDevice(device);

            if (usbConnection != null) {
                logger.log("[CRITICAL #1] Device opened successfully: " + device.getDeviceName());
                logger.log("   USB VendorID: 0x" + Integer.toHexString(device.getVendorId()));
                logger.log("   USB ProductID: 0x" + Integer.toHexString(device.getProductId()));
                
                logger.log("[CRITICAL #2] Attempting to claim interface...");
                if (device.getInterfaceCount() > 0) {
                    try {
                        UsbInterface usbInterface = device.getInterface(0);
                        boolean claimResult = usbConnection.claimInterface(usbInterface, true);
                        
                        if (claimResult) {
                            logger.log("[CRITICAL #2] Interface 0 claimed successfully");
                            logger.log("   Interface endpoints: " + usbInterface.getEndpointCount());
                            
                            // Log endpoint info for bulk transfers
                            for (int i = 0; i < usbInterface.getEndpointCount(); i++) {
                                UsbEndpoint ep = usbInterface.getEndpoint(i);
                                logger.log("   Endpoint " + i + ": addr=0x" + 
                                    Integer.toHexString(ep.getAddress()) + 
                                    " type=" + ep.getType() + 
                                    " maxPacket=" + ep.getMaxPacketSize());
                            }
                        } else {
                            logger.log("ERROR: [CRITICAL #2] Failed to claim interface 0");
                        }
                    } catch (Exception claimError) {
                        logger.log("ERROR: [CRITICAL #2] Interface claim threw exception: " + claimError.getMessage());
                        claimError.printStackTrace();
                    }
                } else {
                    logger.log("ERROR: [CRITICAL #2] No interfaces available on device");
                }

                if (promise != null) {
                    promise.resolve("Device connected");
                }
                sendEvent("onDeviceOpened", createDeviceMap(device));
            } else {
                String error = "Failed to open device";
                logger.log("ERROR: [CRITICAL #1] " + error);
                if (promise != null) {
                    promise.reject("OPEN_ERROR", error);
                }
            }
        } catch (SecurityException se) {
            logger.log("ERROR: [CRITICAL #1] SecurityException (permission denied): " + se.getMessage());
            if (promise != null) {
                promise.reject("OPEN_ERROR", "Permission denied: " + se.getMessage());
            }
        } catch (Exception e) {
            logger.log("ERROR: [CRITICAL #1] Error in openDevice: " + e.getMessage());
            if (promise != null) {
                promise.reject("OPEN_ERROR", e.getMessage());
            }
        }
    }

    @ReactMethod
    public void setFrequency(double frequency, Promise promise) {
        try {
            if (usbConnection == null) {
                promise.reject("ERROR", "Device not connected");
                return;
            }

            currentFrequency = (int) frequency;
            
            if (currentFrequency >= 24000000 && currentFrequency <= 1700000000) {
                // Send actual frequency command to RTL-SDR device
                boolean success = rtlSdrSetFrequency(currentFrequency);
                
                if (success) {
                    logger.log("Frequency successfully set to: " + (currentFrequency / 1e6) + " MHz");
                    promise.resolve("Frequency set to " + currentFrequency);
                } else {
                    logger.log("Failed to set frequency on device");
                    promise.reject("USB_ERROR", "Failed to set frequency on RTL-SDR device");
                }
            } else {
                promise.reject("INVALID_FREQ", "Frequency out of range (24 MHz - 1.7 GHz)");
            }
        } catch (Exception e) {
            logger.log("ERROR: Error setting frequency: " + e.getMessage());
            promise.reject("FREQ_ERROR", e.getMessage());
        }
    }

    @ReactMethod
    public void setSampleRate(double sampleRate, Promise promise) {
        try {
            if (usbConnection == null) {
                promise.reject("ERROR", "Device not connected");
                return;
            }

            currentSampleRate = (int) sampleRate;
            
            // Send actual sample rate command to RTL-SDR device
            boolean success = rtlSdrSetSampleRate(currentSampleRate);
            
            if (success) {
                logger.log("Sample rate successfully set to: " + (currentSampleRate / 1e6) + " MHz");
                promise.resolve("Sample rate set to " + currentSampleRate);
            } else {
                logger.log("Failed to set sample rate on device");
                promise.reject("USB_ERROR", "Failed to set sample rate on RTL-SDR device");
            }
        } catch (Exception e) {
            logger.log("ERROR: Error setting sample rate: " + e.getMessage());
            promise.reject("SAMPLE_RATE_ERROR", e.getMessage());
        }
    }

    @ReactMethod
    public void setGain(int gain, Promise promise) {
        try {
            if (usbConnection == null) {
                promise.reject("ERROR", "Device not connected");
                return;
            }

            currentGain = gain;
            
            // Send actual gain command to RTL-SDR device
            boolean success = rtlSdrSetGain(gain);
            
            if (success) {
                if (gain == -1) {
                    logger.log("Gain set to auto");
                } else {
                    logger.log("Gain set to: " + gain);
                }
                promise.resolve("Gain set");
            } else {
                logger.log("Failed to set gain on device");
                promise.reject("USB_ERROR", "Failed to set gain on RTL-SDR device");
            }
        } catch (Exception e) {
            logger.log("ERROR: Error setting gain: " + e.getMessage());
            promise.reject("GAIN_ERROR", e.getMessage());
        }
    }

    private boolean rtlSdrSetFrequency(int frequency) {
        try {
    
            byte[] freqBuffer = new byte[4];
            freqBuffer[0] = (byte) (frequency & 0xFF);
            freqBuffer[1] = (byte) ((frequency >> 8) & 0xFF);
            freqBuffer[2] = (byte) ((frequency >> 16) & 0xFF);
            freqBuffer[3] = (byte) ((frequency >> 24) & 0xFF);
            
            int result = usbConnection.controlTransfer(
                USB_REQUEST_TYPE_OUT,      // direction: Host to Device
                RTL_SET_FREQ,              // request: Set Frequency
                0,                         // value
                0,                         // index
                freqBuffer,                // data
                freqBuffer.length,         // length
                5000                       // timeout (5 seconds)
            );
            
            if (result == freqBuffer.length) {
                logger.log("[CRITICAL #3] USB Control Transfer SUCCESS - Frequency command sent");
                return true;
            } else if (result < 0) {
                logger.log("ERROR: USB control transfer failed with error code: " + result);
                return false;
            } else {
                logger.log("WARNING: Partial USB control transfer - sent " + result + " bytes of " + freqBuffer.length);
                return result > 0; // Success if anything was written
            }
        } catch (Exception e) {
            logger.log("ERROR: Exception in rtlSdrSetFrequency: " + e.getMessage());
            return false;
        }
    }

    private boolean rtlSdrSetSampleRate(int sampleRate) {
        try {
            
            byte[] rateBuffer = new byte[4];
            rateBuffer[0] = (byte) (sampleRate & 0xFF);
            rateBuffer[1] = (byte) ((sampleRate >> 8) & 0xFF);
            rateBuffer[2] = (byte) ((sampleRate >> 16) & 0xFF);
            rateBuffer[3] = (byte) ((sampleRate >> 24) & 0xFF);
            
            // Send via USB control transfer (using custom request code 0x03 for sample rate)
            int result = usbConnection.controlTransfer(
                USB_REQUEST_TYPE_OUT,
                0x03,                      // Sample rate request
                0,
                0,
                rateBuffer,
                rateBuffer.length,
                5000
            );
            
            return result == rateBuffer.length;
        } catch (Exception e) {
            logger.log("ERROR: Exception in rtlSdrSetSampleRate: " + e.getMessage());
            return false;
        }
    }

    private boolean rtlSdrSetGain(int gain) {
        try {
            // Gain command: -1 = auto, 0-49 = manual gain values
            byte[] gainBuffer = new byte[4];
            
            if (gain == -1) {
                // Auto gain
                gainBuffer[0] = 1;
                gainBuffer[1] = 0;
                gainBuffer[2] = 0;
                gainBuffer[3] = 0;
            } else {
                // Manual gain (0-49)
                gainBuffer[0] = 0;
                gainBuffer[1] = (byte) (gain & 0xFF);
                gainBuffer[2] = (byte) ((gain >> 8) & 0xFF);
                gainBuffer[3] = 0;
            }
            
            int result = usbConnection.controlTransfer(
                USB_REQUEST_TYPE_OUT,
                0x05,                      // Gain request
                0,
                0,
                gainBuffer,
                gainBuffer.length,
                5000
            );
            
            return result == gainBuffer.length;
        } catch (Exception e) {
            logger.log("ERROR: Exception in rtlSdrSetGain: " + e.getMessage());
            return false;
        }
    }

    
    @ReactMethod
    public void startReceiving(Promise promise) {
        try {
            if (usbConnection == null) {
                promise.reject("ERROR", "Device not connected");
                return;
            }

            if (currentDevice == null || currentDevice.getInterfaceCount() == 0) {
                promise.reject("ERROR", "Device interface not available");
                return;
            }

            logger.log("[CRITICAL #3] Starting bulk transfer streaming...");
            
            UsbInterface iface = currentDevice.getInterface(0);
            UsbEndpoint inEndpoint = null;
            
            // Find bulk IN endpoint
            for (int i = 0; i < iface.getEndpointCount(); i++) {
                UsbEndpoint ep = iface.getEndpoint(i);
                if (ep.getDirection() == UsbConstants.USB_DIR_IN && 
                    ep.getType() == UsbConstants.USB_ENDPOINT_XFER_BULK) {
                    inEndpoint = ep;
                    logger.log("   Found bulk IN endpoint: 0x" + Integer.toHexString(ep.getAddress()));
                    break;
                }
            }

            if (inEndpoint == null) {
                logger.log("ERROR: [CRITICAL #3] No bulk IN endpoint found");
                promise.reject("TRANSFER_ERROR", "No bulk IN endpoint available");
                return;
            }

            // Make final copy for use in inner class
            final UsbEndpoint finalInEndpoint = inEndpoint;

            // Start async bulk transfer thread
            isReceiving = true;
            sampleCount = 0;
            
            Thread receiveThread = new Thread() {
                @Override
                public void run() {
                    try {
                        byte[] buffer = new byte[16384]; // RTL-SDR typical buffer
                        int timeout = 5000; // 5 second timeout
                        
                        while (isReceiving) {
                            try {
                                logger.log("[CRITICAL #3] Waiting for bulk data...");
                                
                                lastBytesRead = usbConnection.bulkTransfer(finalInEndpoint, buffer, buffer.length, timeout);
                                
                                if (lastBytesRead > 0) {
                                    logger.log("[CRITICAL #3] SUCCESS! Received " + lastBytesRead + " bytes of IQ data");
                                    
                                    // Update sample count
                                    sampleCount += lastBytesRead / 2; // IQ = 2 bytes per sample
                                    
                                    if (sampleCount % (16384 * 10) == 0) {
                                        logger.log("📊 Sample counter: " + sampleCount + " samples");
                                        WritableMap event = Arguments.createMap();
                                        event.putInt("sampleCount", (int) sampleCount);
                                        sendEvent("onSamplesReceived", event);
                                    }
                                } else if (lastBytesRead == 0) {
                                    logger.log("WARNING: [CRITICAL #3] Zero bytes received (timeout or no data)");
                                } else {
                                    logger.log("ERROR: [CRITICAL #3] Bulk transfer error: " + lastBytesRead);
                                    isReceiving = false;
                                }
                            } catch (Exception transferError) {
                                logger.log("ERROR: [CRITICAL #3] Bulk transfer exception: " + transferError.getMessage());
                                isReceiving = false;
                            }
                        }
                    } catch (Exception threadError) {
                        logger.log("ERROR: [CRITICAL #3] Receive thread error: " + threadError.getMessage());
                        isReceiving = false;
                    }
                }
            };
            
            receiveThread.start();

            logger.log("[CRITICAL #3] Bulk transfer thread started");
            sendEvent("onReceivingStarted", Arguments.createMap());
            promise.resolve("Reception started");
            
        } catch (Exception e) {
            logger.log("ERROR:[CRITICAL #3] Error starting reception: " + e.getMessage());
            promise.reject("RECEIVE_ERROR", e.getMessage());
        }
    }


    @ReactMethod
    public void stopReceiving(Promise promise) {
        try {
            logger.log("Stopping signal reception");
            isReceiving = false;
            
            // Wait briefly for thread to finish
            Thread.sleep(100);
            
            logger.log(" Reception stopped (total samples: " + sampleCount + ")");
            sendEvent("onReceivingStopped", Arguments.createMap());
            promise.resolve("Reception stopped");
        } catch (Exception e) {
            logger.log("ERROR: Error stopping reception: " + e.getMessage());
            promise.reject("STOP_ERROR", e.getMessage());
        }
    }

    @ReactMethod
    public void disconnect(Promise promise) {
        try {
            if (usbConnection != null) {
                if (currentDevice != null && currentDevice.getInterfaceCount() > 0) {
                    usbConnection.releaseInterface(currentDevice.getInterface(0));
                }
                usbConnection.close();
                usbConnection = null;
                currentDevice = null;
                logger.log("Device disconnected");
            }
            promise.resolve("Disconnected");
        } catch (Exception e) {
            logger.log("ERROR: Error disconnecting: " + e.getMessage());
            promise.reject("DISCONNECT_ERROR", e.getMessage());
        }
    }

    @ReactMethod
    public void getDeviceInfo(Promise promise) {
        try {
            if (currentDevice == null) {
                promise.reject("ERROR", "No device connected");
                return;
            }

            WritableMap info = createDeviceMap(currentDevice);
            info.putInt("frequency", currentFrequency);
            info.putInt("sampleRate", currentSampleRate);
            info.putInt("gain", currentGain);

            promise.resolve(info);
        } catch (Exception e) {
            logger.log("ERROR: Error getting device info: " + e.getMessage());
            promise.reject("INFO_ERROR", e.getMessage());
        }
    }

    private boolean isRTLSDRDevice(UsbDevice device) {
        // Common RTL-SDR vendor and product IDs
        int vendorId = device.getVendorId();
        int productId = device.getProductId();

        // Realtek Semiconductor Corp. (RTL-SDR)
        if (vendorId == 0x0BDA) {
            // RTL2832U, RTL2838UHIRF
            if (productId == 0x2832 || productId == 0x2838) {
                return true;
            }
        }

        // Alternative RTL-SDR IDs
        if ((vendorId == 0x0BDA && productId == 0x2832) || // Generic RTL2832U with 3.57545MUSBXO
            (vendorId == 0x0BDA && productId == 0x2838) || // E4000 tuner
            (vendorId == 0x0BDA && productId == 0x2839)    // R820T tuner
        ) {
            return true;
        }

        return false;
    }

    private WritableMap createDeviceMap(UsbDevice device) {
        WritableMap deviceMap = Arguments.createMap();
        deviceMap.putString("name", device.getDeviceName());
        deviceMap.putInt("vendorId", device.getVendorId());
        deviceMap.putInt("productId", device.getProductId());
        deviceMap.putString("manufacturerName", device.getManufacturerName());
        deviceMap.putString("productName", device.getProductName());
        deviceMap.putString("serialNumber", device.getSerialNumber());
        deviceMap.putInt("deviceClass", device.getDeviceClass());
        deviceMap.putInt("deviceSubclass", device.getDeviceSubclass());
        return deviceMap;
    }

    private void sendEvent(String eventName, Object params) {
        getReactApplicationContext()
            .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
            .emit(eventName, params);
    }
}
