import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Dimensions, FlatList, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import RTLSDRService from "./RTLSDRService";

const { width } = Dimensions.get("window");

const RTLSDRPage = ({ navigation }) => {
  const [devices, setDevices] = useState([]);
  const [loading, setLoading] = useState(false);
  const [connectedDevice, setConnectedDevice] = useState(null);
  const [isReceiving, setIsReceiving] = useState(false);
  const [frequency, setFrequency] = useState("100000000");
  const [sampleRate, setSampleRate] = useState("2048000");
  const [gain, setGain] = useState("-1");
  const [status, setStatus] = useState("Ready");
  const [sampleCount, setSampleCount] = useState(0);

  // Frequency presets
  const presets = [
    { name: "FM Radio (98 MHz)", frequency: 98000000, setup: "quickSetupFMRadio" },
    { name: "Weather Radio (162.4 MHz)", frequency: 162400000, setup: "quickSetupWeatherRadio" },
    { name: "ADS-B (1090 MHz)", frequency: 1090000000, setup: "quickSetupADSB" },
    { name: "ISM Band (433.92 MHz)", frequency: 433920000, setup: "quickSetupISMBand" },
  ];

  // Setup event listeners
  useEffect(() => {
    const unsubscribe = RTLSDRService.on("deviceConnected", (device) => {
      setConnectedDevice(device);
      setStatus("Device Connected ✓");
    });

    const unsubscribe2 = RTLSDRService.on("deviceAttached", (device) => {
      setStatus("Device Attached - Scanning...");
      scanDevices();
    });

    const unsubscribe3 = RTLSDRService.on("samplesReceived", (data) => {
      setSampleCount((prev) => prev + 1);
    });

    return () => {
      unsubscribe();
      unsubscribe2();
      unsubscribe3();
    };
  }, []);

  const scanDevices = useCallback(async () => {
    try {
      setLoading(true);
      setStatus("Scanning for devices...");
      const foundDevices = await RTLSDRService.scanDevices();

      if (foundDevices.length === 0) {
        setStatus("No RTL-SDR devices found");
        Alert.alert("No Devices", "No RTL-SDR devices detected. Please connect one via USB-OTG.");
      } else {
        setStatus(`Found ${foundDevices.length} device(s)`);
        setDevices(foundDevices);
      }
    } catch (error) {
      setStatus("Scan failed: " + error.message);
      Alert.alert("Scan Error", error.message);
    } finally {
      setLoading(false);
    }
  }, []);

  const handleConnectDevice = async (device) => {
    try {
      setLoading(true);
      setStatus("Connecting to device...");
      await RTLSDRService.connectDevice(device.name);
    } catch (error) {
      setStatus("Connection failed");
      Alert.alert("Connection Error", error.message);
    } finally {
      setLoading(false);
    }
  };

  const handlePreset = async (preset) => {
    try {
      if (!connectedDevice) {
        Alert.alert("No Device", "Please connect a device first");
        return;
      }

      setLoading(true);
      setStatus("Applying preset...");
      const methodName = preset.setup;
      if (RTLSDRService[methodName]) {
        const result = await RTLSDRService[methodName]();
        setStatus("✓ " + result);
        setFrequency(preset.frequency.toString());
      }
    } catch (error) {
      setStatus("Preset failed");
      Alert.alert("Error", error.message);
    } finally {
      setLoading(false);
    }
  };

  const handleSetFrequency = async () => {
    try {
      setLoading(true);
      const freq = parseInt(frequency);
      await RTLSDRService.setFrequency(freq);
      setStatus(`Frequency: ${RTLSDRService.formatFrequency(freq)}`);
    } catch (error) {
      setStatus("Frequency error");
      Alert.alert("Error", error.message);
    } finally {
      setLoading(false);
    }
  };

  const handleSetSampleRate = async () => {
    try {
      setLoading(true);
      const rate = parseInt(sampleRate);
      await RTLSDRService.setSampleRate(rate);
      setStatus(`Sample Rate: ${RTLSDRService.formatFrequency(rate)}`);
    } catch (error) {
      setStatus("Sample rate error");
      Alert.alert("Error", error.message);
    } finally {
      setLoading(false);
    }
  };

  const handleSetGain = async () => {
    try {
      setLoading(true);
      const gainValue = parseInt(gain);
      await RTLSDRService.setGain(gainValue);
      setStatus(`Gain: ${gainValue === -1 ? "Auto" : gainValue}`);
    } catch (error) {
      setStatus("Gain error");
      Alert.alert("Error", error.message);
    } finally {
      setLoading(false);
    }
  };

  const handleStartReceiving = async () => {
    try {
      if (!connectedDevice) {
        Alert.alert("No Device", "Please connect a device first");
        return;
      }
      setLoading(true);
      setSampleCount(0);
      await RTLSDRService.startReceiving();
      setIsReceiving(true);
      setStatus(" Receiving signals...");
    } catch (error) {
      setStatus("Receive error");
      Alert.alert("Error", error.message);
    } finally {
      setLoading(false);
    }
  };

  const handleStopReceiving = async () => {
    try {
      setLoading(true);
      await RTLSDRService.stopReceiving();
      setIsReceiving(false);
      setStatus("Stopped");
    } catch (error) {
      setStatus("Stop error");
      Alert.alert("Error", error.message);
    } finally {
      setLoading(false);
    }
  };

  const handleDisconnect = async () => {
    try {
      setLoading(true);
      if (isReceiving) {
        await RTLSDRService.stopReceiving();
      }
      await RTLSDRService.disconnect();
      setConnectedDevice(null);
      setIsReceiving(false);
      setStatus("Disconnected");
      setSampleCount(0);
    } catch (error) {
      Alert.alert("Error", error.message);
    } finally {
      setLoading(false);
    }
  };

  // Render device item
  const renderDeviceItem = ({ item }) => (
    <TouchableOpacity style={styles.deviceItem} onPress={() => handleConnectDevice(item)} disabled={loading}>
      <View style={styles.deviceInfo}>
        <Text style={styles.deviceName}>{item.productName || "Unknown Device"}</Text>
        <Text style={styles.deviceDetail}>
          Vendor: {item.vendorId} | Product: {item.productId}
        </Text>
        <Text style={styles.deviceDetail}>Serial: {item.serialNumber || "N/A"}</Text>
      </View>
      <Text style={styles.connectButton}>Connect →</Text>
    </TouchableOpacity>
  );

  return (
    <ScrollView style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.headerTitle}>RTL-SDR Radio Receiver</Text>
        <Text style={styles.headerSubtitle}>Receive radio signals with your Android phone</Text>
      </View>

      {/* Status Section */}
      <View style={styles.statusSection}>
        <Text style={styles.statusLabel}>Status:</Text>
        <Text style={[styles.statusText, isReceiving && styles.statusActive]}>{status}</Text>
        {connectedDevice && <Text style={styles.deviceConnected}>✓ Connected: {connectedDevice.productName}</Text>}
      </View>

      {/* Device Scanning */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Device Scan</Text>
        <TouchableOpacity style={[styles.button, loading && styles.buttonDisabled]} onPress={scanDevices} disabled={loading}>
          {loading ? (
            <>
              <ActivityIndicator color="#fff" />
              <Text style={styles.buttonText}>Scanning...</Text>
            </>
          ) : (
            <Text style={styles.buttonText}>Scan for Devices</Text>
          )}
        </TouchableOpacity>
      </View>

      {/* Device List */}
      {devices.length > 0 && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Available Devices</Text>
          <FlatList data={devices} renderItem={renderDeviceItem} keyExtractor={(item) => item.name} scrollEnabled={false} />
        </View>
      )}

      {/* Presets */}
      {connectedDevice && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Quick Presets</Text>
          {presets.map((preset, index) => (
            <TouchableOpacity key={index} style={styles.presetButton} onPress={() => handlePreset(preset)} disabled={loading}>
              <Text style={styles.presetButtonText}>{preset.name}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}

      {/* Configuration Section */}
      {connectedDevice && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Configuration</Text>

          {/* Frequency */}
          <View style={styles.configGroup}>
            <Text style={styles.configLabel}>Center Frequency (Hz)</Text>
            <View style={styles.inputGroup}>
              <TextInput style={styles.input} value={frequency} onChangeText={setFrequency} placeholder="100000000" keyboardType="numeric" />
              <TouchableOpacity style={styles.smallButton} onPress={handleSetFrequency} disabled={loading}>
                <Text style={styles.smallButtonText}>Set</Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.hint}>Range: 24 MHz - 1.7 GHz</Text>
          </View>

          {/* Sample Rate */}
          <View style={styles.configGroup}>
            <Text style={styles.configLabel}>Sample Rate (Hz)</Text>
            <View style={styles.inputGroup}>
              <TextInput style={styles.input} value={sampleRate} onChangeText={setSampleRate} placeholder="2048000" keyboardType="numeric" />
              <TouchableOpacity style={styles.smallButton} onPress={handleSetSampleRate} disabled={loading}>
                <Text style={styles.smallButtonText}>Set</Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.hint}>Common: 2048000, 1024000</Text>
          </View>

          {/* Gain */}
          <View style={styles.configGroup}>
            <Text style={styles.configLabel}>Tuner Gain (dB)</Text>
            <View style={styles.inputGroup}>
              <TextInput style={styles.input} value={gain} onChangeText={setGain} placeholder="-1" keyboardType="numeric" />
              <TouchableOpacity style={styles.smallButton} onPress={handleSetGain} disabled={loading}>
                <Text style={styles.smallButtonText}>Set</Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.hint}>-1 = Auto, 0-49 = Manual</Text>
          </View>
        </View>
      )}

      {/* Reception Controls */}
      {connectedDevice && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Reception</Text>

          {!isReceiving ? (
            <TouchableOpacity style={[styles.button, styles.buttonSuccess]} onPress={handleStartReceiving} disabled={loading}>
              <Text style={styles.buttonText}>Start Receiving</Text>
            </TouchableOpacity>
          ) : (
            <>
              <TouchableOpacity style={[styles.button, styles.buttonDanger]} onPress={handleStopReceiving} disabled={loading}>
                <Text style={styles.buttonText}>Stop Receiving</Text>
              </TouchableOpacity>
              <View style={styles.statsBox}>
                <Text style={styles.statsLabel}>Samples Received:</Text>
                <Text style={styles.statsValue}>{sampleCount.toLocaleString()}</Text>
              </View>
            </>
          )}
        </View>
      )}

      {/* Disconnect Button */}
      {connectedDevice && (
        <View style={styles.section}>
          <TouchableOpacity style={[styles.button, styles.buttonWarning]} onPress={handleDisconnect} disabled={loading}>
            <Text style={styles.buttonText}>Disconnect</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Information Section */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Information</Text>
        <View style={styles.infoBox}>
          <Text style={styles.infoTitle}>About RTL-SDR</Text>
          <Text style={styles.infoText}>RTL-SDR is a software defined radio receiver that lets you receive radio signals from 24 MHz to 1.7 GHz. Uses an inexpensive USB dongle (RTL-SDR Blog V4) available from rtl-sdr.com</Text>
          <Text style={[styles.infoTitle, { marginTop: 15 }]}>What You Can Do</Text>
          <Text style={styles.infoText}>
            • Listen to FM radio stations{"\n"}• Track aircraft with ADS-B{"\n"}• Receive weather satellite images{"\n"}• Monitor ISM band devices{"\n"}• Amateur radio reception
          </Text>
        </View>
      </View>

      <View style={{ height: 30 }} />
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#f5f5f5",
  },
  header: {
    backgroundColor: "#667eea",
    padding: 20,
    paddingTop: 30,
  },
  headerTitle: {
    fontSize: 28,
    fontWeight: "bold",
    color: "#fff",
    marginBottom: 5,
  },
  headerSubtitle: {
    fontSize: 14,
    color: "#e0e0ff",
  },
  statusSection: {
    margin: 15,
    padding: 15,
    backgroundColor: "#fff",
    borderRadius: 10,
    borderLeftWidth: 5,
    borderLeftColor: "#667eea",
  },
  statusLabel: {
    fontSize: 12,
    color: "#666",
    fontWeight: "600",
  },
  statusText: {
    fontSize: 16,
    color: "#333",
    fontWeight: "500",
    marginTop: 5,
  },
  statusActive: {
    color: "#4CAF50",
    fontWeight: "bold",
  },
  deviceConnected: {
    fontSize: 14,
    color: "#4CAF50",
    marginTop: 8,
    fontWeight: "600",
  },
  section: {
    margin: 15,
    padding: 15,
    backgroundColor: "#fff",
    borderRadius: 10,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: "bold",
    color: "#333",
    marginBottom: 15,
  },
  button: {
    backgroundColor: "#667eea",
    padding: 15,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    marginBottom: 10,
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  buttonText: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "600",
    marginLeft: 8,
  },
  buttonSuccess: {
    backgroundColor: "#4CAF50",
  },
  buttonDanger: {
    backgroundColor: "#f44336",
  },
  buttonWarning: {
    backgroundColor: "#ff9800",
  },
  deviceItem: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#eee",
  },
  deviceInfo: {
    flex: 1,
  },
  deviceName: {
    fontSize: 14,
    fontWeight: "600",
    color: "#333",
  },
  deviceDetail: {
    fontSize: 12,
    color: "#999",
    marginTop: 3,
  },
  connectButton: {
    fontSize: 14,
    color: "#667eea",
    fontWeight: "600",
  },
  presetButton: {
    backgroundColor: "#f0f4ff",
    padding: 12,
    borderRadius: 8,
    marginBottom: 10,
    borderLeftWidth: 4,
    borderLeftColor: "#667eea",
  },
  presetButtonText: {
    color: "#667eea",
    fontSize: 14,
    fontWeight: "600",
  },
  configGroup: {
    marginBottom: 15,
  },
  configLabel: {
    fontSize: 14,
    fontWeight: "600",
    color: "#333",
    marginBottom: 8,
  },
  inputGroup: {
    flexDirection: "row",
    gap: 10,
  },
  input: {
    flex: 1,
    borderWidth: 1,
    borderColor: "#ddd",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: "#fafafa",
    color: "#333",
  },
  smallButton: {
    backgroundColor: "#667eea",
    paddingHorizontal: 15,
    borderRadius: 8,
    justifyContent: "center",
  },
  smallButtonText: {
    color: "#fff",
    fontWeight: "600",
    fontSize: 12,
  },
  hint: {
    fontSize: 11,
    color: "#999",
    marginTop: 5,
  },
  statsBox: {
    backgroundColor: "#f0f4ff",
    padding: 15,
    borderRadius: 8,
    marginTop: 10,
    alignItems: "center",
  },
  statsLabel: {
    fontSize: 12,
    color: "#666",
  },
  statsValue: {
    fontSize: 28,
    fontWeight: "bold",
    color: "#667eea",
    marginTop: 5,
  },
  infoBox: {
    backgroundColor: "#f0f4ff",
    padding: 15,
    borderRadius: 8,
  },
  infoTitle: {
    fontSize: 13,
    fontWeight: "600",
    color: "#333",
  },
  infoText: {
    fontSize: 12,
    color: "#666",
    marginTop: 5,
    lineHeight: 18,
  },
});

export default RTLSDRPage;
