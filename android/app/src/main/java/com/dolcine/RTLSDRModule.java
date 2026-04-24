package com.dolcine;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbManager;
import android.os.Build;

import androidx.annotation.NonNull;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.modules.core.DeviceEventManagerModule;

import java.util.Collection;
import java.util.Locale;
import java.util.Map;

public class RTLSDRModule extends ReactContextBaseJavaModule {
	private static final String TAG = "RTLSDRModule";
	private static final String ACTION_USB_PERMISSION = "com.dolcine.USB_PERMISSION";
	private static final int DEFAULT_CENTER_FREQ_HZ = 100_000_000;
	private static final int DEFAULT_SAMPLE_RATE_HZ = 2_048_000;
	private static final int DEFAULT_BUFFER_SIZE = 16_384;
	private static final int DEFAULT_RING_SLOTS = 64;
	private static final int[] RTL_SDR_VENDOR_IDS = new int[]{0x0BDA, 0x0CCD, 0x15F4, 0x1B80, 0x185B};
	private static final String ACTION_CONNECT = "connect";
	private static final String ACTION_START = "start";

	private static final boolean NATIVE_LIBS_READY;
	private static final String NATIVE_LIBS_STATUS;

	static {
		boolean libsReady = true;
		StringBuilder statusBuilder = new StringBuilder();

		try {
			System.loadLibrary("rtlsdr");
			statusBuilder.append("Loaded native library: rtlsdr");
		} catch (UnsatisfiedLinkError e) {
			libsReady = false;
			statusBuilder.append("Failed to load native library: rtlsdr - ").append(e.getMessage());
		}

		statusBuilder.append(" | ");

		try {
			System.loadLibrary("rtl_sdr_jni");
			statusBuilder.append("Loaded native library: rtl_sdr_jni");
		} catch (UnsatisfiedLinkError e) {
			libsReady = false;
			statusBuilder.append("Failed to load native library: rtl_sdr_jni - ").append(e.getMessage());
		}

		NATIVE_LIBS_READY = libsReady;
		NATIVE_LIBS_STATUS = statusBuilder.toString();
	}

	public native int open(int index);
	public native int openWithFd(int fd);
	public native int setFreq(int freq);
	public native int setSampleRateNative(int rate);
	public native int setGainNative(int gain);
	public native int[] getSupportedGainsNative();
	public native int setAgcModeNative(int enabled);
	public native int resetBufferNative();
	public native int startAsyncReadNative(int slotCount, int slotSize);
	public native int stopAsyncReadNative();
	public native int readAsyncChunkNative(byte[] buffer);
	public native int getDroppedBufferCountNative();
	public native void close();

	private final ReactApplicationContext reactContext;
	private final UsbManager usbManager;
	private final SimpleLogger logger;
	private Promise pendingPermissionPromise;
	private String pendingPermissionAction;
	private UsbDevice pendingPermissionDevice;
	private UsbDevice currentDevice;
	private UsbDeviceConnection currentConnection;
	private volatile boolean isReceiving;
	private Thread rxThread;
	private int activeFrequencyHz = DEFAULT_CENTER_FREQ_HZ;
	private int activeSampleRateHz = DEFAULT_SAMPLE_RATE_HZ;

