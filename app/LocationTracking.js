import * as Location from "expo-location";
import MqttService from "./MqttService";

let locationSubscription = null;
let heartbeatInterval = null;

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

export const startTrack = async (poiId = "6892450ac9b90f459b088729", deviceId = "user_device_12345") => {
  try {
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
        timeInterval: 180000, // 3 minutes
        distanceInterval: 10,
        mayShowUserSettingsDialog: true,
      },
      (location) => {
        const locationData = {
          latitude: location.coords.latitude,
          longitude: location.coords.longitude,
          accuracy: location.coords.accuracy || 10,
          speed: location.coords.speed || 0,
          heading: location.coords.heading || 0,
          altitude: location.coords.altitude || 0,
          timestamp: new Date().toISOString(),
          deviceId: deviceId,
        };

        console.log("📍 Current position:", locationData);

        // Send location data via MQTT
        MqttService.sendLocationData(poiId, locationData.latitude, locationData.longitude, locationData);
      }
    );

    // Send heartbeat every minute
    heartbeatInterval = setInterval(() => {
      MqttService.sendHeartbeat(deviceId);
    }, 60000); // 1 minute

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

  if (heartbeatInterval) {
    clearInterval(heartbeatInterval);
    heartbeatInterval = null;
    console.log("Heartbeat stopped");
  }

  MqttService.disconnect();
  console.log("MQTT disconnected");
};
