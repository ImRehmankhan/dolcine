import { MQTT_HOST, MQTT_PORT } from "@env";
import { Message, Client as PahoClient } from "paho-mqtt";
import StorageService from "./StorageService";

class MqttService {
  client = null;
  isConnected = false;
  connectPromise = null;
  useSSL = true;
  retryCount = 0;
  maxRetries = 1000000;
  host = MQTT_HOST || "dolcinetech.com"; // MQTT broker IP from environment
  port = parseInt(MQTT_PORT) || 9443; // WebSocket port for MQTT from environment
  clientId = `react_native_${Math.random().toString(16).substr(2, 8)}`;
  onReconnected = null; // Callback for when connection is restored

  // Initialize MQTT connection
  async connect() {
    // If already connecting, wait for existing connection attempt
    if (this.connectPromise) {
      return this.connectPromise;
    }

    // If already connected, return immediately
    if (this.isConnected && this.client) {
      return Promise.resolve();
    }

    this.connectPromise = new Promise((resolve, reject) => {
      try {
        // Create MQTT client using Secure WebSocket (wss)
        const url = `wss://${this.host}:${this.port}/`;
        console.log(`Trying to connect to MQTT broker at ${url} using wss`);
        try {
          this.client = new PahoClient(url, this.clientId);
        } catch (error) {
          console.error("❌ Failed to create MQTT client:", error);
          this.isConnected = false;
          this.connectPromise = null;
          reject(error);
          return this.connectPromise;
        }

        // Set up event handlers
        this.client.onConnectionLost = (responseObject) => {
          console.log("🔌 MQTT connection lost:", responseObject.errorMessage || "Network disconnected");
          this.isConnected = false;
          this.connectPromise = null;

          // Auto-retry connection if not intentionally disconnected
          if (responseObject.errorCode !== 0 && this.retryCount < this.maxRetries) {
            this.retryCount++;
            // Faster reconnection: 5s, 10s, 15s, then 10s max
            const backoffDelay = Math.min(5000 * Math.min(this.retryCount, 4), 10000);
            console.log(`🔄 Attempting to reconnect in ${backoffDelay}ms... (${this.retryCount}/${this.maxRetries})`);
            setTimeout(() => {
              this.connect().catch((err) => {
                console.log("🔄 Reconnection attempt failed, will retry...");
              });
            }, backoffDelay);
          }
        };

        this.client.onMessageArrived = (message) => {
          console.log("📨 MQTT message received:", message.payloadString);
        };

        // Connection options
        const connectOptions = {
          useSSL: true, // Enable secure WebSocket (wss)
          onSuccess: async () => {
            console.log("✅ MQTT connected successfully");
            this.isConnected = true;
            this.connectPromise = null;
            this.retryCount = 0; // Reset retry count on successful connection

            // Notify LocationTracking that connection is restored
            if (this.onReconnected) {
              try {
                await this.onReconnected();
              } catch (error) {
                console.error("Error in reconnection callback:", error);
              }
            }
            resolve();
          },
          onFailure: (error) => {
            console.log("❌ MQTT connection failed:", error.errorMessage);
            this.isConnected = false;
            this.connectPromise = null;
            reject(new Error(error.errorMessage));
          },
          reconnect: false, // Handle reconnection manually
          keepAliveInterval: 30,
          cleanSession: true,
          timeout: 10,
        };

        // Connect to broker
        this.client.connect(connectOptions);
      } catch (error) {
        console.error("❌ Failed to connect to MQTT:", error);
        this.isConnected = false;
        this.connectPromise = null;
        reject(error);
      }
    });

    return this.connectPromise;
  }

