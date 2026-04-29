package com.dolcine

import com.facebook.react.bridge.*
import com.facebook.react.modules.core.DeviceEventManagerModule
import kotlinx.coroutines.*
import java.io.InputStream
import java.io.OutputStream
import java.net.InetSocketAddress
import java.net.Socket
import java.nio.charset.StandardCharsets
import kotlin.math.min
import kotlin.math.sqrt
import org.jtransforms.fft.DoubleFFT_1D
import kotlin.math.cos
import kotlin.math.log10
import kotlin.math.PI

class RTLSDRModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName() = "RTLSDRModule"

    companion object {
        private const val TCP_CMD_SET_FREQUENCY = 0x01
        private const val TCP_CMD_SET_SAMPLE_RATE = 0x02
        private const val TCP_CMD_SET_GAIN_MODE = 0x03
        private const val TCP_CMD_SET_GAIN = 0x04
        private const val TCP_CMD_SET_AGC_MODE = 0x08
       private const val EVENT_SPECTRUM = "onSpectrum"
        private const val EVENT_TCP_SPECTRUM = "onTcpSpectrumData"
        private const val EVENT_TCP_STATUS = "onTcpStatus"
        private const val EVENT_TCP_ERROR = "onTcpError"
    }

    private val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())

    private var tcpJob: Job? = null
    private var socket: Socket? = null
    private var input: InputStream? = null
    private var output: OutputStream? = null
    private val ioLock = Any()

    // Processing state
    private var headerBytesNeeded = 12
    private val headerBuffer = ByteArray(12)
    private var headerOffset = 0

    private val downsampled = ArrayList<Float>()
    private var lastEmitMs = 0L
    private var lastSpectrumEmitMs = 0L
    private var previousSpectrum: DoubleArray? = null
    private var samplePairsSinceEmit = 0
    private var oddByte: Int? = null
    private var downsampleCounter = 0

    // FFT processing
    data class IQ(val i: Float, val q: Float)

    private val iqBuffer = ArrayList<IQ>(1024)

    // Required for RN events
    @ReactMethod fun addListener(eventName: String?) {}
    @ReactMethod fun removeListeners(count: Int) {}

    // =========================
    // START TCP STREAM
    // =========================
    @ReactMethod
    fun startTcpStream(
        host: String,
        port: Int,
        frequency: Int,
        sampleRate: Int,
        gain: Double,
        promise: Promise
    ) {
        if (tcpJob?.isActive == true) {
            promise.reject("TCP_ALREADY_RUNNING", "Already running")
            return
        }

        tcpJob = scope.launch {
            var promiseResolved = false
            try {
                val newSocket = Socket()
                newSocket.connect(InetSocketAddress(host, port), 5000)
                newSocket.tcpNoDelay = true
                newSocket.keepAlive = true
                socket = newSocket
                input = socket!!.getInputStream()
                output = socket!!.getOutputStream()

                resetState()

                sendConfig(frequency, sampleRate, gain)
                emitStatus("Connected")

                withContext(Dispatchers.Main) {
                    promise.resolve("Started")
                }
                promiseResolved = true

                val buffer = ByteArray(16384)

                while (isActive) {
                    val read = input!!.read(buffer)
                    if (read <= 0) break
                    processChunk(buffer, read)
                }

                emitStatus("Disconnected")

            } catch (e: Exception) {
                emitError(e.message ?: "Error")
                if (!promiseResolved) {
                    withContext(Dispatchers.Main) {
                        promise.reject("TCP_ERROR", e)
                    }
                }
            } finally {
                close()
            }
        }
    }

    // =========================
    // STOP
    // =========================
    @ReactMethod
    fun stopTcpStream(promise: Promise) {
        tcpJob?.cancel()
        close()
        promise.resolve("Stopped")
    }

    // =========================
    // COMMANDS
    // =========================
    @ReactMethod
    fun setTcpFrequency(freq: Int, promise: Promise) {
        try {
            sendCommand(TCP_CMD_SET_FREQUENCY, freq)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("TCP_CMD_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun setTcpSampleRate(rate: Int, promise: Promise) {
        try {
            sendCommand(TCP_CMD_SET_SAMPLE_RATE, rate)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("TCP_CMD_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun setTcpGain(gain: Double, promise: Promise) {
        try {
            applyGain(gain)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("TCP_CMD_ERROR", e.message, e)
        }
    }

    // =========================
    // TCP COMMAND SENDER
    // =========================
    private fun sendCommand(cmd: Int, value: Int) {
        synchronized(ioLock) {
            val out = output ?: throw IllegalStateException("TCP stream is not connected")
            val v = value.toLong() and 0xFFFFFFFFL

            val packet = byteArrayOf(
                cmd.toByte(),
                (v shr 24).toByte(),
                (v shr 16).toByte(),
                (v shr 8).toByte(),
                v.toByte()
            )

            out.write(packet)
            out.flush()
        }
    }

    private fun sendConfig(freq: Int, rate: Int, gain: Double) {
        sendCommand(TCP_CMD_SET_FREQUENCY, freq)
        sendCommand(TCP_CMD_SET_SAMPLE_RATE, rate)
        applyGain(gain)
    }

    private fun applyGain(gain: Double) {
        if (gain == -1.0) {
            sendCommand(TCP_CMD_SET_GAIN_MODE, 0)
            sendCommand(TCP_CMD_SET_AGC_MODE, 1)
        } else {
            sendCommand(TCP_CMD_SET_AGC_MODE, 0)
            sendCommand(TCP_CMD_SET_GAIN_MODE, 1)
            sendCommand(TCP_CMD_SET_GAIN, (gain * 10).toInt())
        }
    }

    // =========================
    // PROCESS IQ DATA
    // =========================
    private fun processChunk(buffer: ByteArray, length: Int) {
        var i = 0

        // Read RTL header
        if (headerBytesNeeded > 0) {
            val copy = min(headerBytesNeeded, length)
            System.arraycopy(buffer, 0, headerBuffer, headerOffset, copy)
            headerOffset += copy
            headerBytesNeeded -= copy
            i += copy

            if (headerBytesNeeded == 0) {
                val magic = String(headerBuffer, 0, 4, StandardCharsets.US_ASCII)
                emitStatus("Header: $magic")
            }
        }

        if (i >= length) return

        if (oddByte != null) {
            processPair(oddByte!!, buffer[i].toInt() and 0xFF)
            oddByte = null
            i++
        }

        while (i + 1 < length) {
            processPair(buffer[i].toInt() and 0xFF, buffer[i + 1].toInt() and 0xFF)
            i += 2
        }

        if (i < length) {
            oddByte = buffer[i].toInt() and 0xFF
        }

        flush(false)
    }

   private fun processPair(iByte: Int, qByte: Int) {

    // 1. Convert to normalized IQ (-1 to +1)
    val iNorm = (iByte - 127.5f) / 127.5f
    val qNorm = (qByte - 127.5f) / 127.5f

    // 2. Store IQ sample
    iqBuffer.add(IQ(iNorm, qNorm))

    // 3. When enough samples collected → run FFT
    if (iqBuffer.size >= 2096) {
        processFFT(iqBuffer)
        iqBuffer.clear()
    }

    samplePairsSinceEmit++
}

private fun processFFT(iq: List<IQ>) {

    val now = System.currentTimeMillis()
    if (now - lastSpectrumEmitMs < 600) {
        return
    }

    val n = iq.size
    val fft = DoubleFFT_1D(n.toLong())

    val data = DoubleArray(n * 2)

    // Convert IQ → complex array
    for (i in 0 until n) {

        // 🔥 Windowing (Hann window improves spectrum quality)
        val window = 0.5 * (1 - cos(2 * PI * i / n))

        data[2 * i] = iq[i].i * window
        data[2 * i + 1] = iq[i].q * window
    }

    // FFT
    fft.complexForward(data)

    val spectrum = Arguments.createArray()
    val smoothedSpectrum = DoubleArray(n / 2)
    val prev = previousSpectrum

    for (i in 0 until n / 2) {

        val re = data[2 * i]
        val im = data[2 * i + 1]

        val power = re * re + im * im

        // 📡 Convert to dB
        val db = 10 * log10(power + 1e-12)
        val smoothDb = if (prev != null && i < prev.size) {
            (0.7 * prev[i]) + (0.3 * db)
        } else {
            db
        }

        smoothedSpectrum[i] = smoothDb
        spectrum.pushDouble(smoothDb)
    }

    previousSpectrum = smoothedSpectrum

    // 📡 Emit spectrum
    val specMap = Arguments.createMap()
    specMap.putArray("spectrum", spectrum)
    emit("onSpectrum", specMap)

    lastSpectrumEmitMs = now
}

    private fun flush(force: Boolean) {
        val now = System.currentTimeMillis()
        if (!force && now - lastEmitMs < 200) return
        if (downsampled.isEmpty()) return

        val array = Arguments.createArray()
        val start = maxOf(0, downsampled.size - 100)

        for (i in start until downsampled.size) {
            array.pushDouble(downsampled[i].toDouble())
        }

        val payload = Arguments.createMap()
        payload.putArray("data", array)
        payload.putInt("samplePairs", samplePairsSinceEmit)
        payload.putInt("samplePairsDelta", samplePairsSinceEmit)

        emit(EVENT_TCP_SPECTRUM, payload)

        downsampled.clear()
        samplePairsSinceEmit = 0
        lastEmitMs = now
    }

    // =========================
    // HELPERS
    // =========================
    private fun emit(event: String, data: WritableMap) {
        reactContext
            .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit(event, data)
    }

    private fun emitStatus(msg: String) {
        val map = Arguments.createMap()
        map.putString("status", msg)
        emit(EVENT_TCP_STATUS, map)
    }

    private fun emitError(msg: String) {
        val map = Arguments.createMap()
        map.putString("message", msg)
        map.putString("error", msg)
        emit(EVENT_TCP_ERROR, map)
    }

    private fun resetState() {
        headerBytesNeeded = 12
        headerOffset = 0
        downsampled.clear()
        iqBuffer.clear()
        samplePairsSinceEmit = 0
        oddByte = null
        downsampleCounter = 0
        lastSpectrumEmitMs = 0L
        previousSpectrum = null
    }

    private fun close() {
        try { input?.close() } catch (_: Exception) {}
        try { output?.close() } catch (_: Exception) {}
        try { socket?.close() } catch (_: Exception) {}

        input = null
        output = null
        socket = null
    }
}