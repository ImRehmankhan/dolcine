import { NativeEventEmitter, NativeModules } from "react-native";

const { RTLSDRModule } = NativeModules;

class RTLSDRService {
  constructor() {
    this.eventEmitter = new NativeEventEmitter(RTLSDRModule);
    this.isConnected = false;
    this.currentDevice = null;
    this.listeners = {};
    this.setupEventListeners();
  }

  setupEventListeners() {
    this.eventEmitter.addListener("onDeviceAttached", (device) => {
      console.log("📡 RTL-SDR device attached:", device);
      this.emitEvent("deviceAttached", device);
    });

    this.eventEmitter.addListener("onDeviceDetached", (device) => {
      console.log("📡 RTL-SDR device detached:", device);
      this.emitEvent("deviceDetached", device);
    });

    this.eventEmitter.addListener("onDeviceConnected", (device) => {
      console.log("📡 RTL-SDR device connected:", device);
      this.currentDevice = device;
      this.isConnected = true;
      this.emitEvent("deviceConnected", device);
    });

    this.eventEmitter.addListener("onDeviceOpened", (device) => {
      console.log("📡 RTL-SDR device opened");
      this.emitEvent("deviceOpened", device);
    });

    this.eventEmitter.addListener("onPermissionDenied", (device) => {
      console.log("📡 RTL-SDR permission denied");
      this.emitEvent("permissionDenied", device);
    });

    this.eventEmitter.addListener("onReceivingStarted", () => {
      console.log("📡 Signal reception started");
      this.emitEvent("receivingStarted", {});
    });

    this.eventEmitter.addListener("onReceivingStopped", () => {
      console.log("📡 Signal reception stopped");
      this.emitEvent("receivingStopped", {});
    });

    this.eventEmitter.addListener("onSamplesReceived", (data) => {
      this.emitEvent("samplesReceived", data);
    });

    this.eventEmitter.addListener("onError", (error) => {
      console.error("📡 RTL-SDR error:", error);
      this.emitEvent("error", error);
    });
  }

  emitEvent(eventName, data) {
    if (this.listeners[eventName]) {
      this.listeners[eventName].forEach((callback) => {
        try {
          callback(data);
        } catch (error) {
          console.error(`Error in ${eventName} listener:`, error);
        }
      });
    }
  }

  on(eventName, callback) {
    if (!this.listeners[eventName]) {
      this.listeners[eventName] = [];
    }
    this.listeners[eventName].push(callback);

    // Return unsubscribe function
    return () => {
      this.listeners[eventName] = this.listeners[eventName].filter((cb) => cb !== callback);
    };
  }

  async scanDevices() {
    try {
      const devices = await RTLSDRModule.scanDevices();
      console.log("📡 Found devices:", devices);
      return devices || [];
    } catch (error) {
      console.error("📡 Error scanning devices:", error);
      throw error;
    }
  }

  async connectDevice(deviceName) {
    try {
      const result = await RTLSDRModule.connectDevice(deviceName);
      console.log("📡 Connect result:", result);
      return result;
    } catch (error) {
      console.error("📡 Error connecting device:", error);
      throw error;
    }
  }

  async setFrequency(frequency) {
    try {
      if (frequency < 24000000 || frequency > 1700000000) {
        throw new Error(`Invalid frequency: ${frequency}. Must be between 24 MHz and 1.7 GHz`);
      }
      const result = await RTLSDRModule.setFrequency(frequency);
      console.log("📡 Frequency set:", this.formatFrequency(frequency));
      return result;
    } catch (error) {
      console.error("📡 Error setting frequency:", error);
      throw error;
    }
  }

  async setSampleRate(sampleRate) {
    try {
      const result = await RTLSDRModule.setSampleRate(sampleRate);
      console.log("📡 Sample rate set:", this.formatFrequency(sampleRate));
      return result;
    } catch (error) {
      console.error("📡 Error setting sample rate:", error);
      throw error;
    }
  }

  async setGain(gain) {
    try {
      const result = await RTLSDRModule.setGain(gain);
      console.log("📡 Gain set:", gain === -1 ? "auto" : gain);
      return result;
    } catch (error) {
      console.error("📡 Error setting gain:", error);
      throw error;
    }
  }

  async startReceiving() {
    try {
      const result = await RTLSDRModule.startReceiving();
      console.log("📡 Reception started");
      return result;
    } catch (error) {
      console.error("📡 Error starting reception:", error);
      throw error;
    }
  }

  async stopReceiving() {
    try {
      const result = await RTLSDRModule.stopReceiving();
      console.log("📡 Reception stopped");
      return result;
    } catch (error) {
      console.error("📡 Error stopping reception:", error);
      throw error;
    }
  }

  async disconnect() {
    try {
      const result = await RTLSDRModule.disconnect();
      this.isConnected = false;
      this.currentDevice = null;
      console.log("📡 Disconnected");
      return result;
    } catch (error) {
      console.error("📡 Error disconnecting:", error);
      throw error;
    }
  }

  async getDeviceInfo() {
    try {
      const info = await RTLSDRModule.getDeviceInfo();
      return info;
    } catch (error) {
      console.error("📡 Error getting device info:", error);
      throw error;
    }
  }

  formatFrequency(hz) {
    if (hz >= 1e9) {
      return (hz / 1e9).toFixed(3) + " GHz";
    } else if (hz >= 1e6) {
      return (hz / 1e6).toFixed(3) + " MHz";
    } else if (hz >= 1e3) {
      return (hz / 1e3).toFixed(3) + " kHz";
    } else {
      return hz + " Hz";
    }
  }

  async quickSetupFMRadio() {
    try {
      await this.setFrequency(98000000); // 98 MHz
      await this.setSampleRate(2048000);
      await this.setGain(-1); // Auto gain
      return "FM Radio configured (98 MHz, 2.048 MHz sample rate)";
    } catch (error) {
      console.error("📡 Error setting up FM radio:", error);
      throw error;
    }
  }

  async quickSetupWeatherRadio() {
    try {
      await this.setFrequency(162400000); // 162.40 MHz
      await this.setSampleRate(2048000);
      await this.setGain(-1);
      return "Weather radio configured (162.40 MHz)";
    } catch (error) {
      console.error("📡 Error setting up weather radio:", error);
      throw error;
    }
  }

  async quickSetupADSB() {
    try {
      await this.setFrequency(1090000000); // 1090 MHz
      await this.setSampleRate(2048000);
      await this.setGain(-1);
      return "ADS-B configured (1090 MHz)";
    } catch (error) {
      console.error("📡 Error setting up ADS-B:", error);
      throw error;
    }
  }

  async quickSetupISMBand() {
    try {
      await this.setFrequency(433920000); // 433.92 MHz (ISM band center)
      await this.setSampleRate(1024000);
      await this.setGain(-1);
      return "ISM Band configured (433.92 MHz)";
    } catch (error) {
      console.error("📡 Error setting up ISM band:", error);
      throw error;
    }
  }

  destroy() {
    if (this.eventEmitter) {
      this.eventEmitter.removeAllListeners();
    }
    this.listeners = {};
    this.isConnected = false;
    this.currentDevice = null;
  }
}

// Export singleton instance
export default new RTLSDRService();
