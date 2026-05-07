#include <jni.h>
#include <string>
#include <android/log.h>
#include <stdlib.h>
#include <math.h>
#include "rtl-sdr.h"
#include <libusb.h>
#include <errno.h>

#define LOG_TAG "RTL-SDR-JNI"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, LOG_TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)

// ================= GLOBAL DEVICE =================
static rtlsdr_dev_t* dev = NULL;
static volatile int is_running = 0;
static int callback_counter = 0;
static libusb_context* usb_ctx = NULL;
static libusb_device_handle* usb_handle = NULL;
// ================= IQ CALLBACK =================
static void rtlsdr_callback(unsigned char* buf, uint32_t len, void* ctx) {
    if (!buf || len == 0) return;

    callback_counter++;

    // Reduce log spam (important for Android performance)
    if (callback_counter % 20 != 0) return;

    float power = 0.0f;

    for (uint32_t i = 0; i + 1 < len; i += 2) {
        float i_sample = (float)buf[i] - 127.5f;
        float q_sample = (float)buf[i + 1] - 127.5f;

        power += (i_sample * i_sample + q_sample * q_sample);
    }

    float avg = power / (len / 2);

    LOGI("Callback #%d | Samples: %u | Power: %.2f",
         callback_counter, len, avg);
}

// ================= JNI HELLO =================
extern "C"
JNIEXPORT jstring JNICALL
Java_com_dolcine_NativeBridge_stringFromJNI(JNIEnv* env, jobject) {
    std::string msg = "RTL-SDR Native Layer Active";
    return env->NewStringUTF(msg.c_str());
}

// ================= INIT SDR =================
extern "C"
JNIEXPORT void JNICALL
Java_com_dolcine_NativeBridge_initializeSDR(JNIEnv*, jobject) {

    LOGI("Initializing RTL-SDR...");

    if (dev != NULL) {
        LOGE("Device already initialized");
        return;
    }

    int count = rtlsdr_get_device_count();
    LOGI("RTL-SDR devices found: %d", count);

    if (count <= 0) {
        LOGE("No RTL-SDR device detected");
        return;
    }

    int ret = rtlsdr_open(&dev, 0);
    if (ret < 0) {
        LOGE("Failed to open RTL-SDR device: %d", ret);
        dev = NULL;
        return;
    }

    LOGI("Device opened successfully");

    // Sample rate
    rtlsdr_set_sample_rate(dev, 2400000);

    // Frequency (100.1 MHz)
    rtlsdr_set_center_freq(dev, 100100000);

    // Gain
    rtlsdr_set_tuner_gain_mode(dev, 1);
    rtlsdr_set_tuner_gain(dev, 400); // 40.0 dB (scaled for many dongles)

    // Disable AGC
    rtlsdr_set_agc_mode(dev, 0);

    // Reset buffer
    rtlsdr_reset_buffer(dev);

    is_running = 0;
    callback_counter = 0;

    LOGI("RTL-SDR initialized successfully");
}

// ================= START STREAM =================
extern "C"
JNIEXPORT void JNICALL
Java_com_dolcine_NativeBridge_readSDRData(JNIEnv*, jobject) {

    if (!dev) {
        LOGE("Device not initialized");
        return;
    }

    if (is_running) {
        LOGI("Already streaming");
        return;
    }

    is_running = 1;
    callback_counter = 0;

    LOGI("Starting RTL-SDR async stream...");

    int ret = rtlsdr_read_async(
        dev,
        rtlsdr_callback,
        NULL,
        32,        // number of buffers
        16384      // buffer size
    );

    if (ret < 0) {
        LOGE("Async read failed: %d", ret);
    }

    is_running = 0;
    LOGI("Streaming stopped");
}

// ================= STOP STREAM =================
extern "C"
JNIEXPORT void JNICALL
Java_com_dolcine_NativeBridge_closeSDR(JNIEnv*, jobject) {

    LOGI("Closing RTL-SDR...");

    is_running = 0;

    if (dev) {
        rtlsdr_cancel_async(dev);
        rtlsdr_close(dev);
        dev = NULL;
    }

    LOGI("RTL-SDR closed successfully");
}

