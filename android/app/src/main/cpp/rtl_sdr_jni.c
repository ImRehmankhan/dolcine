#include <jni.h>
#include <stdint.h>
#include <limits.h>
#include <stdlib.h>
#include <string.h>
#include <errno.h>
#include <time.h>
#include <dlfcn.h>
#include <pthread.h>
#include <rtl-sdr.h>

rtlsdr_dev_t *dev = NULL;

typedef int (*rtlsdr_open_fd_fn)(rtlsdr_dev_t **, int);

static pthread_t async_thread;
static int async_thread_valid = 0;
static volatile int async_running = 0;
static volatile int async_stopping = 0;
static volatile int async_last_error = 0;

static pthread_mutex_t ring_mutex = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t ring_cond = PTHREAD_COND_INITIALIZER;
static uint8_t *ring_data = NULL;
static int *ring_lengths = NULL;
static int ring_slot_size = 16384;
static int ring_slot_count = 32;
static int ring_head = 0;
static int ring_tail = 0;
static int ring_count = 0;
static uint64_t ring_dropped_buffers = 0;
static uint64_t ring_invalid_buffers = 0;

static void ring_reset_locked(void) {
    ring_head = 0;
    ring_tail = 0;
    ring_count = 0;
    ring_dropped_buffers = 0;
    ring_invalid_buffers = 0;
}

static void ring_free_locked(void) {
    if (ring_data) {
        free(ring_data);
        ring_data = NULL;
    }
    if (ring_lengths) {
        free(ring_lengths);
        ring_lengths = NULL;
    }
    ring_slot_size = 16384;
    ring_slot_count = 32;
    ring_reset_locked();
}

static int ring_init_locked(int slot_count, int slot_size) {
    if (slot_count < 4) slot_count = 4;
    if (slot_size < 1024) slot_size = 1024;

    ring_free_locked();

    ring_data = (uint8_t *) malloc((size_t) slot_count * (size_t) slot_size);
    ring_lengths = (int *) malloc((size_t) slot_count * sizeof(int));
    if (!ring_data || !ring_lengths) {
        ring_free_locked();
        return -2001;
    }

    memset(ring_lengths, 0, (size_t) slot_count * sizeof(int));
    ring_slot_count = slot_count;
    ring_slot_size = slot_size;
    ring_reset_locked();
    return 0;
}

static void stop_async_reader(void) {
    async_stopping = 1;

    if (dev && async_running) {
        rtlsdr_cancel_async(dev);
    }

    if (async_thread_valid) {
        pthread_join(async_thread, NULL);
        async_thread_valid = 0;
    }

    async_running = 0;
    async_stopping = 0;

    pthread_mutex_lock(&ring_mutex);
    pthread_cond_broadcast(&ring_cond);
    pthread_mutex_unlock(&ring_mutex);
}

static void rtlsdr_async_cb(unsigned char *buf, uint32_t len, void *ctx) {
    (void) ctx;
    if (!async_running || async_stopping || !buf || len == 0) {
        return;
    }

    int copy_len = (int) len;

    // Keep I/Q byte pairs aligned and reject obviously invalid callback lengths.
    if (copy_len < 2) {
        pthread_mutex_lock(&ring_mutex);
        ring_invalid_buffers++;
        pthread_mutex_unlock(&ring_mutex);
        return;
    }

    int truncated = 0;
    if (copy_len > ring_slot_size) {
        copy_len = ring_slot_size;
        truncated = 1;
    }

    copy_len &= ~1;
    if (copy_len < 2) {
        pthread_mutex_lock(&ring_mutex);
        ring_invalid_buffers++;
        pthread_mutex_unlock(&ring_mutex);
        return;
    }

    pthread_mutex_lock(&ring_mutex);

    if (!ring_data || !ring_lengths) {
        pthread_mutex_unlock(&ring_mutex);
        return;
    }

    if (ring_count == ring_slot_count) {
        ring_tail = (ring_tail + 1) % ring_slot_count;
        ring_count--;
        ring_dropped_buffers++;
    }

    if (truncated) {
        ring_dropped_buffers++;
    }

    uint8_t *dst = ring_data + ((size_t) ring_head * (size_t) ring_slot_size);
    memcpy(dst, buf, (size_t) copy_len);
    ring_lengths[ring_head] = copy_len;
    ring_head = (ring_head + 1) % ring_slot_count;
    ring_count++;
    pthread_cond_signal(&ring_cond);

    pthread_mutex_unlock(&ring_mutex);
}

static void *async_reader_main(void *arg) {
    int buffer_len = (int) (intptr_t) arg;
    if (buffer_len < 1024) {
        buffer_len = 16384;
    }

    if (!dev) {
        async_last_error = -1;
        async_running = 0;
        return NULL;
    }

    int r = rtlsdr_read_async(dev, rtlsdr_async_cb, NULL, 0, (uint32_t) buffer_len);
    async_last_error = r;
    async_running = 0;
    return NULL;
}

