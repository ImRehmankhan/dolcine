cmake_minimum_required(VERSION 3.10.2)

project("native-lib")

add_library(native-lib SHARED native-lib.cpp)

find_library(log-lib log)
find_library(android-lib android)

# -----------------------
# libusb (prebuilt)
# -----------------------
add_library(libusb SHARED IMPORTED)
set_target_properties(libusb PROPERTIES
    IMPORTED_LOCATION
    ${CMAKE_SOURCE_DIR}/../jniLibs/${ANDROID_ABI}/libusb1.0.so
)

# -----------------------
# rtl-sdr (prebuilt)
# -----------------------
add_library(rtlsdr SHARED IMPORTED)
set_target_properties(rtlsdr PROPERTIES
    IMPORTED_LOCATION
    ${CMAKE_SOURCE_DIR}/../jniLibs/${ANDROID_ABI}/librtlsdr.so
)

# -----------------------
# include headers
# -----------------------
target_include_directories(native-lib PRIVATE
    ${CMAKE_SOURCE_DIR}/include
    ${CMAKE_SOURCE_DIR}/rtl-sdr/include
    ${CMAKE_SOURCE_DIR}/libusb/include 
)

# -----------------------
# link libraries
# -----------------------
target_link_libraries(native-lib
    ${log-lib}
    ${android-lib}
    rtlsdr
    libusb
)