import AsyncStorage from "@react-native-async-storage/async-storage";

// Storage Service for managing POI ID and user data
class StorageService {
  constructor() {
    this.POI_ID_KEY = "@dolcine_poi_id";
    this.USER_EMAIL_KEY = "@dolcine_user_email";
    this.LOGIN_TIMESTAMP_KEY = "@dolcine_login_timestamp";
  }

  /**
   * Store POI ID in local database
   * @param {string} poiId - The POI ID received from API
   * @param {string} email - User's email for reference
   * @returns {Promise<boolean>} - Success status
   */
  async storePOIId(poiId, email = null) {
    try {
      await AsyncStorage.setItem(this.POI_ID_KEY, poiId);

      if (email) {
        await AsyncStorage.setItem(this.USER_EMAIL_KEY, email);
      }

      // Store login timestamp
      await AsyncStorage.setItem(this.LOGIN_TIMESTAMP_KEY, new Date().toISOString());

      console.log("✅ POI ID stored successfully:", poiId);
      return true;
    } catch (error) {
      console.error("❌ Failed to store POI ID:", error);
      return false;
    }
  }

  /**
   * Retrieve POI ID from local database
   * @returns {Promise<string|null>} - POI ID or null if not found
   */
  async getPOIId() {
    try {
      const poiId = await AsyncStorage.getItem(this.POI_ID_KEY);
      // console.log("📱 Retrieved POI ID from storage:", poiId || "Not found");
      return poiId;
    } catch (error) {
      console.error("❌ Failed to retrieve POI ID:", error);
      return null;
    }
  }

  /**
   * Check if user is logged in (has valid POI ID)
   * @returns {Promise<boolean>} - True if logged in
   */
  async isLoggedIn() {
    const poiId = await this.getPOIId();
    return poiId !== null;
  }

  /**
   * Get user's stored email
   * @returns {Promise<string|null>} - Email or null if not found
   */
  async getUserEmail() {
    try {
      const email = await AsyncStorage.getItem(this.USER_EMAIL_KEY);
      return email;
    } catch (error) {
      console.error("❌ Failed to retrieve user email:", error);
      return null;
    }
  }

  /**
   * Get login timestamp
   * @returns {Promise<string|null>} - ISO timestamp or null
   */
  async getLoginTimestamp() {
    try {
      const timestamp = await AsyncStorage.getItem(this.LOGIN_TIMESTAMP_KEY);
      return timestamp;
    } catch (error) {
      console.error("❌ Failed to retrieve login timestamp:", error);
      return null;
    }
  }

  /**
   * Clear all stored data (logout)
   * @returns {Promise<boolean>} - Success status
   */
  async clearUserData() {
    try {
      await AsyncStorage.multiRemove([this.POI_ID_KEY, this.USER_EMAIL_KEY, this.LOGIN_TIMESTAMP_KEY]);
      console.log("✅ User data cleared successfully");
      return true;
    } catch (error) {
      console.error("❌ Failed to clear user data:", error);
      return false;
    }
  }

  /**
   * Get all stored user data
   * @returns {Promise<{poiId: string|null, email: string|null, loginTimestamp: string|null}>}
   */
  async getAllUserData() {
    try {
      const [poiId, email, loginTimestamp] = await AsyncStorage.multiGet([this.POI_ID_KEY, this.USER_EMAIL_KEY, this.LOGIN_TIMESTAMP_KEY]);

      return {
        poiId: poiId[1],
        email: email[1],
        loginTimestamp: loginTimestamp[1],
      };
    } catch (error) {
      console.error("❌ Failed to retrieve user data:", error);
      return {
        poiId: null,
        email: null,
        loginTimestamp: null,
      };
    }
  }

  /**
   * Check if login is still valid (optional: implement expiration)
   * @param {number} maxAgeHours - Maximum age in hours (default: 24 hours)
   * @returns {Promise<boolean>} - True if login is still valid
   */
  async isLoginValid(maxAgeHours = 24) {
    try {
      const poiId = await this.getPOIId();
      if (!poiId) return false;

      const loginTimestamp = await this.getLoginTimestamp();
      if (!loginTimestamp) return true; // If no timestamp, assume valid

      const loginTime = new Date(loginTimestamp);
      const currentTime = new Date();
      const ageInHours = (currentTime - loginTime) / (1000 * 60 * 60);

      return ageInHours < maxAgeHours;
    } catch (error) {
      console.error("❌ Failed to check login validity:", error);
      return false;
    }
  }

