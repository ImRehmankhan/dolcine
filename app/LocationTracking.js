import { SEND_LOCATION_INTERVAL } from "@env";
import * as Battery from "expo-battery";
import * as Cellular from "expo-cellular";
import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import MqttService from "./MqttService";
import StorageService from "./StorageService";

let locationSubscription = null;
let locationTimer = null;
let currentLocation = null;
let currentPoiId = null;
let lastSentTimestamp = 0; // Track when we last sent data
let networkCheckTimer = null; // Timer to periodically check network and send queued data
var sendLocationInterval = parseInt(SEND_LOCATION_INTERVAL) || 15000;
sendLocationInterval = 15000;
const LOCATION_TASK_NAME = "background-location-task";
const NETWORK_CHECK_INTERVAL = 15000; // Check network every 15 seconds in background

TaskManager.defineTask(LOCATION_TASK_NAME, async ({ data, error }) => {
  if (error) {
    console.error("❌ Background location task error:", error);
    return;
  }

  if (data) {
    await StorageService.logOnUpdateLocation(new Date().toISOString());
    const { locations } = data;
    // iOS might send multiple locations in a batch - only process the most recent one
    const location = locations[locations.length - 1]; // Use last location (most recent)

    if (location) {
      currentLocation = location;

      // Try to ensure MQTT is connected (will reconnect if disconnected)
      try {
        if (!MqttService.isConnected) {
          console.log("🔄 MQTT not connected in background, attempting reconnection...");
          await MqttService.connect();
          // If reconnected, send any queued data
          if (MqttService.isConnected) {
            await sendQueuedData();
          }
        }
      } catch (error) {
        console.log("⚠️ MQTT reconnection failed in background:", error.message);
      }

      // Prevent duplicate sends - ensure minimum interval between sends
      const now = Date.now();
      const timeSinceLastSend = now - lastSentTimestamp;

      if (timeSinceLastSend >= sendLocationInterval * 0.9) {
        // 90% of interval to account for timing variations
        console.log(`                                   ${timeSinceLastSend}ms since last send`);
        lastSentTimestamp = now;
        await handleLocationUpdate(location);
      } else {
        console.log(`⏭️ Skipping location update - too soon (${timeSinceLastSend}ms < ${sendLocationInterval}ms)`);
      }
    }
  }
});

const requestPermissions = async () => {
  let { status: foregroundStatus } = await Location.requestForegroundPermissionsAsync();
  if (foregroundStatus !== "granted") {
    console.error("Foreground location permission denied");
    return false;
  }

  let { status: backgroundStatus } = await Location.requestBackgroundPermissionsAsync();
  if (backgroundStatus !== "granted") {
    console.error("Background location permission denied");
    return false;
  }

  return true;
};

// Function to send current location data
const sendCurrentLocationData = async (location = currentLocation) => {
  if (!location || !currentPoiId) {
    console.warn("⚠️ No location or POI ID available to send");
    return;
  }

  try {
    const batteryLevel = await Battery.getBatteryLevelAsync();
    const batteryPercentage = Math.round(batteryLevel * 100);
    const carrierName = await Cellular.getCarrierNameAsync();

    const locationData = {
      battery: batteryPercentage,
      carrier: carrierName || "Unknown",
    };

    // Log before sending to MQTT
    await StorageService.logBeforeMqtt(new Date().toISOString(), "Online");

    await MqttService.sendLocationData(currentPoiId, location.coords.latitude, location.coords.longitude, locationData);
  } catch (error) {
    console.error("Error sending location data:", error);
  }
};

const handleLocationUpdate = async (location) => {
  try {
    const isConnected = await MqttService.isConnected;

    if (isConnected) {
      // Send queued data first
      await sendQueuedData();

      // Then send the current location
      await sendCurrentLocationData(location);
    } else {
      console.warn("📴 No network — saving location locally");
      const batteryLevel = await Battery.getBatteryLevelAsync();
      const batteryPercentage = Math.round(batteryLevel * 100);
      const carrierName = await Cellular.getCarrierNameAsync();

      // Log before saving offline data
      await StorageService.logBeforeMqtt(new Date().toISOString(), "Offline");

      await StorageService.saveQueuedLocation({
        lat: location.coords.latitude,
        lng: location.coords.longitude,
        meta: { timestamp: new Date().toISOString(), battery: batteryPercentage, carrier: carrierName || "Unknown", status: "Offline" },
      });
    }
  } catch (error) {
    console.error("Error handling location update:", error);
  }
};

// Helper function to send queued data
const sendQueuedData = async () => {
  try {
    const queuedLocations = await StorageService.getQueuedLocations();
    if (queuedLocations?.length > 0) {
      console.log(`📤 Sending ${queuedLocations.length} queued locations`);
      for (const item of queuedLocations) {
        await MqttService.sendLocationData(currentPoiId, item.lat, item.lng, item.meta);
      }
      await StorageService.clearQueuedLocations();
    }
  } catch (error) {
    console.error("Error sending queued data:", error);
  }
};

