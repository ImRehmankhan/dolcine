package com.dolcine

import android.content.Context
import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbDeviceConnection
import android.hardware.usb.UsbEndpoint
import android.hardware.usb.UsbInterface
import android.hardware.usb.UsbManager
import android.hardware.usb.UsbRequest
import com.virginiaprivacy.drivers.sdr.usb.UsbIFace
import java.io.IOException
import java.nio.ByteBuffer
import java.util.concurrent.ArrayBlockingQueue

class RobustUsbInterface(
    applicationContext: Context,
    private val device: UsbDevice,
) : UsbIFace {

    private val manager: UsbManager = applicationContext.getSystemService(UsbManager::class.java)
    private val connection: UsbDeviceConnection = openConnectionOrThrow()
    // RTL-SDR control path expects interface 0 in this driver stack.
    private val usbInterface: UsbInterface = pickUsbInterface(device)
    private val endpoint: UsbEndpoint = pickBulkInEndpoint(usbInterface)
    private val requestQueue = ArrayBlockingQueue<UsbRequest>(12)
    @Volatile
    private var interfaceClaimed = false

    override val productName: String
        get() = device.productName ?: ""

    override val serialNumber: String
        get() = device.serialNumber ?: ""

    override val manufacturerName: String
        get() = device.manufacturerName ?: ""

    var lastFailedTransferStr: String? = null

    override fun controlTransfer(
    requestType: Int,
    request: Int,
    value: Int,
    index: Int,
    bytes: ByteArray,
    length: Int,
    timeout: Int,
): Int {
    // If bytes is empty but length is > 0, we should pass a properly sized array,
    // but the library passes the array itself.
    // Ensure we do not pass an empty array if length is > 0, though the library should handle this.
    val result = connection.controlTransfer(
            requestType,
            request,
            value,
            index,
            bytes,
            length,
            timeout
        )

        if (result < 0) {
            lastFailedTransferStr = "reqType=$requestType, req=$request, val=$value, idx=$index, len=$length"
        }

        // Do not throw an exception on result < 0.
        // The RTL-SDR library probes for different tuner chips by attempting I2C writes.
        // If a tuner chip is not present, the I2C write is NACK'd, causing the USB transfer to stall
        // and return -1. The library expects this -1 to know the tuner is absent.
        return result
    }

    override suspend fun bulkTransfer(bytes: ByteArray, timeout: Int): Int {
        val result = connection.bulkTransfer(endpoint, bytes, bytes.size, timeout)

        if (result < 0) {
             throw IOException("bulkTransfer failed (result=$result, timeout=$timeout)")
        }

        return result
    }

    override suspend fun prepareNewBulkTransfer(index: Int, dataBuffer: ByteBuffer) {
        val request = UsbRequest().apply {
            clientData = index
            if (!initialize(connection, endpoint)) {
                throw IOException("UsbRequest.initialize failed for index=$index")
            }
        }
        requestQueue.put(request)
    }

    override suspend fun submitBulkTransfer(dataBuffer: ByteBuffer) {
        val request = requestQueue.take()
        if (!request.queue(dataBuffer)) {
            throw IOException("UsbRequest.queue failed")
        }
    }

    override suspend fun waitForTransferResult(): Int {
        val request = connection.requestWait() ?: throw IOException("requestWait returned null")
        val index = request.clientData as? Int ?: throw IOException("requestWait missing clientData")
        requestQueue.put(request)
        return index
    }

    override fun claimInterface() {
        val claimed = connection.claimInterface(usbInterface, true)
        if (!claimed) {
            throw IllegalStateException(
                "Could not claim USB interface ${usbInterface.id} (endpoints=${usbInterface.endpointCount})"
            )
        }
        interfaceClaimed = true
    }

    override fun releaseUsbDevice() {
        shutdown()
    }

    fun getRawConnection(): UsbDeviceConnection {
        return connection
    }

    override fun shutdown() {
        requestQueue.forEach {
            try {
                it.cancel()
                it.close()
            } catch (_: Exception) {
            }
        }
        try {
            connection?.releaseInterface(usbInterface)
        } catch (_: Exception) {
        }
        interfaceClaimed = false
        try {
            connection.close()
        } catch (_: Exception) {
        }
    }

    private fun openConnectionOrThrow(): UsbDeviceConnection {
        return manager.openDevice(device)
            ?: throw IllegalStateException(
                "Could not open USB device (permission=${manager.hasPermission(device)}, vid=0x${device.vendorId.toString(16)}, pid=0x${device.productId.toString(16)})"
            )
    }

    private fun pickUsbInterface(device: UsbDevice): UsbInterface {
        if (device.interfaceCount <= 0) {
            throw IllegalStateException("USB device has no interfaces")
        }

        val iface0 = device.getInterface(0)
        if (iface0.endpointCount > 0) {
            return iface0
        }

        // Fallback only if interface 0 is malformed on this device.
        for (i in 1 until device.interfaceCount) {
            val iface = device.getInterface(i)
            if (iface.endpointCount > 0) {
                return iface
            }
        }

        return iface0
    }

    private fun pickBulkInEndpoint(usbInterface: UsbInterface): UsbEndpoint {
        for (i in 0 until usbInterface.endpointCount) {
            val ep = usbInterface.getEndpoint(i)
            if (ep.type == UsbConstants.USB_ENDPOINT_XFER_BULK && ep.direction == UsbConstants.USB_DIR_IN) {
                return ep
            }
        }

        for (i in 0 until usbInterface.endpointCount) {
            val ep = usbInterface.getEndpoint(i)
            if (ep.direction == UsbConstants.USB_DIR_IN) {
                return ep
            }
        }

        if (usbInterface.endpointCount <= 0) {
            throw IllegalStateException("USB interface ${usbInterface.id} has no endpoints")
        }

        return usbInterface.getEndpoint(0)
    }
}
