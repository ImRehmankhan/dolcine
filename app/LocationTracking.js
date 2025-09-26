import * as Battery from "expo-battery";
import * as Cellular from "expo-cellular";
import * as Location from "expo-location";
import MqttService from "./MqttService";
import StorageService from "./StorageService";

let locationSubscription = null;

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

    console.log("📍 Starting location tracking with POI ID:", poiId);

    const permissionGranted = await requestPermissions();
    if (!permissionGranted) return;

    // Connect to MQTT
    await MqttService.connect();

    // Enable background location updates
    await Location.enableNetworkProviderAsync();

    // Start location updates every 3 minutes (180000 ms)
    locationSubscription = await Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.Balanced,
        timeInterval: 10000, // 3 minutes
        distanceInterval: 0,
        mayShowUserSettingsDialog: true,
      },
      async (location) => {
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

          // console.log("📍 Current position:", {
          //   latitude: location.coords.latitude,
          //   longitude: location.coords.longitude,
          //   battery: batteryPercentage + "%",
          //   carrier: carrierName || "Unknown"
          // });

          // Send location data via MQTT with only required fields
          MqttService.sendLocationData(poiId, location.coords.latitude, location.coords.longitude, locationData);
        } catch (error) {
          console.error("Error getting device info:", error);
          // Fallback: send location without device info
          MqttService.sendLocationData(poiId, location.coords.latitude, location.coords.longitude, {
            battery: null,
            carrier: null,
          });
        }
      }
    );

    console.log("✅ Location tracking started with MQTT integration");
  } catch (error) {
    console.error("Error starting location tracking:", error);
  }
};

export const stopTrack = () => {
  if (locationSubscription) {
    locationSubscription.remove();
    locationSubscription = null;
    console.log("Location tracking stopped");
  }

  MqttService.disconnect();
  console.log("MQTT disconnected");
};