extern "C"
JNIEXPORT void JNICALL
Java_com_dolcine_NativeBridge_startReceiving(JNIEnv*, jobject, jint frequency_hz, jint iq_samples, jint gain_tenth_db) {

    const uint32_t requested_freq_hz = (uint32_t)(frequency_hz > 0 ? frequency_hz : 100100000);
    const uint32_t requested_sample_rate = (uint32_t)(iq_samples >= 225000 ? iq_samples : 1024000);
    const int requested_gain_tenthdB = (gain_tenth_db >= 0 ? gain_tenth_db : 0);

    LOGI("Start request received from JS/JNI");
    LOGI("Requested config | Frequency: %u Hz | IQ Samples(sample rate): %u sps | Gain: %.1f dB",
         requested_freq_hz,
         requested_sample_rate,
         requested_gain_tenthdB / 10.0f);

    if (dev == NULL) {
        int count = rtlsdr_get_device_count();
        LOGI("Device count: %d", count);

        if (count <= 0) {
            LOGE("No RTL-SDR device detected");
            return;
        }

        const char* name = rtlsdr_get_device_name(0);
        LOGI("Opening device[0]: %s", name ? name : "Unknown");

        int open_ret = rtlsdr_open(&dev, 0);
        if (open_ret < 0) {
            LOGE("Failed to open RTL-SDR device: %d", open_ret);
            dev = NULL;
            return;
        }

        LOGI("Device open success");
    } else {
        LOGI("Device already open, reusing existing handle");
    }

    int ret = rtlsdr_set_sample_rate(dev, requested_sample_rate);
    if (ret < 0) {
        LOGE("Failed to set sample rate to %u: %d", requested_sample_rate, ret);
    } else {
        LOGI("Sample rate set: %u sps", requested_sample_rate);
    }

    ret = rtlsdr_set_center_freq(dev, requested_freq_hz);
    if (ret < 0) {
        LOGE("Failed to set frequency to %u Hz: %d", requested_freq_hz, ret);
    } else {
        LOGI("Frequency set: %u Hz", requested_freq_hz);
    }

    ret = rtlsdr_set_tuner_gain_mode(dev, 1);
    if (ret < 0) {
        LOGE("Failed to enable manual gain mode: %d", ret);
    }

    ret = rtlsdr_set_tuner_gain(dev, requested_gain_tenthdB);
    if (ret < 0) {
        LOGE("Failed to set gain to %.1f dB: %d", requested_gain_tenthdB / 10.0f, ret);
    } else {
        LOGI("Gain set: %.1f dB", requested_gain_tenthdB / 10.0f);
    }

    ret = rtlsdr_set_agc_mode(dev, 0);
    if (ret < 0) {
        LOGE("Failed to disable AGC: %d", ret);
    }

    ret = rtlsdr_reset_buffer(dev);
    if (ret < 0) {
        LOGE("Failed to reset buffer: %d", ret);
        return;
    }
    LOGI("Device buffer reset");

    if (is_running) {
        LOGI("Stream already running");
        return;
    }

    is_running = 1;
    callback_counter = 0;
    LOGI("Starting async read | bufferCount=32 | bufferSize=16384");

    ret = rtlsdr_read_async(dev, rtlsdr_callback, NULL, 32, 16384);
    if (ret < 0) {
        LOGE("Async read failed: %d", ret);
    } else {
        LOGI("Async read exited normally");
    }

    is_running = 0;
    LOGI("Streaming stopped");
}

extern "C"
JNIEXPORT void JNICALL
Java_com_dolcine_NativeBridge_startReceivingWithFd(JNIEnv*, jobject, jint fd, jint frequency_hz, jint iq_samples, jint gain_tenth_db) {

    LOGI("startReceivingWithFd called | fd=%d", fd);

    int ret;

    // -----------------------------
    // 1. Init libusb
    // -----------------------------
    if (usb_ctx == NULL) {
        ret = libusb_init(&usb_ctx);
        if (ret != 0) {
            LOGE("libusb_init failed: %d", ret);
            return;
        }
        LOGI("libusb initialized");
    }

    // -----------------------------
    // 2. Wrap Android FD
    // -----------------------------
    ret = libusb_wrap_sys_device(usb_ctx, (intptr_t)fd, &usb_handle);
    if (ret != 0 || usb_handle == NULL) {
        LOGE("libusb_wrap_sys_device failed: %d", ret);
        return;
    }

    LOGI("Successfully wrapped Android FD into libusb handle");

    // -----------------------------
    // 3. Basic test: get device
    // -----------------------------
    libusb_device* dev = libusb_get_device(usb_handle);
    if (!dev) {
        LOGE("Failed to get libusb_device from handle");
        return;
    }

    struct libusb_device_descriptor desc;
    ret = libusb_get_device_descriptor(dev, &desc);
    if (ret != 0) {
        LOGE("Failed to get device descriptor: %d", ret);
        return;
    }

    LOGI("USB Device Descriptor:");
    LOGI("VID: 0x%04x | PID: 0x%04x", desc.idVendor, desc.idProduct);

    // -----------------------------
    // 4. Claim interface (IMPORTANT)
    // -----------------------------
    ret = libusb_claim_interface(usb_handle, 0);
    if (ret != 0) {
        LOGE("Failed to claim interface 0: %d", ret);
        return;
    }

    LOGI("Interface 0 claimed successfully");

    // -----------------------------
    // 5. STOP HERE for now
    // -----------------------------
    LOGI("FD → libusb bridge SUCCESS (ready for rtl-sdr patch)");

}