import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Dimensions, FlatList, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import RTLSDRService from "./RTLSDRService";

const { width } = Dimensions.get("window");

const RTLSDRPage = ({ navigation }) => {
  const [loading, setLoading] = useState(false);
  const [isReceiving, setIsReceiving] = useState(false);
  const [frequency, setFrequency] = useState("100000000");
  const [sampleRate, setSampleRate] = useState("2048000");
  const [gain, setGain] = useState("-1");
  const [status, setStatus] = useState("Ready");
  const [sampleCount, setSampleCount] = useState(0);
  const [latestData, setLatestData] = useState([]);
  const [lastUpdateTime, setLastUpdateTime] = useState(0);

  // Frequency presets
  const presets = [
    { name: "FM Radio (98 MHz)", frequency: 98000000, setup: "quickSetupFMRadio" },
    { name: "Weather Radio (162.4 MHz)", frequency: 162400000, setup: "quickSetupWeatherRadio" },
    { name: "ADS-B (1090 MHz)", frequency: 1090000000, setup: "quickSetupADSB" },
    { name: "ISM Band (433.92 MHz)", frequency: 433920000, setup: "quickSetupISMBand" },
  ];

  // Setup event listeners
  useEffect(() => {
    const unsubscribe3 = RTLSDRService.on("samplesReceived", (event) => {
      setSampleCount((prev) => prev + 1);
      
      // Throttle UI updates to max ~10fps to avoid lagging
      const now = Date.now();
      if (now - lastUpdateTime > 100) {
        if (event && event.data && event.data.length > 0) {
          // Take the first 50 samples to display
          setLatestData(event.data.slice(0, 50));
        }
        setLastUpdateTime(now);
      }
    });

    return () => {
      unsubscribe3();
    };
  }, []);



  const handlePreset = async (preset) => {
    try {
      if (!isReceiving) {
        Alert.alert("Not Receiving", "Please start receiving first to apply presets");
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
      setLoading(true);
      setSampleCount(0);
      await RTLSDRService.startReceiving();

      // Configure tuner after the device is running; some drivers fail if configured too early.
      try {
        const freq = parseInt(frequency, 10);
        const rate = parseInt(sampleRate, 10);
        const gainValue = parseInt(gain, 10);
        await RTLSDRService.setFrequency(freq);
        await RTLSDRService.setSampleRate(rate);
        await RTLSDRService.setGain(gainValue);
      } catch (configError) {
        console.warn("RTL-SDR started but tuner configuration failed:", configError);
      }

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
      setIsReceiving(false);
      setStatus("Disconnected");
      setSampleCount(0);
    } catch (error) {
      Alert.alert("Error", error.message);
    } finally {
      setLoading(false);
    }
  };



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
      </View>

      {/* Configuration Section */}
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

      {/* Presets */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Quick Presets</Text>
        {presets.map((preset, index) => (
          <TouchableOpacity key={index} style={styles.presetButton} onPress={() => handlePreset(preset)} disabled={loading}>
            <Text style={styles.presetButtonText}>{preset.name}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* Reception Controls */}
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

              {/* Data Visualization */}
              {latestData.length > 0 && (
                <View style={styles.dataVisContainer}>
                  <Text style={styles.statsLabel}>Real-time Data Stream (Float values)</Text>
                  <View style={styles.chartBox}>
                    {latestData.map((val, idx) => {
                      // Float val is between -1.0 and 1.0. Map it to a height from 0% to 100%
                      const heightPercent = Math.max(0, Math.min(100, ((val + 1) / 2) * 100));
                      return (
                        <View key={idx} style={styles.barColumn}>
                          <View style={[styles.barValue, { height: `${heightPercent}%`, backgroundColor: val > 0 ? '#4CAF50' : '#2196F3' }]} />
                        </View>
                      );
                    })}
                  </View>
                </View>
              )}
            </>
          )}
      </View>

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
  dataVisContainer: {
    marginTop: 15,
    backgroundColor: "#2c3e50",
    padding: 10,
    borderRadius: 8,
  },
  chartBox: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    height: 100,
    marginTop: 10,
    backgroundColor: '#1a252f',
    padding: 5,
    borderRadius: 4,
  },
  barColumn: {
    flex: 1,
    height: '100%',
    justifyContent: 'flex-end',
    marginHorizontal: 1,
  },
  barValue: {
    width: '100%',
    borderRadius: 2,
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
