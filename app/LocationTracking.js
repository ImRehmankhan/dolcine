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
var sendLocationInterval = parseInt(SEND_LOCATION_INTERVAL) || 15000;
sendLocationInterval = 2000;
const LOCATION_TASK_NAME = "background-location-task";

TaskManager.defineTask(LOCATION_TASK_NAME, async ({ data, error }) => {
  if (error) {
    console.error("❌ Background location task error:", error);
    return;
  }

  if (data) {
    const { locations } = data;
    // iOS might send multiple locations in a batch - only process the most recent one
    const location = locations[locations.length - 1]; // Use last location (most recent)

    if (location) {
      currentLocation = location;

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

export const startTrack = async (poiId = null, deviceId = "user_device_12345") => {
  try {
    // Get POI ID from storage if not provided
    if (!poiId) {
      poiId = await StorageService.getPOIId();
      if (!poiId) {
        console.error("❌ No POI ID available for tracking");
        return;
      }
    }

    currentPoiId = poiId;
    console.log("📍 Starting location tracking with POI ID:", poiId);

    const permissionGranted = await requestPermissions();
    if (!permissionGranted) throw new Error("Location permissions not granted. Please enable location permissions for Dolcine from settings.");

    // Connect to MQTT
    await MqttService.connect();

    // Set up reconnection callback to send queued data
    MqttService.onReconnected = async () => {
      console.log("🔄 MQTT reconnected - checking for queued data");
      await sendQueuedData();
    };

    // Enable background location updates
    await Location.enableNetworkProviderAsync();

    await Location.startLocationUpdatesAsync(LOCATION_TASK_NAME, {
      accuracy: Location.Accuracy.High, // Changed from Highest to High for better battery/accuracy balance
      timeInterval: sendLocationInterval, // This is your 15 second interval
      distanceInterval: 0, // Only update if moved 10 meters (prevents stationary duplicates)
      deferredUpdatesInterval: sendLocationInterval, // Batch updates at this interval
      foregroundService: {
        notificationTitle: "Tracking location",
        notificationBody: "Location tracking is active in the background",
        notificationColor: "#0000FF",
      },
      showsBackgroundLocationIndicator: true,
      pausesUpdatesAutomatically: false, // Don't pause updates when stationary
    });

    console.log(`✅ Location tracking started with ${sendLocationInterval}ms interval`);
  } catch (error) {
    throw new Error("Error starting location tracking. Please try again.");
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