static int nearest_supported_gain_tenth_db(int requested_tenth_db) {
    int count = rtlsdr_get_tuner_gains(dev, NULL);
    if (count <= 0) {
        return requested_tenth_db;
    }

    int *gains = (int *) malloc((size_t) count * sizeof(int));
    if (!gains) {
        return requested_tenth_db;
    }

    int read_count = rtlsdr_get_tuner_gains(dev, gains);
    if (read_count <= 0) {
        free(gains);
        return requested_tenth_db;
    }

    int best = gains[0];
    int best_diff = abs(best - requested_tenth_db);

    for (int i = 1; i < read_count; i++) {
        int diff = abs(gains[i] - requested_tenth_db);
        if (diff < best_diff) {
            best = gains[i];
            best_diff = diff;
        }
    }

    free(gains);
    return best;
}

JNIEXPORT jint JNICALL
Java_com_dolcine_RTLSDRModule_open(JNIEnv *env, jobject thiz, jint index) {
    (void) env;
    (void) thiz;
    if (dev) {
        stop_async_reader();
        rtlsdr_close(dev);
        dev = NULL;
    }

    pthread_mutex_lock(&ring_mutex);
    ring_free_locked();
    pthread_mutex_unlock(&ring_mutex);

    return rtlsdr_open(&dev, (uint32_t) index);
}

JNIEXPORT jint JNICALL
Java_com_dolcine_RTLSDRModule_openWithFd(JNIEnv *env, jobject thiz, jint fd) {
    (void) env;
    (void) thiz;

    if (fd < 0) {
        return -1001;
    }

    if (dev) {
        stop_async_reader();
        rtlsdr_close(dev);
        dev = NULL;
    }

    pthread_mutex_lock(&ring_mutex);
    ring_free_locked();
    pthread_mutex_unlock(&ring_mutex);

    rtlsdr_open_fd_fn open_fd = (rtlsdr_open_fd_fn) dlsym(RTLD_DEFAULT, "rtlsdr_open_fd");
    if (!open_fd) {
        return -1002;
    }

    return open_fd(&dev, (int) fd);
}

JNIEXPORT jint JNICALL
Java_com_dolcine_RTLSDRModule_setFreq(JNIEnv *env, jobject thiz, jint freq) {
    (void) env;
    (void) thiz;
    if (!dev) return -1;
    return rtlsdr_set_center_freq(dev, freq);
}

JNIEXPORT jint JNICALL
Java_com_dolcine_RTLSDRModule_setSampleRateNative(JNIEnv *env, jobject thiz, jint rate) {
    (void) env;
    (void) thiz;
    if (!dev) return -1;
    return rtlsdr_set_sample_rate(dev, rate);
}

JNIEXPORT jint JNICALL
Java_com_dolcine_RTLSDRModule_setGainNative(JNIEnv *env, jobject thiz, jint gain) {
    (void) env;
    (void) thiz;
    if (!dev) return -1;

    if (gain < 0) {
        return rtlsdr_set_tuner_gain_mode(dev, 0);
    }

    int r = rtlsdr_set_tuner_gain_mode(dev, 1);
    if (r < 0) return r;

    int requested_tenth_db = gain * 10;
    int nearest_tenth_db = nearest_supported_gain_tenth_db(requested_tenth_db);
    return rtlsdr_set_tuner_gain(dev, nearest_tenth_db);
}

JNIEXPORT jintArray JNICALL
Java_com_dolcine_RTLSDRModule_getSupportedGainsNative(JNIEnv *env, jobject thiz) {
    (void) thiz;
    if (!dev) {
        return (*env)->NewIntArray(env, 0);
    }

    int count = rtlsdr_get_tuner_gains(dev, NULL);
    if (count <= 0) {
        return (*env)->NewIntArray(env, 0);
    }

    int *gains = (int *) malloc((size_t) count * sizeof(int));
    if (!gains) {
        return (*env)->NewIntArray(env, 0);
    }

    int read_count = rtlsdr_get_tuner_gains(dev, gains);
    if (read_count <= 0) {
        free(gains);
        return (*env)->NewIntArray(env, 0);
    }

    jintArray out = (*env)->NewIntArray(env, read_count);
    if (!out) {
        free(gains);
        return NULL;
    }

    jint *tmp = (jint *) malloc((size_t) read_count * sizeof(jint));
    if (!tmp) {
        free(gains);
        return out;
    }

    for (int i = 0; i < read_count; i++) {
        tmp[i] = gains[i] / 10;
    }
    (*env)->SetIntArrayRegion(env, out, 0, read_count, tmp);

    free(tmp);
    free(gains);
    return out;
}

