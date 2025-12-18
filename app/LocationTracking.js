import * as Location from "expo-location";
import * as Notifications from "expo-notifications";
import { NativeModules } from "react-native";
import StorageService from "./StorageService";
const { SimpleNotificationModule } = NativeModules;

let currentPoiId = null;

const requestPermissions = async () => {
  let { status: foregroundStatus } = await Location.requestForegroundPermissionsAsync();
  if (foregroundStatus !== "granted") {
    console.error("Foreground location permission denied");
    throw new Error("Location permission is required. Please enable location access for this app from settings.");
  }

  let { status: backgroundStatus } = await Location.requestBackgroundPermissionsAsync();
  if (backgroundStatus !== "granted") {
    console.error("Background location permission denied");
    throw new Error(
      "This app needs location access all the time to track your location in the background. Please enable 'Allow all the time' location permission from settings."
    );
  }

  // Request notification permissions
  const { status: notificationStatus } = await Notifications.requestPermissionsAsync();
  if (notificationStatus !== "granted") {
    console.error("Notification permission denied");
    throw new Error("Please enable notifications for this app from settings to receive location tracking updates.");
  }

  return true;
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

    // Check location and notification permissions
    await requestPermissions();

    SimpleNotificationModule.startTrack(currentPoiId);
  } catch (error) {
    console.error("❌ Error starting track:", error);
    // Re-throw the error (it should already have a user-friendly message)
    throw error;
  }
};

// for checking in main page if task has started or no.
export const isTrackingActive = async () => {
  try {
    const isActive = await SimpleNotificationModule.isTrackingActive();
    return isActive;
  } catch (error) {
    console.error("Error checking tracking status:", error);
    return false;
  }
};

export const stopTrack = async () => {
  try {
    SimpleNotificationModule.stopTrack();
  } catch (error) {
    console.error("Error stopping location tracking:", error);
  }
};
