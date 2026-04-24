cmake_minimum_required(VERSION 3.10)

project(rtl_sdr_jni)

add_library(
    rtl_sdr_jni
    SHARED
    rtl_sdr_jni.c
)
include_directories(
    ${CMAKE_SOURCE_DIR}/include
)
add_library(rtlsdr SHARED IMPORTED)

set(RTLSDR_SO_PATH ${CMAKE_SOURCE_DIR}/../../../libs/librtlsdr.so)

if(NOT EXISTS ${RTLSDR_SO_PATH})
    message(FATAL_ERROR "Missing prebuilt librtlsdr.so at ${RTLSDR_SO_PATH}")
endif()

set_target_properties(rtlsdr PROPERTIES
    IMPORTED_LOCATION
    ${RTLSDR_SO_PATH}
)

find_library(log-lib log)
find_library(dl-lib dl)

target_link_libraries(
    rtl_sdr_jni
    rtlsdr
    ${log-lib}
    ${dl-lib}
)