JNIEXPORT jint JNICALL
Java_com_dolcine_RTLSDRModule_setAgcModeNative(JNIEnv *env, jobject thiz, jint enabled) {
    (void) env;
    (void) thiz;
    if (!dev) return -1;
    return rtlsdr_set_agc_mode(dev, enabled ? 1 : 0);
}

JNIEXPORT jint JNICALL
Java_com_dolcine_RTLSDRModule_resetBufferNative(JNIEnv *env, jobject thiz) {
    (void) env;
    (void) thiz;
    if (!dev) return -1;
    return rtlsdr_reset_buffer(dev);
}

JNIEXPORT jint JNICALL
Java_com_dolcine_RTLSDRModule_startAsyncReadNative(JNIEnv *env, jobject thiz, jint slotCount, jint slotSize) {
    (void) env;
    (void) thiz;

    if (!dev) return -1;
    if (async_running) return 0;

    pthread_mutex_lock(&ring_mutex);
    int init_result = ring_init_locked(slotCount, slotSize);
    pthread_mutex_unlock(&ring_mutex);
    if (init_result != 0) {
        return init_result;
    }

    async_last_error = 0;
    async_stopping = 0;
    async_running = 1;
    int rc = pthread_create(&async_thread, NULL, async_reader_main, (void *) (intptr_t) slotSize);
    if (rc != 0) {
        async_running = 0;
        async_thread_valid = 0;
        return -2002;
    }

    async_thread_valid = 1;
    return 0;
}

JNIEXPORT jint JNICALL
Java_com_dolcine_RTLSDRModule_stopAsyncReadNative(JNIEnv *env, jobject thiz) {
    (void) env;
    (void) thiz;

    if (!dev) {
        stop_async_reader();
        async_running = 0;
        return 0;
    }

    stop_async_reader();
    return async_last_error;
}

JNIEXPORT jint JNICALL
Java_com_dolcine_RTLSDRModule_readAsyncChunkNative(JNIEnv *env, jobject thiz, jbyteArray buffer) {
    (void) thiz;
    if (!buffer) return -1;

    int out_len = (*env)->GetArrayLength(env, buffer);
    if (out_len <= 0) return -1;

    pthread_mutex_lock(&ring_mutex);

    while (ring_data && ring_lengths && ring_count <= 0) {
        if (!async_running || async_stopping) {
            int maybe_error = (async_last_error < 0) ? async_last_error : 0;
            pthread_mutex_unlock(&ring_mutex);
            return maybe_error;
        }

        struct timespec ts;
        clock_gettime(CLOCK_REALTIME, &ts);
        ts.tv_nsec += 40 * 1000 * 1000;
        if (ts.tv_nsec >= 1000000000L) {
            ts.tv_sec += 1;
            ts.tv_nsec -= 1000000000L;
        }

        int wait_result = pthread_cond_timedwait(&ring_cond, &ring_mutex, &ts);
        if (wait_result == ETIMEDOUT && ring_count <= 0) {
            pthread_mutex_unlock(&ring_mutex);
            return 0;
        }
    }

    if (!ring_data || !ring_lengths || ring_count <= 0) {
        pthread_mutex_unlock(&ring_mutex);
        return 0;
    }

    int copy_len = ring_lengths[ring_tail];
    if (copy_len > out_len) {
        copy_len = out_len;
    }

    uint8_t *src = ring_data + ((size_t) ring_tail * (size_t) ring_slot_size);
    ring_tail = (ring_tail + 1) % ring_slot_count;
    ring_count--;

    pthread_mutex_unlock(&ring_mutex);

    (*env)->SetByteArrayRegion(env, buffer, 0, copy_len, (const jbyte *) src);
    return copy_len;
}

JNIEXPORT jint JNICALL
Java_com_dolcine_RTLSDRModule_getDroppedBufferCountNative(JNIEnv *env, jobject thiz) {
    (void) env;
    (void) thiz;

    pthread_mutex_lock(&ring_mutex);
    uint64_t dropped = ring_dropped_buffers;
    pthread_mutex_unlock(&ring_mutex);

    if (dropped > INT32_MAX) {
        return INT32_MAX;
    }
    return (jint) dropped;
}

JNIEXPORT void JNICALL
Java_com_dolcine_RTLSDRModule_close(JNIEnv *env, jobject thiz) {
    (void) env;
    (void) thiz;

    stop_async_reader();

    pthread_mutex_lock(&ring_mutex);
    ring_free_locked();
    pthread_mutex_unlock(&ring_mutex);

    if (dev) {
        rtlsdr_close(dev);
        dev = NULL;
    }
}