  /**
   * Update POI ID (if user changes or refreshes login)
   * @param {string} newPoiId - New POI ID
   * @returns {Promise<boolean>} - Success status
   */
  async updatePOIId(newPoiId) {
    try {
      await AsyncStorage.setItem(this.POI_ID_KEY, newPoiId);
      await AsyncStorage.setItem(this.LOGIN_TIMESTAMP_KEY, new Date().toISOString());
      console.log("✅ POI ID updated successfully:", newPoiId);
      return true;
    } catch (error) {
      console.error("❌ Failed to update POI ID:", error);
      return false;
    }
  }

  /**
   * Save a location to the offline queue (when MQTT/network is unavailable)
   * @param {{lat:number, lng:number, meta?:object}} locationData
   */
  async saveQueuedLocation(locationData) {
    try {
      const existingQueue = JSON.parse(await AsyncStorage.getItem("@dolcine_offline_queue")) || [];
      existingQueue.push(locationData);
      await AsyncStorage.setItem("@dolcine_offline_queue", JSON.stringify(existingQueue));
      console.log("💾 Location saved to offline queue:", locationData);
    } catch (error) {
      console.error("❌ Failed to save queued location:", error);
    }
  }

  /**
   * Retrieve all queued locations
   * @returns {Promise<Array<{lat:number, lng:number, meta?:object}>>}
   */
  async getQueuedLocations() {
    try {
      const data = await AsyncStorage.getItem("@dolcine_offline_queue");
      return data ? JSON.parse(data) : [];
    } catch (error) {
      console.error("❌ Failed to get queued locations:", error);
      return [];
    }
  }

  /**
   * Clear all queued locations (after successful resend)
   */
  async clearQueuedLocations() {
    try {
      await AsyncStorage.removeItem("@dolcine_offline_queue");
      console.log("🧹 Cleared offline location queue");
    } catch (error) {
      console.error("❌ Failed to clear queued locations:", error);
    }
  }

  /**
   * Log location data sent to MQTT for debugging purposes
   * @param {object} locationData - The location data that was sent
   * @param {boolean} success - Whether the send was successful
   * @returns {Promise<void>}
   */
  async logLocationSent(locationData, success = true) {
    console.log(locationData.status);
    try {
      const logEntry = {
        log_time: new Date().toISOString(),
        success,
        timestamp: locationData.timestamp,
        status: locationData.status,
      };

      // Retrieve existing logs
      const existingLogs = JSON.parse(await AsyncStorage.getItem("@dolcine_location_logs")) || [];

      // Add new log entry
      existingLogs.push(logEntry);

      await AsyncStorage.setItem("@dolcine_location_logs", JSON.stringify(existingLogs));
    } catch (error) {
      console.error("❌ Failed to log location data:", error);
    }
  }

  /**
   * Log when data is prepared before being sent to MQTT
   * @param {string} timestamp - The timestamp of the location data being prepared
   * @returns {Promise<void>}
   */
  async logBeforeMqtt(timestamp, status) {
    try {
      const logEntry = {
        log_time: new Date().toISOString(),
        timestamp,
        status,
      };

      // Retrieve existing logs
      const existingLogs = JSON.parse(await AsyncStorage.getItem("@dolcine_before_mqtt_logs")) || [];

      // Add new log entry
      existingLogs.push(logEntry);

      await AsyncStorage.setItem("@dolcine_before_mqtt_logs", JSON.stringify(existingLogs));
    } catch (error) {
      console.error("❌ Failed to log before MQTT:", error);
    }
  }

  async logOnUpdateLocation(timestamp) {
    try {
      const logEntry = {
        log_time: new Date().toISOString(),
        timestamp,
      };

      // Retrieve existing logs
      const existingLogs = JSON.parse(await AsyncStorage.getItem("@dolcine_on_update_location_logs")) || [];

      // Add new log entry
      existingLogs.push(logEntry);

      await AsyncStorage.setItem("@dolcine_on_update_location_logs", JSON.stringify(existingLogs));
    } catch (error) {
      console.error("❌ Failed to log before MQTT:", error);
    }
  }
}

export default new StorageService();