  // Send location data with only required fields
  async sendLocationData(poiId, latitude, longitude, additionalData = {}) {
    try {
      // Ensure connection is established
      if (!this.isConnected || !this.client) {
        console.warn("⚠️ MQTT not connected, attempting to connect...");
        try {
          await this.connect();
        } catch (error) {
          console.error("❌ Failed to connect to MQTT:", error);
        }
        return;
      }

      if (!this.isConnected) {
        console.error("❌ Cannot send location data: MQTT not connected");
        return;
      }

      // Only include the required fields
      const locationData = {
        poiId: poiId,
        carrier: additionalData.carrier || "Unknown", // Network carrier (e.g., T-Mobile)
        status: additionalData.status || "Online", // Always "Online" as requested
        battery: additionalData.battery || 100, // Actual battery percentage
        timestamp: additionalData.timestamp || new Date().toISOString(),
        longitude: longitude,
        latitude: latitude,
      };

      const topic = "dolcine/poi/location";
      const messageStr = JSON.stringify(locationData);

      // Create Paho MQTT message using correct constructor
      const message = new Message(messageStr);
      message.destinationName = topic;
      message.qos = 1;
      message.retained = false;

      let sendSuccess = false;
      try {
        this.client.send(message);
        sendSuccess = true;
      } catch (e) {
        console.error("Error sending location data via MQTT:", e);
        sendSuccess = false;
      }

      // Log the location data send attempt
      await StorageService.logLocationSent(locationData, sendSuccess);

      const now = new Date();
      const formattedTime = now.toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      });
      const milliseconds = now.getMilliseconds().toString().padStart(3, "0");
      console.log(`📡 [${formattedTime}.${milliseconds}] Location data sent to MQTT`);
    } catch (error) {
      console.error("❌ Failed to send location data:", error);

      // Log the failed attempt
      try {
        await StorageService.logLocationSent(
          {
            poiId,
            latitude,
            longitude,
            additionalData,
            error: error.message,
          },
          false
        );
      } catch (logError) {
        console.error("Failed to log error:", logError);
      }

      // Reset connection on error
      this.isConnected = false;
      this.connectPromise = null;
    }
  }

  // Send heartbeat
  // async sendHeartbeat(deviceId) {
  //   if (!this.isConnected || !this.client) {
  //     return;
  //   }

  //   try {
  //     const heartbeatData = {
  //       deviceId: deviceId,
  //       timestamp: new Date().toISOString(),
  //       status: "online",
  //     };

  //     const topic = "dolcine/poi/heartbeat";
  //     const messageStr = JSON.stringify(heartbeatData);

  //     // Create Paho MQTT message using correct constructor
  //     const message = new Message(messageStr);
  //     message.destinationName = topic;
  //     message.qos = 0;
  //     message.retained = false;

  //     this.client.send(message);
  //     console.log("💓 Heartbeat sent");
  //   } catch (error) {
  //     console.error("❌ Failed to send heartbeat:", error);
  //     // Reset connection on error
  //     this.isConnected = false;
  //     this.connectPromise = null;
  //   }
  // }

  // Subscribe to topics
  subscribe(topic, callback = null) {
    if (!this.isConnected || !this.client) {
      console.warn("⚠️ MQTT not connected, cannot subscribe to topic:", topic);
      return;
    }

    try {
      this.client.subscribe(topic);
      console.log("✅ Subscribed to topic:", topic);

      if (callback) {
        // Store callback for this topic
        this.client.onMessageArrived = (message) => {
          if (message.destinationName === topic) {
            callback(message.destinationName, message.payloadString);
          }
          console.log("📨 MQTT message received:", message.payloadString);
        };
      }
    } catch (error) {
      console.error("❌ Failed to subscribe to topic:", error);
    }
  }

  // Disconnect
  disconnect() {
    try {
      if (this.client && this.isConnected) {
        this.retryCount = this.maxRetries; // Prevent auto-reconnect
        this.client.disconnect();
        this.isConnected = false;
        this.connectPromise = null;
        console.log("🔌 MQTT disconnected");
      }
    } catch (error) {
      console.error("❌ Error during disconnect:", error);
    }
  }

  // Check connection status
  getConnectionStatus() {
    return this.isConnected;
  }

  // Force reconnect (useful for manual retry)
  async forceReconnect() {
    this.disconnect();
    this.retryCount = 0;
    await new Promise((resolve) => setTimeout(resolve, 1000)); // Wait before reconnecting
    return this.connect();
  }
}

export default new MqttService();
