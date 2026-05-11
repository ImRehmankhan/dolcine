#include <jni.h>
#include <string>
#include <android/log.h>
#include <stdint.h>
#include "rtl-sdr.h"

#define LOG_TAG "RTL-SDR-JNI"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, LOG_TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)

// ================= GLOBAL =================
static rtlsdr_dev_t* dev = nullptr;
static volatile bool is_running = false;

// ================= JNI TEST =================
extern "C"
JNIEXPORT jstring JNICALL
Java_com_dolcine_NativeBridge_stringFromJNI(JNIEnv* env, jobject) {

    std::string msg = "RTL-SDR Native Engine Ready";
    return env->NewStringUTF(msg.c_str());
}

// ================= OPEN SDR =================
extern "C"
JNIEXPORT jint JNICALL
Java_com_dolcine_NativeBridge_openSdr(JNIEnv* env, jobject, jint index)
{
    LOGI("Opening RTL-SDR device index=%d", index);

    int r = rtlsdr_open(&dev, (uint32_t)index);

    if (r < 0 || dev == nullptr) {
        LOGE("rtlsdr_open failed: %d", r);
        return -1;
    }

    LOGI("RTL-SDR OPEN SUCCESS");

    rtlsdr_set_sample_rate(dev, 2048000);
    rtlsdr_set_center_freq(dev, 100100000);
    rtlsdr_set_tuner_gain_mode(dev, 1);

    return 0;
}

// ================= CALLBACK =================
void callback(unsigned char *buf, uint32_t len, void *ctx)
{
    LOGI("IQ samples received: %u", len);
}

// ================= START STREAM =================
extern "C"
JNIEXPORT void JNICALL
Java_com_dolcine_NativeBridge_startStream(JNIEnv*, jobject)
{
    if (!dev) {
        LOGE("Device not opened");
        return;
    }

    LOGI("Starting async stream...");

    rtlsdr_reset_buffer(dev);
    rtlsdr_read_async(dev, callback, nullptr, 0, 0);
}

// ================= STOP STREAM =================
extern "C"
JNIEXPORT void JNICALL
Java_com_dolcine_NativeBridge_stopStream(JNIEnv*, jobject)
{
    if (!dev) return;

    LOGI("Stopping stream...");

    rtlsdr_cancel_async(dev);
    rtlsdr_close(dev);
    dev = nullptr;

    LOGI("RTL-SDR stopped");
}