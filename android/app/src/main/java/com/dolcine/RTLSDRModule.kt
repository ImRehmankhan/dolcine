package com.dolcine

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import android.os.Build
import com.facebook.react.bridge.*
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.virginiapriacy.androidusb.AndroidUsbInterface
import com.virginiaprivacy.drivers.sdr.RTLDevice
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.collect

class RTLSDRModule(private val reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {

    private val usbManager: UsbManager = reactContext.getSystemService(Context.USB_SERVICE) as UsbManager
    private var pendingPromise: Promise? = null
    private var sdrDevice: RTLDevice? = null
    private var usbInterface: AndroidUsbInterface? = null
    private var readJob: Job? = null
    private val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())

    private val permissionReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if ("com.dolcine.USB_PERMISSION" == intent.action) {
                synchronized(this@RTLSDRModule) {
                    val device: UsbDevice? = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE)
                    val granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)
                    
                    pendingPromise?.let { promise ->
                        if (granted && device != null) {
                            startSdr(device, promise)
                        } else {
                            promise.reject("PERMISSION_DENIED", "USB Permission denied")
                        }
                        pendingPromise = null
                    }
                }
            }
        }
    }

    init {
        val filter = IntentFilter("com.dolcine.USB_PERMISSION")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            reactContext.registerReceiver(permissionReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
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

        val device = findRtlDevice()
        if (device == null) {
            promise.reject("DEVICE_NOT_FOUND", "No RTL-SDR device connected")
            return
        }

        if (usbManager.hasPermission(device)) {
            startSdr(device, promise)
        } else {
            pendingPromise = promise
            val permissionIntent = PendingIntent.getBroadcast(
                reactContext, 0, Intent("com.dolcine.USB_PERMISSION"),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            usbManager.requestPermission(device, permissionIntent)
        }
    }

    private fun startSdr(device: UsbDevice, promise: Promise) {
        try {
            usbInterface = AndroidUsbInterface(reactContext, device)
            usbInterface?.claimInterface() 
            
            val sdr = RTLDevice(usbInterface!!)
            sdr.setup()
            sdrDevice = sdr

            readJob = scope.launch {
                sdr.rawFlow.collect { bytes ->
                    sendToReact(bytes)
                }
            }

            sdr.setCenterFreqAsync(100_000_000L) 
            promise.resolve("Started successfully")
        } catch (e: Exception) {
            promise.reject("START_ERROR", e.message ?: "Unknown error")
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
            promise.reject("STOP_ERROR", e.message)
        }
    }

    @ReactMethod
    fun setFrequency(freq: Int, promise: Promise) {
        sdrDevice?.let {
            it.setCenterFreqAsync(freq.toLong())
            promise.resolve(true)
        } ?: promise.reject("ERROR", "SDR not started")
    }

    @ReactMethod
    fun setSampleRate(rate: Int, promise: Promise) {
        try {
            sdrDevice?.setSampleRate(rate)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("ERROR", e.message)
        }
    }

    @ReactMethod
    fun setGain(gain: Int, promise: Promise) {
        sdrDevice?.let {
            if (gain == -1) {
                it.setTunerGain(null)
            } else {
                it.setTunerGain(gain)
            }
            promise.resolve(true)
        } ?: promise.reject("ERROR", "SDR not started")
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
        return usbManager.deviceList.values.find { it.vendorId in knownVendors }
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
