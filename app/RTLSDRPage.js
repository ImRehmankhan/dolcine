import { useEffect, useRef, useState } from "react";
import { Alert, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import TcpSocket from "react-native-tcp-socket";

const RTL_TCP_CMD = {
  SET_FREQUENCY: 0x01,
  SET_SAMPLE_RATE: 0x02,
  SET_GAIN_MODE: 0x03,
  SET_GAIN: 0x04,
  SET_AGC_MODE: 0x08,
};

const LOG_PREFIX = "[RTLSDRPage]";

const log = (event, payload) => {
  if (payload === undefined) {
    console.log(`${LOG_PREFIX} ${event}`);
    return;
  }
  console.log(`${LOG_PREFIX} ${event}`, payload);
};

const RTLSDRPage = () => {
  const [loading, setLoading] = useState(false);
  const [isReceiving, setIsReceiving] = useState(false);
  const [host, setHost] = useState("127.0.0.1");
  const [port, setPort] = useState("14423");
  const [frequency, setFrequency] = useState("98000000");
  const [sampleRate, setSampleRate] = useState("2048000");
  const [gain, setGain] = useState("30");
  const [status, setStatus] = useState("Ready");
  const [sampleCount, setSampleCount] = useState(0);
  const [latestData, setLatestData] = useState([]);

  const clientRef = useRef(null);
  const latestChunkRef = useRef(null);
  const pendingPairsRef = useRef(0);
  const headerBytesNeededRef = useRef(12);
  const headerBufferRef = useRef([]);
  const lastSampleUiUpdateRef = useRef(0);
  const lastDataLogTimeRef = useRef(0);
  const streamActiveRef = useRef(false);
  const processingRef = useRef(false);

  // Frequency presets
  const presets = [
    { name: "FM Radio (98 MHz)", frequency: 98000000, setup: "quickSetupFMRadio" },
    { name: "Weather Radio (162.4 MHz)", frequency: 162400000, setup: "quickSetupWeatherRadio" },
    { name: "ADS-B (1090 MHz)", frequency: 1090000000, setup: "quickSetupADSB" },
    { name: "ISM Band (433.92 MHz)", frequency: 433920000, setup: "quickSetupISMBand" },
  ];

  const formatHz = (hz) => {
    if (!Number.isFinite(hz)) {
      return "Invalid";
    }

    if (hz >= 1_000_000_000) {
      return `${(hz / 1_000_000_000).toFixed(3)} GHz`;
    }
    if (hz >= 1_000_000) {
      return `${(hz / 1_000_000).toFixed(3)} MHz`;
    }
    if (hz >= 1_000) {
      return `${(hz / 1_000).toFixed(3)} kHz`;
    }

    return `${hz} Hz`;
  };

  const makeCommandPacket = (command, value) => {
    log("makeCommandPacket", { command, value });
    const safeValue = value >>> 0;
    return Uint8Array.from([command & 0xff, (safeValue >>> 24) & 0xff, (safeValue >>> 16) & 0xff, (safeValue >>> 8) & 0xff, safeValue & 0xff]);
  };

  const sendCommand = (command, value) => {
    log("sendCommand", { command, value });
    if (!clientRef.current) {
      log("sendCommand:failed:not_connected");
      throw new Error("Not connected to RTL-TCP server");
    }
    clientRef.current.write(makeCommandPacket(command, value));
    log("sendCommand:ok", { command, value });
  };

  const applyCurrentTunerConfig = () => {
    log("applyCurrentTunerConfig:start", { frequency, sampleRate, gain });
    const freq = Number.parseInt(frequency, 10);
    const rate = Number.parseInt(sampleRate, 10);
    const gainValue = Number.parseFloat(gain);

    if (!Number.isFinite(freq) || freq <= 0) {
      throw new Error("Invalid frequency");
    }
    if (!Number.isFinite(rate) || rate <= 0) {
      throw new Error("Invalid sample rate");
    }
    if (!Number.isFinite(gainValue)) {
      throw new Error("Invalid gain value");
    }

    sendCommand(RTL_TCP_CMD.SET_FREQUENCY, freq);
    sendCommand(RTL_TCP_CMD.SET_SAMPLE_RATE, rate);

    if (gainValue === -1) {
      sendCommand(RTL_TCP_CMD.SET_GAIN_MODE, 0);
      sendCommand(RTL_TCP_CMD.SET_AGC_MODE, 1);
    } else {
      sendCommand(RTL_TCP_CMD.SET_AGC_MODE, 0);
      sendCommand(RTL_TCP_CMD.SET_GAIN_MODE, 1);
      sendCommand(RTL_TCP_CMD.SET_GAIN, Math.round(gainValue * 10));
    }
    log("applyCurrentTunerConfig:ok", { freq, rate, gainValue });
  };

  const processBufferedData = () => {
    if (!clientRef.current || !latestChunkRef.current || !streamActiveRef.current || processingRef.current) {
      return;
    }

    processingRef.current = true;

    try {
      const rawChunk = latestChunkRef.current;
      latestChunkRef.current = null;

      const chunk = rawChunk instanceof Uint8Array ? rawChunk : Uint8Array.from(rawChunk);

      if (chunk.length === 0) {
        return;
      }

      const now = Date.now();
      if (now - lastDataLogTimeRef.current >= 1000) {
        log("data:chunk", {
          bytes: chunk.length,
          iqPairsInChunk: Math.floor(chunk.length / 2),
          firstBytes: Array.from(chunk.slice(0, 12)),
        });
        lastDataLogTimeRef.current = now;
      }

      if (pendingPairsRef.current > 0 && now - lastSampleUiUpdateRef.current >= 500) {
        setSampleCount((prev) => prev + pendingPairsRef.current);
        pendingPairsRef.current = 0;
        lastSampleUiUpdateRef.current = now;
      }

      let offset = 0;

      if (headerBytesNeededRef.current > 0) {
        const toCopy = Math.min(headerBytesNeededRef.current, chunk.length);
        for (let i = 0; i < toCopy; i += 1) {
          headerBufferRef.current.push(chunk[i]);
        }
        headerBytesNeededRef.current -= toCopy;
        offset = toCopy;

        if (headerBytesNeededRef.current === 0) {
          const magic = String.fromCharCode(headerBufferRef.current[0], headerBufferRef.current[1], headerBufferRef.current[2], headerBufferRef.current[3]);
          log("rtl_header", { magic });
          setStatus(magic === "RTL0" ? "Connected and receiving IQ stream" : `Unexpected header: ${magic}`);
        }
      }

      if (offset >= chunk.length) {
        return;
      }

      const iqPairCount = Math.floor((chunk.length - offset) / 2);
      if (iqPairCount <= 0) {
        return;
      }

      const display = [];
      const maxPairs = Math.min(30, iqPairCount);
      for (let i = 0; i < maxPairs; i += 1) {
        const iByte = chunk[offset + i * 2];
        const qByte = chunk[offset + i * 2 + 1];
        const iNorm = (iByte - 127.5) / 127.5;
        const qNorm = (qByte - 127.5) / 127.5;
        display.push(Math.sqrt(iNorm * iNorm + qNorm * qNorm));
      }

      if (display.length > 0) {
        const mean = display.reduce((sum, value) => sum + value, 0) / display.length;
        const deviations = display.map((value) => Math.abs(value - mean));
        const peakDeviation = Math.max(...deviations, 0.0001);
        const normalized = deviations.map((value) => Math.min(1, value / peakDeviation));
        log("processBufferedData:render_data", {
          displayLength: display.length,
          firstThreeValues: display.slice(0, 3).map((v) => v.toFixed(4)),
          deviationFirst3: deviations.slice(0, 3).map((v) => v.toFixed(4)),
          peak: peakDeviation.toFixed(6),
          normalizedLength: normalized.length,
          normalizedFirst3: normalized.slice(0, 3).map((v) => v.toFixed(4)),
        });
        setLatestData(normalized);
      } else {
        log("processBufferedData:no_display", { displayLength: display.length });
      }
    } finally {
      processingRef.current = false;
    }
  };

  const cleanupSocket = (nextStatus) => {
    log("cleanupSocket:start", { nextStatus, hadClient: Boolean(clientRef.current) });
    if (clientRef.current) {
      clientRef.current.removeAllListeners();
      clientRef.current.destroy();
      clientRef.current = null;
    }

    latestChunkRef.current = null;
    pendingPairsRef.current = 0;
    lastSampleUiUpdateRef.current = 0;
    lastDataLogTimeRef.current = 0;
    streamActiveRef.current = false;
    processingRef.current = false;
    headerBytesNeededRef.current = 12;
    headerBufferRef.current = [];
    setIsReceiving(false);
    setLatestData([]);
    setSampleCount(0);
    if (nextStatus) {
      setStatus(nextStatus);
    }
    log("cleanupSocket:done", { nextStatus });
  };

  useEffect(() => {
    log("useEffect:mount");
    const interval = setInterval(() => {
      processBufferedData();
    }, 120);

    return () => {
      log("useEffect:unmount");
      clearInterval(interval);
      if (clientRef.current) {
        clientRef.current.removeAllListeners();
        clientRef.current.destroy();
        clientRef.current = null;
      }
      headerBytesNeededRef.current = 12;
      headerBufferRef.current = [];
      latestChunkRef.current = null;
      pendingPairsRef.current = 0;
      lastSampleUiUpdateRef.current = 0;
      lastDataLogTimeRef.current = 0;
      streamActiveRef.current = false;
      processingRef.current = false;
    };
  }, []);

  const handlePreset = async (preset) => {
    log("handlePreset:start", preset);
    try {
      if (!isReceiving) {
        log("handlePreset:blocked:not_receiving");
        Alert.alert("Not Receiving", "Please start receiving first to apply presets");
        return;
      }

      setLoading(true);
      setStatus("Applying preset...");
      const presetFrequency = preset.frequency;
      setFrequency(presetFrequency.toString());
      sendCommand(RTL_TCP_CMD.SET_FREQUENCY, presetFrequency);
      setStatus(`Preset applied: ${preset.name}`);
      log("handlePreset:ok", { preset: preset.name, presetFrequency });
    } catch (error) {
      log("handlePreset:error", { message: error?.message });
      setStatus("Preset failed");
      Alert.alert("Error", error.message);
    } finally {
      log("handlePreset:finally");
      setLoading(false);
    }
  };

  const handleSetFrequency = async () => {
    log("handleSetFrequency:start", { frequency });
    try {
      setLoading(true);
      const freq = Number.parseInt(frequency, 10);
      if (!Number.isFinite(freq) || freq <= 0) {
        throw new Error("Enter a valid frequency in Hz");
      }
      sendCommand(RTL_TCP_CMD.SET_FREQUENCY, freq);
      setStatus(`Frequency: ${formatHz(freq)}`);
      log("handleSetFrequency:ok", { freq });
    } catch (error) {
      log("handleSetFrequency:error", { message: error?.message });
      setStatus("Frequency error");
      Alert.alert("Error", error.message);
    } finally {
      log("handleSetFrequency:finally");
      setLoading(false);
    }
  };

  const handleSetSampleRate = async () => {
    log("handleSetSampleRate:start", { sampleRate });
    try {
      setLoading(true);
      const rate = Number.parseInt(sampleRate, 10);
      if (!Number.isFinite(rate) || rate <= 0) {
        throw new Error("Enter a valid sample rate in Hz");
      }
      sendCommand(RTL_TCP_CMD.SET_SAMPLE_RATE, rate);
      setStatus(`Sample Rate: ${formatHz(rate)}`);
      log("handleSetSampleRate:ok", { rate });
    } catch (error) {
      log("handleSetSampleRate:error", { message: error?.message });
      setStatus("Sample rate error");
      Alert.alert("Error", error.message);
    } finally {
      log("handleSetSampleRate:finally");
      setLoading(false);
    }
  };

  const handleSetGain = async () => {
    log("handleSetGain:start", { gain });
    try {
      setLoading(true);
      const gainValue = Number.parseFloat(gain);
      if (!Number.isFinite(gainValue)) {
        throw new Error("Enter -1 for auto or a numeric gain value in dB");
      }

      if (gainValue === -1) {
        sendCommand(RTL_TCP_CMD.SET_GAIN_MODE, 0);
        sendCommand(RTL_TCP_CMD.SET_AGC_MODE, 1);
        setStatus("Gain: Auto");
        log("handleSetGain:ok:auto");
      } else {
        sendCommand(RTL_TCP_CMD.SET_AGC_MODE, 0);
        sendCommand(RTL_TCP_CMD.SET_GAIN_MODE, 1);
        sendCommand(RTL_TCP_CMD.SET_GAIN, Math.round(gainValue * 10));
        setStatus(`Gain: ${gainValue} dB`);
        log("handleSetGain:ok:manual", { gainValue });
      }
    } catch (error) {
      log("handleSetGain:error", { message: error?.message });
      setStatus("Gain error");
      Alert.alert("Error", error.message);
    } finally {
      log("handleSetGain:finally");
      setLoading(false);
    }
  };

  const handleStartReceiving = async () => {
    log("handleStartReceiving:start", { host, port, frequency, sampleRate, gain });
    try {
      setLoading(true);

      if (clientRef.current) {
        cleanupSocket();
      }

      const parsedPort = Number.parseInt(port, 10);
      if (!Number.isFinite(parsedPort) || parsedPort <= 0 || parsedPort > 65535) {
        throw new Error("Enter a valid port number (1-65535)");
      }

      if (!host.trim()) {
        throw new Error("Enter a valid host or IP address");
      }

      setSampleCount(0);
      setLatestData([]);
      headerBytesNeededRef.current = 12;
      headerBufferRef.current = [];
      latestChunkRef.current = null;
      pendingPairsRef.current = 0;
      lastSampleUiUpdateRef.current = 0;
      lastDataLogTimeRef.current = 0;
      streamActiveRef.current = false;
      processingRef.current = false;
      setStatus(`Connecting to ${host.trim()}:${parsedPort}...`);

      const client = TcpSocket.createConnection({ host: host.trim(), port: parsedPort }, () => {
        log("socket:connected", { host: host.trim(), port: parsedPort });
        streamActiveRef.current = true;
        setIsReceiving(true);
        setStatus("Connected. Waiting for RTL0 header...");
        try {
          applyCurrentTunerConfig();
        } catch (configError) {
          log("socket:config_error", { message: configError?.message });
          console.warn("Connected but failed to apply initial tuner config", configError);
          setStatus("Connected (config partially failed)");
        }
      });

      clientRef.current = client;

      client.on("data", (data) => {
        if (!streamActiveRef.current) {
          return;
        }
        latestChunkRef.current = data;
        pendingPairsRef.current += Math.floor(data.length / 2);
      });
      client.on("error", (socketError) => {
        log("socket:error", { message: socketError?.message });
        console.warn("RTL-TCP socket error", socketError);
        cleanupSocket("Socket error");
        Alert.alert("Socket Error", socketError?.message || "Unknown network error");
      });
      client.on("close", () => {
        log("socket:close");
        cleanupSocket("Connection closed");
      });
      log("handleStartReceiving:socket_created", { host: host.trim(), port: parsedPort });
    } catch (error) {
      log("handleStartReceiving:error", { message: error?.message });
      setStatus("Receive error");
      Alert.alert("Error", error.message);
    } finally {
      log("handleStartReceiving:finally");
      setLoading(false);
    }
  };

  const handleStopReceiving = async () => {
    log("handleStopReceiving:start");
    try {
      setLoading(true);
      cleanupSocket("Stopped");
      log("handleStopReceiving:ok");
    } catch (error) {
      log("handleStopReceiving:error", { message: error?.message });
      setStatus("Stop error");
      Alert.alert("Error", error.message);
    } finally {
      log("handleStopReceiving:finally");
      setLoading(false);
    }
  };

  const handleDisconnect = async () => {
    log("handleDisconnect:start");
    try {
      setLoading(true);
      cleanupSocket("Disconnected");
      setSampleCount(0);
      setLatestData([]);
      log("handleDisconnect:ok");
    } catch (error) {
      log("handleDisconnect:error", { message: error?.message });
      Alert.alert("Error", error.message);
    } finally {
      log("handleDisconnect:finally");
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

        <View style={styles.configGroup}>
          <Text style={styles.configLabel}>RTL-TCP Host</Text>
          <TextInput style={styles.input} value={host} onChangeText={setHost} placeholder="127.0.0.1" autoCapitalize="none" autoCorrect={false} editable={!isReceiving} />
          <Text style={styles.hint}>Use 127.0.0.1 on same device, or phone IP over Wi-Fi</Text>
        </View>

        <View style={styles.configGroup}>
          <Text style={styles.configLabel}>RTL-TCP Port</Text>
          <TextInput style={styles.input} value={port} onChangeText={setPort} placeholder="14423" keyboardType="numeric" editable={!isReceiving} />
        </View>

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
            <TouchableOpacity style={[styles.button, styles.buttonWarning]} onPress={handleDisconnect} disabled={loading}>
              <Text style={styles.buttonText}>Disconnect</Text>
            </TouchableOpacity>
            <View style={styles.statsBox}>
              <Text style={styles.statsLabel}>Samples Received:</Text>
              <Text style={styles.statsValue}>{sampleCount.toLocaleString()}</Text>
            </View>

            {/* DEBUG: Show latestData state */}
            <View style={{ backgroundColor: "#000", padding: 10, borderRadius: 8, marginTop: 10 }}>
              <Text style={{ color: "#fff", fontSize: 11, fontFamily: "monospace" }}>DEBUG: latestData.length = {latestData.length}</Text>
              {latestData.length > 0 && (
                <Text style={{ color: "#0f0", fontSize: 11, fontFamily: "monospace", marginTop: 5 }}>
                  First 3 values:{" "}
                  {latestData
                    .slice(0, 3)
                    .map((v) => v.toFixed(3))
                    .join(", ")}
                </Text>
              )}
            </View>

            {/* Data Visualization */}
            {latestData.length > 0 && (
              <View style={styles.dataVisContainer}>
                <Text style={styles.statsLabel}>Real-time IQ Magnitude</Text>
                <View style={styles.chartBox}>
                  <View style={styles.midLine} />
                  {latestData.slice(0, 30).map((val, idx) => {
                    const heightPercent = Math.max(0, Math.min(100, val * 100));
                    return (
                      <View key={idx} style={styles.barColumn}>
                        <View style={[styles.barValue, { height: `${heightPercent}%`, backgroundColor: val > 0.7 ? "#00c853" : val > 0.4 ? "#4CAF50" : "#03A9F4" }]} />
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
    flexDirection: "row",
    alignItems: "flex-end",
    height: 100,
    marginTop: 10,
    backgroundColor: "#1a252f",
    padding: 5,
    borderRadius: 4,
    overflow: "hidden",
    position: "relative",
  },
  midLine: {
    position: "absolute",
    left: 0,
    right: 0,
    top: "50%",
    height: 1,
    backgroundColor: "#5d6d79",
  },
  barColumn: {
    flex: 1,
    height: "100%",
    justifyContent: "flex-end",
    marginHorizontal: 1,
  },
  barValue: {
    width: "100%",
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