// Periodically check network and attempt to send queued data
const startNetworkCheck = () => {
  if (networkCheckTimer) {
    clearInterval(networkCheckTimer);
  }

  networkCheckTimer = setInterval(async () => {
    try {
      // Check if we have queued locations
      const queuedLocations = await StorageService.getQueuedLocations();
      if (queuedLocations?.length > 0) {
        console.log(`🔍 Found ${queuedLocations.length} queued locations, checking network...`);

        // Try to reconnect if not connected
        if (!MqttService.isConnected) {
          try {
            await MqttService.connect();
          } catch (error) {
            console.log("⚠️ Network check: MQTT connection failed, will retry later");
            return;
          }
        }

        // If connected, send queued data
        if (MqttService.isConnected) {
          await sendQueuedData();
        }
      }
    } catch (error) {
      console.error("Error in network check:", error);
    }
  }, NETWORK_CHECK_INTERVAL);

  console.log(`🔍 Network check started (every ${NETWORK_CHECK_INTERVAL}ms)`);
};

const stopNetworkCheck = () => {
  if (networkCheckTimer) {
    clearInterval(networkCheckTimer);
    networkCheckTimer = null;
    console.log("🔍 Network check stopped");
  }
};

export const startTrack = async (poiId = null, deviceId = "user_device_12345") => {
  try {
    // Get POI ID from storage if not provided
    if (!poiId) {
      poiId = await StorageService.getPOIId();
      if (!poiId) {
        throw new Error("POI ID is missing. Please log out and log in again.");
      }
    }

    currentPoiId = poiId;
    console.log("📍 Starting location tracking with POI ID:", poiId);

    // Check location permissions
    const permissionGranted = await requestPermissions();
    if (!permissionGranted) {
      throw new Error("Location permissions not granted. Please enable location permissions for Dolcine from settings.");
    }

    // Connect to MQTT with proper error handling
    try {
      await MqttService.connect();
    } catch (mqttError) {
      console.error("❌ MQTT connection error:", mqttError);

      // Parse error message to provide specific feedback
      const errorMsg = mqttError.message?.toLowerCase() || "";

      // Network/DNS errors - likely internet issue
      if (errorMsg.includes("network") || errorMsg.includes("dns") || errorMsg.includes("unreachable")) {
        throw new Error("No internet connection. Please check your network settings and try again.");
      }
      // WebSocket/Connection refused - likely server is down
      else if (errorMsg.includes("websocket") || errorMsg.includes("refused") || errorMsg.includes("econnrefused")) {
        throw new Error("Unable to reach tracking server. The server may be temporarily unavailable. Please try again later.");
      }
      // Timeout errors - server not responding
      else if (errorMsg.includes("timeout") || errorMsg.includes("timed out")) {
        throw new Error("Connection timeout. The server is not responding. Please try again later.");
      }
      // Socket errors - could be either network or server
      else if (errorMsg.includes("socket") || errorMsg.includes("amqjs")) {
        throw new Error("Connection failed. Please check your internet connection or try again later.");
      }
      // Generic fallback
      else {
        throw new Error(`Connection error: ${mqttError.message || "Please check your internet connection and try again."}`);
      }
    }

    // Set up reconnection callback to send queued data
    MqttService.onReconnected = async () => {
      console.log("🔄 MQTT reconnected - checking for queued data");
      await sendQueuedData();
    };

    // Enable background location updates
    try {
      await Location.enableNetworkProviderAsync();
    } catch (locationError) {
      console.error("❌ Location service error:", locationError);
      throw new Error("Unable to enable location services. Please ensure location services are enabled on your device.");
    }

    // Start location tracking
    try {
      await Location.startLocationUpdatesAsync(LOCATION_TASK_NAME, {
        accuracy: Location.Accuracy.Highest,
        timeInterval: sendLocationInterval,
        distanceInterval: 0,
        foregroundService: {
          notificationTitle: "Tracking location",
          notificationBody: "Location tracking is active in the background",
          notificationColor: "#002F6C",
        },
        showsBackgroundLocationIndicator: true,
        pausesUpdatesAutomatically: false,
      });
    } catch (trackingError) {
      console.error("❌ Location tracking error:", trackingError);
      throw new Error("Failed to start location tracking. Please try again.");
    }

    // Start periodic network check to handle reconnection in background
    startNetworkCheck();

    console.log(`✅ Location tracking started with ${sendLocationInterval}ms interval`);
  } catch (error) {
    console.error("❌ Error starting track:", error);
    // Re-throw the error (it should already have a user-friendly message)
    throw error;
  }
};

// for checking in main page if task has started or no.
export const isTrackingActive = async () => {
  try {
    const hasStarted = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
    return hasStarted;
  } catch (error) {
    console.error("Error checking tracking status:", error);
    return false;
  }
};

export const stopTrack = async () => {
  try {
    const isRegistered = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
    if (isRegistered) {
      await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
      console.log("📍 Background location updates stopped");
    }

    if (locationTimer) {
      clearInterval(locationTimer);
      locationTimer = null;
    }

    // Stop network check
    stopNetworkCheck();

    MqttService.onReconnected = null; // Clear the callback
    MqttService.disconnect();
    console.log("🔌 MQTT disconnected");

    // Reset state
    lastSentTimestamp = 0;
    currentLocation = null;
    currentPoiId = null;
  } catch (error) {
    console.error("Error stopping location tracking:", error);
  }
};
