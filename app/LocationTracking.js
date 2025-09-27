import { SEND_LOCATION_INTERVAL } from "@env";
import * as Battery from "expo-battery";
import * as Cellular from "expo-cellular";
import * as Location from "expo-location";
import MqttService from "./MqttService";
import StorageService from "./StorageService";

let locationSubscription = null;
let locationTimer = null;
let currentLocation = null;
let currentPoiId = null;
const sendLocationInterval = parseInt(SEND_LOCATION_INTERVAL) || 2000;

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
const sendCurrentLocationData = async () => {
  if (!currentLocation || !currentPoiId) {
    console.warn("⚠️ No location or POI ID available to send");
    return;
  }

  try {
    // Get actual battery level (0-1, convert to percentage)
    const batteryLevel = await Battery.getBatteryLevelAsync();
    const batteryPercentage = Math.round(batteryLevel * 100);

    // Get carrier information
    const carrierName = await Cellular.getCarrierNameAsync();

    const locationData = {
      battery: batteryPercentage,
      carrier: carrierName || "Unknown",
    };

    // Send location data via MQTT with only required fields
    MqttService.sendLocationData(currentPoiId, currentLocation.coords.latitude, currentLocation.coords.longitude, locationData);
  } catch (error) {
    console.error("Error sending location data:", error);
    // Fallback: send location without device info
    if (currentLocation && currentPoiId) {
      MqttService.sendLocationData(currentPoiId, currentLocation.coords.latitude, currentLocation.coords.longitude, {
        battery: 100,
        carrier: "Unknown",
      });
    }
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
    locationSubscription = await Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.Balanced,
        timeInterval: 1000, // Update location every 1 second for accuracy
        distanceInterval: 0, // Update on 1 meter movement
        mayShowUserSettingsDialog: true,
      },
      (location) => {
        // Store the location and send if this is the first fix
        const wasFirstLocation = !currentLocation;
        currentLocation = location;
        console.log("📍 Location updated:", {
          lat: location.coords.latitude.toFixed(6),
          lng: location.coords.longitude.toFixed(6),
          accuracy: location.coords.accuracy?.toFixed(1) + "m",
        });

        // Send location immediately on first GPS fix and start the timer
        if (wasFirstLocation) {
          console.log("🎯 First location fix obtained, sending data");
          sendCurrentLocationData();

          // Now start the timer for regular updates
          locationTimer = setInterval(() => {
            sendCurrentLocationData();
          }, sendLocationInterval);
          console.log(`⏰ Regular location sending started with ${sendLocationInterval} ms interval`);
        }
      }
    );

    // Timer will be started automatically when first location is obtained
    // This prevents sending attempts before GPS gets a fix

    console.log(`✅ Location tracking started, waiting for GPS fix...`);
  } catch (error) {
    console.error("Error starting location tracking:", error);
  }
};

export const stopTrack = () => {
  // Stop location updates
  if (locationSubscription) {
    locationSubscription.remove();
    locationSubscription = null;
    console.log("📍 Location subscription stopped");
  }

  // Stop the timer
  if (locationTimer) {
    clearInterval(locationTimer);
    locationTimer = null;
    console.log("⏰ Location timer stopped");
  }

  // Clear stored data
  currentLocation = null;
  currentPoiId = null;

  // Disconnect MQTT
  MqttService.disconnect();
  console.log("🔌 MQTT disconnected");
};