	private final BroadcastReceiver permissionReceiver = new BroadcastReceiver() {
		@Override
		public void onReceive(Context context, Intent intent) {
			if (intent == null) {
				logger.log("WARN " + TAG + ": permissionReceiver invoked with null intent");
				return;
			}

			String action = intent.getAction();
			if (UsbManager.ACTION_USB_DEVICE_DETACHED.equals(action)) {
				UsbDevice detached = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
				handleUsbDetached(detached);
				return;
			}

			if (UsbManager.ACTION_USB_DEVICE_ATTACHED.equals(action)) {
				UsbDevice attached = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
				if (attached != null) {
					logger.log("INFO " + TAG + ": USB device attached: " + describeDevice(attached));
					emitEvent("onDeviceAttached", createDeviceMap(attached));
				}
				return;
			}

			if (!ACTION_USB_PERMISSION.equals(action)) {
				return;
			}

			UsbDevice device = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
			boolean granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false);

			Promise promise = pendingPermissionPromise;
			String pendingAction = pendingPermissionAction;
			UsbDevice fallbackDevice = pendingPermissionDevice;
			pendingPermissionPromise = null;
			pendingPermissionAction = null;
			pendingPermissionDevice = null;

			if (promise == null) {
				logger.log("WARN " + TAG + ": USB permission result received but no pending promise exists");
				return;
			}

			if (!granted) {
				logger.log("WARN " + TAG + ": USB permission denied by user");
				emitEvent("onPermissionDenied", createDeviceMap(device));
				promise.reject("USB_PERMISSION_DENIED", "User denied USB permission for RTL-SDR device.");
				return;
			}

			UsbDevice target = device != null ? device : fallbackDevice;
			if (target == null) {
				logger.log("ERROR " + TAG + ": USB permission granted but no device reference is available");
				promise.reject("USB_DEVICE_MISSING", "Permission granted, but USB device was not available.");
				return;
			}

			logger.log("INFO " + TAG + ": USB permission granted for device: " + describeDevice(target));
			if (ACTION_CONNECT.equals(pendingAction)) {
				connectToDevice(target, promise);
				return;
			}

			if (ACTION_START.equals(pendingAction)) {
				startReceivingAfterPermission(target, promise);
				return;
			}

			promise.reject("USB_PERMISSION_ACTION_MISSING", "Permission granted, but action context was missing.");
		}
	};

	public RTLSDRModule(ReactApplicationContext reactContext) {
		super(reactContext);
		this.reactContext = reactContext;
		this.logger = new SimpleLogger(reactContext);
		this.usbManager = (UsbManager) reactContext.getSystemService(Context.USB_SERVICE);

		IntentFilter filter = new IntentFilter(ACTION_USB_PERMISSION);
		filter.addAction(UsbManager.ACTION_USB_DEVICE_DETACHED);
		filter.addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED);
		if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
			reactContext.registerReceiver(permissionReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
		} else {
			reactContext.registerReceiver(permissionReceiver, filter);
		}
		logger.log("INFO " + TAG + ": " + NATIVE_LIBS_STATUS);
		logger.log("INFO " + TAG + ": RTLSDRModule initialized and USB permission receiver registered");
	}

	@NonNull
	@Override
	public String getName() {
		return "RTLSDRModule";
	}

	@ReactMethod
	public void scanDevices(Promise promise) {
		if (usbManager == null) {
			promise.reject("USB_MANAGER_UNAVAILABLE", "Android USB host service is unavailable.");
			return;
		}

		WritableArray devices = Arguments.createArray();
		for (UsbDevice device : usbManager.getDeviceList().values()) {
			logger.log("INFO " + TAG + ": USB device found during scan: " + describeDevice(device));
			if (isLikelyRtlSdr(device)) {
				devices.pushMap(createDeviceMap(device));
			}
		}

		promise.resolve(devices);
	}

	@ReactMethod
	public void connectDevice(String deviceName, Promise promise) {
		if (!NATIVE_LIBS_READY) {
			promise.reject("NATIVE_LIBS_NOT_READY", "RTL-SDR native libraries failed to load.");
			return;
		}
		if (usbManager == null) {
			promise.reject("USB_MANAGER_UNAVAILABLE", "Android USB host service is unavailable.");
			return;
		}

		UsbDevice device = findDeviceByNameOrFallback(deviceName);
		if (device == null) {
			logger.log("WARN " + TAG + ": connectDevice could not find requested device: " + deviceName);
			promise.reject("USB_DEVICE_NOT_FOUND", "Requested RTL-SDR device is not connected.");
			return;
		}

		logger.log("INFO " + TAG + ": connectDevice target: " + describeDevice(device));
		if (!usbManager.hasPermission(device)) {
			requestUsbPermission(device, promise, ACTION_CONNECT);
			return;
		}

		connectToDevice(device, promise);
	}

	@ReactMethod
	public void start(Promise promise) {
		startReceiving(promise);
	}

	@ReactMethod
	public void setFrequency(int frequency, Promise promise) {
		if (!isDeviceOpen()) {
			promise.reject("RTL_SDR_NOT_CONNECTED", "RTL-SDR is not connected.");
			return;
		}

		int result = setFreq(frequency);
		logger.log("INFO " + TAG + ": setFrequency(" + frequency + ") result=" + result);
		if (result != 0) {
			promise.reject("RTL_SDR_FREQ_FAILED", "Failed setting frequency. Code=" + result);
			return;
		}

		activeFrequencyHz = frequency;
		promise.resolve(true);
	}

	@ReactMethod
	public void setSampleRate(int sampleRate, Promise promise) {
		if (!isDeviceOpen()) {
			promise.reject("RTL_SDR_NOT_CONNECTED", "RTL-SDR is not connected.");
			return;
		}

		int result = setSampleRateNative(sampleRate);
		logger.log("INFO " + TAG + ": setSampleRate(" + sampleRate + ") result=" + result);
		if (result != 0) {
			promise.reject("RTL_SDR_RATE_FAILED", "Failed setting sample rate. Code=" + result);
			return;
		}

		activeSampleRateHz = sampleRate;
		promise.resolve(true);
	}

	@ReactMethod
	public void setGain(int gain, Promise promise) {
		if (!isDeviceOpen()) {
			promise.reject("RTL_SDR_NOT_CONNECTED", "RTL-SDR is not connected.");
			return;
		}

		int result = setGainNative(gain);
		logger.log("INFO " + TAG + ": setGain(" + gain + ") result=" + result);
		if (result != 0) {
			promise.reject("RTL_SDR_GAIN_FAILED", "Failed setting gain. Code=" + result);
			return;
		}

		promise.resolve(true);
	}

	@ReactMethod
	public void getSupportedGains(Promise promise) {
		if (!isDeviceOpen()) {
			promise.reject("RTL_SDR_NOT_CONNECTED", "RTL-SDR is not connected.");
			return;
		}

		int[] gains = getSupportedGainsNative();
		WritableArray out = Arguments.createArray();
		if (gains != null) {
			for (int gain : gains) {
				out.pushInt(gain);
			}
		}

		promise.resolve(out);
	}

	@ReactMethod
	public void startReceiving(Promise promise) {
		if (!NATIVE_LIBS_READY) {
			logger.log("ERROR " + TAG + ": Native libraries are not loaded; cannot start RTL-SDR");
			promise.reject("NATIVE_LIBS_NOT_READY", "RTL-SDR native libraries failed to load.");
			return;
		}

		if (usbManager == null) {
			logger.log("ERROR " + TAG + ": UsbManager is null; device USB host service unavailable");
			promise.reject("USB_MANAGER_UNAVAILABLE", "Android USB host service is unavailable.");
			return;
		}

		if (isReceiving) {
			logger.log("INFO " + TAG + ": startReceiving called while stream already running");
			promise.resolve(true);
			return;
		}

		UsbDevice device = currentDevice != null ? currentDevice : findRtlSdrDevice();
		if (device == null) {
			logger.log("WARN " + TAG + ": No RTL-SDR USB device detected");
			promise.reject("USB_DEVICE_NOT_FOUND", "No RTL-SDR device is connected.");
			return;
		}

		logger.log("INFO " + TAG + ": startReceiving target: " + describeDevice(device));

		if (!usbManager.hasPermission(device)) {
			requestUsbPermission(device, promise, ACTION_START);
			return;
		}

		startReceivingAfterPermission(device, promise);
	}

	@ReactMethod
	public void stop(Promise promise) {
		stopReceiving(promise);
	}

	@ReactMethod
	public void stopReceiving(Promise promise) {
		try {
			isReceiving = false;
			int stopResult = stopAsyncReadNative();
			logger.log("INFO " + TAG + ": stopAsyncReadNative result=" + stopResult);
			joinRxThread();
			emitEvent("onReceivingStopped", null);
			logger.log("INFO " + TAG + ": RTL-SDR receiving stopped");
			promise.resolve(true);
		} catch (Exception e) {
			logger.log("ERROR " + TAG + ": Error while stopping RTL-SDR - " + e.getMessage());
			promise.reject("RTL_SDR_STOP_ERROR", "Failed to stop RTL-SDR reception.", e);
		}
	}

	@ReactMethod
	public void disconnect(Promise promise) {
		try {
			isReceiving = false;
			joinRxThread();
			closeNativeAndUsb();
			emitEvent("onDeviceDetached", createDeviceMap(currentDevice));
			currentDevice = null;
			logger.log("INFO " + TAG + ": RTL-SDR disconnected");
			promise.resolve(true);
		} catch (Exception e) {
			logger.log("ERROR " + TAG + ": disconnect failed - " + e.getMessage());
			promise.reject("RTL_SDR_DISCONNECT_FAILED", "Failed to disconnect RTL-SDR.", e);
		}
	}

	@ReactMethod
	public void getDeviceInfo(Promise promise) {
		WritableMap info = Arguments.createMap();
		info.putBoolean("nativeLibsReady", NATIVE_LIBS_READY);
		info.putString("nativeLibsStatus", NATIVE_LIBS_STATUS);
		info.putBoolean("isConnected", isDeviceOpen());
		info.putBoolean("isReceiving", isReceiving);
		info.putInt("frequency", activeFrequencyHz);
		info.putInt("sampleRate", activeSampleRateHz);
		if (currentDevice != null) {
			info.putMap("device", createDeviceMap(currentDevice));
		}
		promise.resolve(info);
	}

	@Override
	public void invalidate() {
		super.invalidate();
		try {
			isReceiving = false;
			joinRxThread();
			closeNativeAndUsb();
			reactContext.unregisterReceiver(permissionReceiver);
			logger.log("INFO " + TAG + ": USB permission receiver unregistered");
		} catch (IllegalArgumentException e) {
			logger.log("WARN " + TAG + ": Receiver was already unregistered: " + e.getMessage());
		}
	}

	private void requestUsbPermission(UsbDevice device, Promise promise, String action) {
		logger.log("INFO " + TAG + ": Requesting USB permission for action=" + action + " device=" + describeDevice(device));
		pendingPermissionPromise = promise;
		pendingPermissionAction = action;
		pendingPermissionDevice = device;

		PendingIntent permissionIntent = PendingIntent.getBroadcast(
				reactContext,
				0,
				new Intent(ACTION_USB_PERMISSION),
				PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
		);

		usbManager.requestPermission(device, permissionIntent);
	}

	private void connectToDevice(UsbDevice device, Promise promise) {
		closeNativeAndUsb();

		UsbDeviceConnection connection = usbManager.openDevice(device);
		if (connection == null) {
			logger.log("ERROR " + TAG + ": UsbManager.openDevice returned null for " + describeDevice(device));
			promise.reject("USB_OPEN_FAILED", "Failed to open USB device connection.");
			return;
		}

		int fd = connection.getFileDescriptor();
		logger.log("INFO " + TAG + ": openDevice fd=" + fd + " for " + describeDevice(device));

		int openResult = -1;
		if (fd >= 0) {
			openResult = openWithFd(fd);
			logger.log("INFO " + TAG + ": openWithFd(" + fd + ") result=" + openResult);
		}

		if (openResult != 0) {
			logger.log("WARN " + TAG + ": openWithFd failed, fallback to open(0)");
			openResult = open(0);
			logger.log("INFO " + TAG + ": open(0) fallback result=" + openResult);
		}

		if (openResult != 0) {
			connection.close();
			promise.reject("RTL_SDR_OPEN_FAILED", "Failed to open RTL-SDR device. Code=" + openResult);
			return;
		}

		currentConnection = connection;
		currentDevice = device;

		int freqResult = setFreq(activeFrequencyHz);
		logger.log("INFO " + TAG + ": setFreq(" + activeFrequencyHz + ") result=" + freqResult);
		if (freqResult != 0) {
			closeNativeAndUsb();
			promise.reject("RTL_SDR_FREQ_FAILED", "Failed setting frequency. Code=" + freqResult);
			return;
		}

		int rateResult = setSampleRateNative(activeSampleRateHz);
		logger.log("INFO " + TAG + ": setSampleRate(" + activeSampleRateHz + ") result=" + rateResult);
		if (rateResult != 0) {
			closeNativeAndUsb();
			promise.reject("RTL_SDR_RATE_FAILED", "Failed setting sample rate. Code=" + rateResult);
			return;
		}

		int agcResult = setAgcModeNative(0);
		logger.log("INFO " + TAG + ": setAgcModeNative(0) result=" + agcResult);
		if (agcResult != 0) {
			closeNativeAndUsb();
			promise.reject("RTL_SDR_AGC_FAILED", "Failed disabling AGC. Code=" + agcResult);
			return;
		}

		int resetResult = resetBufferNative();
		logger.log("INFO " + TAG + ": resetBufferNative result=" + resetResult);
		if (resetResult != 0) {
			closeNativeAndUsb();
			promise.reject("RTL_SDR_RESET_FAILED", "Failed resetting RTL-SDR buffer. Code=" + resetResult);
			return;
		}

		emitEvent("onDeviceConnected", createDeviceMap(currentDevice));
		emitEvent("onDeviceOpened", createDeviceMap(currentDevice));
		promise.resolve(true);
	}

	private void startReceivingAfterPermission(UsbDevice target, Promise promise) {
		if (!isDeviceOpen()) {
			connectToDevice(target, new Promise() {
				@Override
				public void resolve(Object value) {
					startReadLoop(promise);
				}

				@Override
				public void reject(String code, String message) {
					promise.reject(code, message);
				}

				@Override
				public void reject(String code, Throwable throwable) {
					promise.reject(code, throwable);
				}

				@Override
				public void reject(String code, String message, Throwable throwable) {
					promise.reject(code, message, throwable);
				}

				@Override
				public void reject(Throwable throwable) {
					promise.reject(throwable);
				}

				@Override
				public void reject(Throwable throwable, WritableMap userInfo) {
					promise.reject(throwable, userInfo);
				}

				@Override
				public void reject(String code, WritableMap userInfo) {
					promise.reject(code, userInfo);
				}

				@Override
				public void reject(String code, Throwable throwable, WritableMap userInfo) {
					promise.reject(code, throwable, userInfo);
				}

				@Override
				public void reject(String code, String message, WritableMap userInfo) {
					promise.reject(code, message, userInfo);
				}

				@Override
				public void reject(String code, String message, Throwable throwable, WritableMap userInfo) {
					promise.reject(code, message, throwable, userInfo);
				}

				@Override
				public void reject(String message) {
					promise.reject(message);
				}
			});
			return;
		}

		startReadLoop(promise);
	}

	private void startReadLoop(Promise promise) {
		if (isReceiving) {
			promise.resolve(true);
			return;
		}

		int startResult = startAsyncReadNative(DEFAULT_RING_SLOTS, DEFAULT_BUFFER_SIZE);
		logger.log("INFO " + TAG + ": startAsyncReadNative(" + DEFAULT_RING_SLOTS + ", " + DEFAULT_BUFFER_SIZE + ") result=" + startResult);
		if (startResult != 0) {
			promise.reject("RTL_SDR_ASYNC_START_FAILED", "Failed to start async RTL-SDR stream. Code=" + startResult);
			return;
		}

		isReceiving = true;
		emitEvent("onReceivingStarted", null);
		logger.log("INFO " + TAG + ": Starting SDR read loop on background thread");

		rxThread = new Thread(() -> {
			byte[] buffer = new byte[DEFAULT_BUFFER_SIZE];
			long totalSamples = 0;
			int loopCount = 0;

			while (isReceiving) {
				int samples = readAsyncChunkNative(buffer);
				if (samples < 0) {
					logger.log("ERROR " + TAG + ": read failed with code=" + samples);
					WritableMap err = Arguments.createMap();
					err.putString("code", "RTL_SDR_READ_FAILED");
					err.putString("message", "Failed reading samples from RTL-SDR. Code=" + samples);
					emitEvent("onError", err);
					break;
				}

				if (samples == 0) {
					continue;
				}

				if (samples > 0) {
					totalSamples += samples;
					loopCount++;
					if (loopCount == 1) {
						logger.log("INFO " + TAG + ": Sample preview (first up to 16 bytes): " + previewBytes(buffer, Math.min(samples, 16)));
					}

					if (loopCount % 5 == 0) {
						int dropped = getDroppedBufferCountNative();
						logger.log("INFO " + TAG + ": Streaming samples=" + samples + " total=" + totalSamples + " droppedBuffers=" + dropped);
					}

					WritableMap event = Arguments.createMap();
					event.putInt("samples", samples);
					event.putDouble("totalSamples", (double) totalSamples);
					event.putInt("droppedBuffers", getDroppedBufferCountNative());
					emitEvent("onSamplesReceived", event);
				}
			}

			stopAsyncReadNative();
			isReceiving = false;
			emitEvent("onReceivingStopped", null);
			logger.log("INFO " + TAG + ": SDR read loop stopped");
		}, "RTLSDR-RX-Thread");

		rxThread.start();
		promise.resolve(true);
	}

	private void joinRxThread() {
		Thread thread = rxThread;
		if (thread == null) {
			return;
		}

		try {
			thread.join(500);
		} catch (InterruptedException e) {
			Thread.currentThread().interrupt();
			logger.log("WARN " + TAG + ": joinRxThread interrupted: " + e.getMessage());
		}

		rxThread = null;
	}

	private void closeNativeAndUsb() {
		try {
			stopAsyncReadNative();
			close();
		} catch (Exception e) {
			logger.log("WARN " + TAG + ": close() threw exception: " + e.getMessage());
		}

		if (currentConnection != null) {
			try {
				currentConnection.close();
			} catch (Exception e) {
				logger.log("WARN " + TAG + ": USB connection close exception: " + e.getMessage());
			}
			currentConnection = null;
		}
	}

	private void handleUsbDetached(UsbDevice detached) {
		if (detached == null) {
			return;
		}

		logger.log("WARN " + TAG + ": USB device detached: " + describeDevice(detached));
		emitEvent("onDeviceDetached", createDeviceMap(detached));

		if (pendingPermissionPromise != null && isSameUsbDevice(pendingPermissionDevice, detached)) {
			Promise promise = pendingPermissionPromise;
			pendingPermissionPromise = null;
			pendingPermissionAction = null;
			pendingPermissionDevice = null;
			promise.reject("USB_DEVICE_DETACHED", "RTL-SDR device was unplugged before permission completed.");
		}

		if (currentDevice == null || !isSameUsbDevice(currentDevice, detached)) {
			return;
		}

		isReceiving = false;
		joinRxThread();
		closeNativeAndUsb();
		currentDevice = null;

		WritableMap err = Arguments.createMap();
		err.putString("code", "USB_DEVICE_DETACHED");
		err.putString("message", "RTL-SDR device was unplugged.");
		emitEvent("onError", err);
	}

	private boolean isSameUsbDevice(UsbDevice a, UsbDevice b) {
		return a != null
				&& b != null
				&& a.getVendorId() == b.getVendorId()
				&& a.getProductId() == b.getProductId()
				&& a.getDeviceId() == b.getDeviceId();
	}

	private boolean isDeviceOpen() {
		return currentConnection != null && currentDevice != null;
	}

	private UsbDevice findRtlSdrDevice() {
		Collection<UsbDevice> devices = usbManager.getDeviceList().values();
		for (UsbDevice device : devices) {
			logger.log("INFO " + TAG + ": USB device found: " + describeDevice(device));
			if (isLikelyRtlSdr(device)) {
				return device;
			}
		}
		return null;
	}

	private UsbDevice findDeviceByNameOrFallback(String deviceName) {
		Map<String, UsbDevice> devices = usbManager.getDeviceList();
		UsbDevice fallback = null;
		for (UsbDevice device : devices.values()) {
			if (fallback == null && isLikelyRtlSdr(device)) {
				fallback = device;
			}
			if (deviceName != null && deviceName.equals(device.getDeviceName())) {
				return device;
			}
		}
		return fallback;
	}

	private boolean isLikelyRtlSdr(UsbDevice device) {
		int vendorId = device.getVendorId();
		for (int knownVendor : RTL_SDR_VENDOR_IDS) {
			if (vendorId == knownVendor) {
				return true;
			}
		}
		return false;
	}

	private WritableMap createDeviceMap(UsbDevice device) {
		if (device == null) {
			return null;
		}

		WritableMap map = Arguments.createMap();
		map.putString("name", device.getDeviceName());
		map.putString("productName", device.getProductName());
		map.putInt("vendorId", device.getVendorId());
		map.putInt("productId", device.getProductId());
		map.putString("serialNumber", device.getSerialNumber());
		return map;
	}

	private void emitEvent(String eventName, WritableMap params) {
		reactContext
				.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
				.emit(eventName, params);
	}

	private String describeDevice(UsbDevice device) {
		return String.format(
				Locale.US,
				"name=%s vendor=0x%04X product=0x%04X",
				device.getDeviceName(),
				device.getVendorId(),
				device.getProductId()
		);
	}

	private String previewBytes(byte[] data, int count) {
		StringBuilder sb = new StringBuilder();
		for (int i = 0; i < count; i++) {
			if (i > 0) {
				sb.append(' ');
			}
			sb.append(String.format(Locale.US, "%02X", data[i] & 0xFF));
		}
		return sb.toString();
	}

	public static class UsbReceiver extends BroadcastReceiver {
		@Override
		public void onReceive(Context context, Intent intent) {
			if (intent == null) {
				return;
			}
			String action = intent.getAction();
			if (action == null) {
				return;
			}

			UsbDevice device = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
			String desc = device == null
					? "unknown-device"
					: String.format(
							Locale.US,
							"name=%s vendor=0x%04X product=0x%04X",
							device.getDeviceName(),
							device.getVendorId(),
							device.getProductId()
					);

			SimpleLogger receiverLogger = new SimpleLogger(context);
			receiverLogger.log("INFO " + TAG + ": UsbReceiver action=" + action + " device=" + desc);
		}
	}
}
