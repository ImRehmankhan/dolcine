package com.dolcine

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbDeviceConnection
import android.hardware.usb.UsbManager
import android.os.Build
import android.os.SystemClock
import com.facebook.react.bridge.*
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.virginiaprivacy.drivers.sdr.RTLDevice
import com.virginiaprivacy.drivers.sdr.Tuner
import com.virginiaprivacy.drivers.sdr.r2xx.R82XX
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.collect

class RTLSDRModule(private val reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {

    companion object {
        private const val ACTION_USB_PERMISSION = "com.dolcine.USB_PERMISSION"
    }

    private val usbManager: UsbManager = reactContext.getSystemService(Context.USB_SERVICE) as UsbManager
    private var pendingPromise: Promise? = null
    private var sdrDevice: RTLDevice? = null
    private var usbInterface: RobustUsbInterface? = null
    private var readJob: Job? = null
    private val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())

    private val permissionReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (ACTION_USB_PERMISSION == intent.action) {
                synchronized(this@RTLSDRModule) {
                    val device: UsbDevice? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        intent.getParcelableExtra(UsbManager.EXTRA_DEVICE, UsbDevice::class.java)
                    } else {
                        @Suppress("DEPRECATION")
                        intent.getParcelableExtra(UsbManager.EXTRA_DEVICE)
                    }
                    val granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)
                    
                    pendingPromise?.let { promise ->
                        val targetDevice = device ?: findRtlDevice()
                        val hasPermission = targetDevice != null && usbManager.hasPermission(targetDevice)

                        if ((granted && targetDevice != null) || hasPermission) {
                            startSdr(targetDevice!!, promise)
                        } else {
                            promise.reject("PERMISSION_DENIED", "USB Permission denied by user or system")
                        }
                        pendingPromise = null
                    }
                }
            }
        }
    }

    init {
        val filter = IntentFilter(ACTION_USB_PERMISSION)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            reactContext.registerReceiver(permissionReceiver, filter, Context.RECEIVER_EXPORTED)
        } else {
            reactContext.registerReceiver(permissionReceiver, filter)
        }
    }

    override fun getName() = "RTLSDRModule"

    @ReactMethod
    fun startReceiving(promise: Promise) {
        if (sdrDevice != null) {
            promise.resolve("Already receiving")
            return
        }

        val device = findRtlDeviceWithRetry()
        if (device == null) {
            promise.reject("DEVICE_NOT_FOUND", buildNoDeviceMessage())
            return
        }

        if (usbManager.hasPermission(device)) {
            startSdr(device, promise)
        } else {
            if (pendingPromise != null) {
                promise.reject("PERMISSION_REQUEST_IN_PROGRESS", "USB permission request already in progress")
                return
            }

            pendingPromise = promise
            try {
                val permissionRequestIntent = Intent(ACTION_USB_PERMISSION)
                val pendingIntentFlags = PendingIntent.FLAG_UPDATE_CURRENT or
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else PendingIntent.FLAG_IMMUTABLE

                val permissionIntent = PendingIntent.getBroadcast(
                    reactContext,
                    0,
                    permissionRequestIntent,
                    pendingIntentFlags
                )

                usbManager.requestPermission(device, permissionIntent)
            } catch (e: Exception) {
                pendingPromise = null
                promise.reject("PERMISSION_REQUEST_ERROR", e.message ?: "Failed to request USB permission")
            }
        }
    }

    private fun startSdr(device: UsbDevice, promise: Promise) {
        var stage = "open-usb"
        var detectedTuner: Tuner? = null
        var forcedR82Fallback = false
        try {
            stage = "preflight-usb"
            

            var sdr: RTLDevice? = null
            var lastSetupError: Exception? = null

            for (attempt in 1..3) {
                try {
                    stage = "open-usb (attempt $attempt)"
                    usbInterface?.releaseUsbDevice()
                    usbInterface = RobustUsbInterface(reactContext, device)

                    stage = "reset-usb"
                    val connection = usbInterface?.getRawConnection()
                        ?: throw IllegalStateException("USB connection not available after opening device")
                    connection.controlTransfer(0x40, 0x01, 0x0000, 0x0000, null, 0, 1000)
                    SystemClock.sleep(100)
                    connection.controlTransfer(0x40, 0x01, 0x0001, 0x0000, null, 0, 1000)
                    SystemClock.sleep(500)

                    stage = "create-rtl-device"
                    sdr = RTLDevice(usbInterface!!)

                    SystemClock.sleep(500)

                    stage = "detect-tuner"
                    detectedTuner = sdr.tunerChip
                    val isR82Family = detectedTuner == Tuner.RTLSDR_TUNER_R820T || detectedTuner == Tuner.RTLSDR_TUNER_R828D

                    stage = "claim-interface"
                    usbInterface?.claimInterface()

                    stage = "configure-tuner"
                    sdr.tunableDevice = R82XX(sdr)
                    if (!isR82Family) {
                        forcedR82Fallback = true
                    }

                    stage = "setup-device"
                    try {
                        sdr.setup()
                    } catch (setupError: Exception) {
                        if (!isR82Family) {
                            throw IllegalStateException(
                                "Detected tuner $detectedTuner. This app build only includes R82XX tuner implementation.",
                                setupError
                            )
                        }
                        throw setupError
                    }

                    stage = "start-read-loop"
                    sdrDevice = sdr

                    readJob = scope.launch {
                        try {
                            sdr.rawFlow.collect { bytes ->
                                sendToReact(bytes)
                            }
                        } finally {
                            sdr.stop()
                        }
                    }

                    val startMessage = if (forcedR82Fallback) {
                        "Started successfully (fallback mode for detected tuner $detectedTuner)"
                    } else {
                        "Started successfully"
                    }

                    promise.resolve(startMessage)
                    return
                } catch (setupAttemptError: Exception) {
                    lastSetupError = setupAttemptError
                    sdrDevice = null
                    try {
                        usbInterface?.releaseUsbDevice()
                    } catch (_: Exception) {
                    }
                    usbInterface = null

                    if (attempt < 3) {
                        SystemClock.sleep(220)
                    }
                }
            }

            throw (lastSetupError ?: IllegalStateException("Failed to initialize SDR device after retries"))
        } catch (e: Exception) {
            sdrDevice = null
            var extraInfo = ""
            if (usbInterface is RobustUsbInterface) {
                val lastErr = (usbInterface as RobustUsbInterface).lastFailedTransferStr
                if (lastErr != null) {
                    extraInfo = " (Last transfer error: $lastErr)"
                }
            }
            usbInterface = null
            promise.reject("START_ERROR", "Failed at stage '$stage'$extraInfo: ${buildRootErrorMessage(e)}", e)
        }
    }

    private fun preflightUsbClaim(device: UsbDevice) {
        val connection: UsbDeviceConnection = usbManager.openDevice(device)
            ?: throw IllegalStateException("Android could not open USB device. Check OTG adapter, power, and permission dialog.")

        try {
            val usbInterface = device.getInterface(0)
            val claimed = connection.claimInterface(usbInterface, true)
            if (!claimed) {
                throw IllegalStateException("Could not claim USB interface 0")
            }
            connection.releaseInterface(usbInterface)
        } finally {
            connection.close()
        }
    }

    @ReactMethod
    fun stopReceiving(promise: Promise) {
        try {
            readJob?.cancel()
            readJob = null
            sdrDevice?.stop()
            sdrDevice?.close()
            sdrDevice = null
            usbInterface?.releaseUsbDevice()
            usbInterface = null
            promise.resolve("Stopped")
        } catch (e: Exception) {
            promise.reject("STOP_ERROR", e)
        }
    }

    @ReactMethod
    fun setFrequency(freq: Int, promise: Promise) {
        try {
            sdrDevice?.let {
                it.setCenterFreqAsync(freq.toLong())
                promise.resolve(true)
            } ?: promise.reject("ERROR", "SDR not started")
        } catch (e: Exception) {
            promise.reject("SET_FREQUENCY_ERROR", e.message ?: "Failed to set frequency")
        }
    }

    @ReactMethod
    fun setSampleRate(rate: Int, promise: Promise) {
        try {
            sdrDevice?.let {
                it.setSampleRate(rate)
                promise.resolve(true)
            } ?: promise.reject("ERROR", "SDR not started")
        } catch (e: Exception) {
            promise.reject("SET_SAMPLE_RATE_ERROR", e.message ?: "Failed to set sample rate")
        }
    }

    @ReactMethod
    fun setGain(gain: Int, promise: Promise) {
        try {
            sdrDevice?.let {
                if (gain == -1) {
                    it.setTunerGain(null)
                } else {
                    it.setTunerGain(gain)
                }
                promise.resolve(true)
            } ?: promise.reject("ERROR", "SDR not started")
        } catch (e: Exception) {
            promise.reject("SET_GAIN_ERROR", e.message ?: "Failed to set gain")
        }
    }

    @ReactMethod
    fun getSupportedGains(promise: Promise) {
        promise.resolve(Arguments.createArray()) // You can implement this later if needed
    }
    
    @ReactMethod
    fun getDeviceInfo(promise: Promise) {
        val info = Arguments.createMap()
        info.putBoolean("isConnected", sdrDevice != null)
        info.putBoolean("isReceiving", readJob?.isActive == true)
        promise.resolve(info)
    }

    private fun findRtlDevice(): UsbDevice? {
        val knownVendors = listOf(0x0BDA, 0x0CCD, 0x15F4, 0x1B80, 0x185B)
        val knownProducts = listOf(0x2832, 0x2838, 0x2839, 0x2C82, 0x283A, 0x2C88)
        val devices = usbManager.deviceList.values.toList()

        val exactMatch = devices.find { it.vendorId in knownVendors && it.productId in knownProducts }
        if (exactMatch != null) {
            return exactMatch
        }

        val vendorMatch = devices.find { it.vendorId in knownVendors }
        if (vendorMatch != null) {
            return vendorMatch
        }

        return devices.find {
            val product = (it.productName ?: "").lowercase()
            product.contains("rtl") || product.contains("dvb")
        }
    }

    private fun findRtlDeviceWithRetry(retries: Int = 8, delayMs: Long = 250): UsbDevice? {
        repeat(retries) {
            findRtlDevice()?.let { return it }
            SystemClock.sleep(delayMs)
        }
        return findRtlDevice()
    }

    private fun buildRootErrorMessage(error: Throwable): String {
        val rootCause = generateSequence(error) { it.cause }.last()
        val rootMessage = rootCause.message?.takeIf { it.isNotBlank() } ?: "No error message"
        return "${rootCause.javaClass.simpleName}: $rootMessage"
    }

    private fun listConnectedUsbDevices(): String {
        val devices = usbManager.deviceList.values
        if (devices.isEmpty()) {
            return "none"
        }

        return devices.joinToString("; ") {
            val name = it.productName ?: "unknown"
            "${name} (vid=0x${it.vendorId.toString(16)}, pid=0x${it.productId.toString(16)})"
        }
    }

    private fun buildNoDeviceMessage(): String {
        val hasUsbHost = reactContext.packageManager.hasSystemFeature("android.hardware.usb.host")
        return "No supported RTL-SDR device connected. USB host support: $hasUsbHost. Connected USB devices: ${listConnectedUsbDevices()}"
    }

    private fun sendToReact(bytes: ByteArray) {
        val array = Arguments.createArray()
        val limit = minOf(bytes.size, 1024) 
        for (i in 0 until limit) {
            val floatVal = ((bytes[i].toInt() and 0xFF) - 127.4f) / 128.0f
            array.pushDouble(floatVal.toDouble())
        }
        val event = Arguments.createMap()
        event.putArray("data", array)
        
        reactContext.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit("onSamplesReceived", event)
    }
}
