cmake_minimum_required(VERSION 3.18.1)
PROJECT("rtlSdrAndroid" C)

# Add librtlsdr subdirectory
ADD_SUBDIRECTORY(librtlsdr)

# Collect all C source files
FILE(GLOB_RECURSE SOURCES_LIB "src/*.c")

# Compiler flags
SET(CMAKE_C_FLAGS "-Wall -std=c99")
SET(CMAKE_C_FLAGS_DEBUG "-g -DDEBUG")
SET(CMAKE_C_FLAGS_RELEASE "-O1 -DNDEBUG")

# Find Android logging library
FIND_LIBRARY(LOG_LIB log)

# Create native library
ADD_LIBRARY(${PROJECT_NAME} SHARED ${SOURCES_LIB})

# Include directories
TARGET_INCLUDE_DIRECTORIES(${PROJECT_NAME} PRIVATE 
    src
    librtlsdr/include
)

# Link libraries
TARGET_LINK_LIBRARIES(${PROJECT_NAME}
    ${LOG_LIB}
    librtlsdr
)