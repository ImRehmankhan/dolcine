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
const sendLocationInterval = parseInt(SEND_LOCATION_INTERVAL) || 15000;
const LOCATION_TASK_NAME = "background-location-task";

TaskManager.defineTask(LOCATION_TASK_NAME, async ({ data, error }) => {
  if (error) {
    console.error("❌ Background location task error:", error);
    return;
  }

  if (data) {
    const { locations } = data;
    const location = locations[0];
    if (location) {
      currentLocation = location;
      await handleLocationUpdate(location);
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
      const queuedLocations = await StorageService.getQueuedLocations();
      if (queuedLocations?.length > 0) {
        console.log(`📤 Sending ${queuedLocations.length} queued locations`);
        for (const item of queuedLocations) {
          await MqttService.sendLocationData(currentPoiId, item.lat, item.lng, item.meta);
        }
        await StorageService.clearQueuedLocations();
      }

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
        meta: { timestamp: Date.now(), battery: batteryPercentage, carrier: carrierName || "Unknown" },
      });
    }
  } catch (error) {
    console.error("Error handling location update:", error);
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
    if (!permissionGranted) return;

    // Connect to MQTT
    await MqttService.connect();

    // Enable background location updates
    await Location.enableNetworkProviderAsync();

    // Start location updates with high frequency for accurate position
    // locationSubscription = await Location.watchPositionAsync(
    //   {
    //     accuracy: Location.Accuracy.Balanced,
    //     timeInterval: 1000, // Update location every 1 second for accuracy
    //     distanceInterval: 0, // Update on 1 meter movement
    //     mayShowUserSettingsDialog: true,
    //   },
    //   (location) => {
    //     // Store the location and send if this is the first fix
    //     const wasFirstLocation = !currentLocation;
    //     currentLocation = location;
    //     console.log("📍 Location updated:", {
    //       lat: location.coords.latitude.toFixed(6),
    //       lng: location.coords.longitude.toFixed(6),
    //       accuracy: location.coords.accuracy?.toFixed(1) + "m",
    //     });

    //     // Send location immediately on first GPS fix and start the timer
    //     if (wasFirstLocation) {
    //       console.log("🎯 First location fix obtained, sending data");
    //       sendCurrentLocationData();

    //       // Now start the timer for regular updates
    //       locationTimer = setInterval(() => {
    //         sendCurrentLocationData();
    //       }, sendLocationInterval);
    //       console.log(`⏰ Regular location sending started with ${sendLocationInterval} ms interval`);
    //     }
    //   }
    // );

    await Location.startLocationUpdatesAsync(LOCATION_TASK_NAME, {
      accuracy: Location.Accuracy.Highest,
      timeInterval: sendLocationInterval,
      distanceInterval: 0,
      foregroundService: {
        notificationTitle: "Tracking location",
        notificationBody: "Location tracking is active in the background",
        notificationColor: "#0000FF",
      },
      showsBackgroundLocationIndicator: true,
    });

    // Timer will be started automatically when first location is obtained
    // This prevents sending attempts before GPS gets a fix

    console.log(`✅ Location tracking started, waiting for GPS fix...`);
  } catch (error) {
    console.error("Error starting location tracking:", error);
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
    await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
    console.log("📍 Background location updates stopped");

    MqttService.disconnect();
    console.log("🔌 MQTT disconnected");
  } catch (error) {
    console.error("Error stopping location tracking:", error);
  }
};
