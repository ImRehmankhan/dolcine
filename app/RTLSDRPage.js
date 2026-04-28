import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, NativeEventEmitter, NativeModules, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import Svg, { Circle, Line, Path } from "react-native-svg";

const { RTLSDRModule } = NativeModules;

const LOG_PREFIX = "[RTLSDRPage]";
const SPECTRUM_HEIGHT = 200;

const log = (event, payload) => {
  if (payload === undefined) {
    console.log(`${LOG_PREFIX} ${event}`);
    return;
  }
  console.log(`${LOG_PREFIX} ${event}`, payload);
};

const getModuleOrThrow = () => {
  if (!RTLSDRModule) {
    throw new Error("RTLSDR native module unavailable");
  }
  return RTLSDRModule;
};

const RTLSDRPage = () => {
  const [loading, setLoading] = useState(false);
  const [isReceiving, setIsReceiving] = useState(false);
  const [host, setHost] = useState("127.0.0.1");
  const [port, setPort] = useState("14423");
  const [frequency, setFrequency] = useState("98 MHz");
  const [sampleRate, setSampleRate] = useState("1.024 MHz");
  const [gain, setGain] = useState("30");
  const [status, setStatus] = useState("Ready");
  const [sampleCount, setSampleCount] = useState(0);
  const [latestData, setLatestData] = useState([]);
  const [spectrum, setSpectrum] = useState([]); // FFT spectrum in dB
  const [spectrumChartWidth, setSpectrumChartWidth] = useState(0);

  const subscriptionsRef = useRef([]);
  const streamActiveRef = useRef(false);
  const prevSpectrumRef = useRef([]);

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

  function parseFrequency(value) {
    const normalized = String(value || "")
      .trim()
      .toLowerCase()
      .replace(/,/g, "")
      .replace(/\s+/g, " ");

    const match = normalized.match(/^([+-]?\d*\.?\d+)\s*(ghz|mhz|khz|hz)?$/);
    if (!match) {
      return Number.NaN;
    }

    const numeric = Number.parseFloat(match[1]);
    const unit = match[2] || "hz";

    if (unit === "ghz") {
      return numeric * 1_000_000_000;
    }
    if (unit === "mhz") {
      return numeric * 1_000_000;
    }
    if (unit === "khz") {
      return numeric * 1_000;
    }

    return numeric;
  }

  const smoothSpectrum = (data) => {
    const alpha = 0.2;

    const smoothed = data.map((v, i) => {
      const prev = prevSpectrumRef.current[i] ?? v;
      return alpha * v + (1 - alpha) * prev;
    });

    prevSpectrumRef.current = smoothed;
    return smoothed;
  };

  const generatePath = (data, width, height) => {
    const minDbm = -90;
    const maxDbm = 0;

    if (!Array.isArray(data) || data.length === 0 || width <= 0 || height <= 0) {
      return "";
    }

    const denominator = Math.max(1, data.length - 1);

    return data
      .map((v, i) => {
        const x = (i / denominator) * width;
        const clamped = Math.max(minDbm, Math.min(maxDbm, v));
        const y = height - ((clamped - minDbm) / (maxDbm - minDbm)) * height;
        return `${i === 0 ? "M" : "L"} ${x} ${y}`;
      })
      .join(" ");
  };

  const smoothedSpectrum = useMemo(() => smoothSpectrum(spectrum), [spectrum]);
  const spectrumPath = useMemo(() => generatePath(smoothedSpectrum, spectrumChartWidth, SPECTRUM_HEIGHT), [smoothedSpectrum, spectrumChartWidth]);
  const peakIndex = useMemo(() => {
    if (smoothedSpectrum.length === 0) {
      return -1;
    }

    return smoothedSpectrum.reduce((bestIndex, value, index, array) => (value > array[bestIndex] ? index : bestIndex), 0);
  }, [smoothedSpectrum]);

  const peakPoint = useMemo(() => {
    if (peakIndex < 0 || spectrumChartWidth <= 0 || smoothedSpectrum.length === 0) {
      return null;
    }

    const spectrumMinDbm = -90;
    const spectrumMaxDbm = 0;
    const peakValue = smoothedSpectrum[peakIndex];
    const x = smoothedSpectrum.length === 1 ? spectrumChartWidth / 2 : (peakIndex / (smoothedSpectrum.length - 1)) * spectrumChartWidth;
    const clamped = Math.max(spectrumMinDbm, Math.min(spectrumMaxDbm, peakValue));
    const y = SPECTRUM_HEIGHT - ((clamped - spectrumMinDbm) / (spectrumMaxDbm - spectrumMinDbm)) * SPECTRUM_HEIGHT;

    return { x, y, value: peakValue };
  }, [peakIndex, smoothedSpectrum, spectrumChartWidth]);

  const centerFrequencyHz = parseFrequency(frequency);
  const sampleRateHz = parseFrequency(sampleRate);
  const hasSpectrumSpan = Number.isFinite(centerFrequencyHz) && Number.isFinite(sampleRateHz) && sampleRateHz > 0;
  const spectrumStartHz = hasSpectrumSpan ? centerFrequencyHz - sampleRateHz / 2 : Number.NaN;
  const spectrumCenterHz = hasSpectrumSpan ? centerFrequencyHz : Number.NaN;
  const spectrumEndHz = hasSpectrumSpan ? centerFrequencyHz + sampleRateHz / 2 : Number.NaN;

  const cleanupStream = async (nextStatus) => {
    log("cleanupStream:start", { nextStatus, active: streamActiveRef.current });
    if (streamActiveRef.current) {
      try {
        await getModuleOrThrow().stopTcpStream();
      } catch (error) {
        log("cleanupStream:stop_error", { message: error?.message });
      }
    }

    streamActiveRef.current = false;
    setIsReceiving(false);
    setLatestData([]);
    setSampleCount(0);
    if (nextStatus) {
      setStatus(nextStatus);
    }
    log("cleanupStream:done", { nextStatus });
  };

  useEffect(() => {
    log("useEffect:mount");

    if (!RTLSDRModule) {
      setStatus("RTLSDR native module unavailable");
      return () => {};
    }

    const emitter = new NativeEventEmitter(RTLSDRModule);
    const statusSub = emitter.addListener("onTcpStatus", (event) => {
      if (event?.status) {
        setStatus(event.status);
      }
    });

    const errorSub = emitter.addListener("onTcpError", (event) => {
      const message = event?.message || event?.error || "Unknown native TCP error";
      setStatus("Socket error");
      Alert.alert("Socket Error", message);
    });

    const spectrumSub = emitter.addListener("onSpectrum", (event) => {
      const spec = Array.isArray(event?.spectrum) ? event.spectrum : [];
      console.log("sepcuturn raw data", spec);
      if (spec.length > 0) {
        setSpectrum(spec);
        log("onSpectrum", { bins: spec.length, min: Math.min(...spec).toFixed(1), max: Math.max(...spec).toFixed(1) });
      }
    });

    subscriptionsRef.current = [statusSub, errorSub, spectrumSub];

    return () => {
      log("useEffect:unmount");
      subscriptionsRef.current.forEach((sub) => sub.remove());
      subscriptionsRef.current = [];
      getModuleOrThrow()
        .stopTcpStream()
        .catch(() => {});
      streamActiveRef.current = false;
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
      await getModuleOrThrow().setTcpFrequency(presetFrequency);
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
      const freq = parseFrequency(frequency);
      if (!Number.isFinite(freq) || freq <= 0) {
        throw new Error("Enter a valid frequency in Hz, kHz, MHz, or GHz");
      }
      await getModuleOrThrow().setTcpFrequency(freq);
      setFrequency(formatHz(freq));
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
      const rate = parseFrequency(sampleRate);
      if (!Number.isFinite(rate) || rate <= 0) {
        throw new Error("Enter a valid sample rate in Hz, kHz, MHz, or GHz");
      }
      await getModuleOrThrow().setTcpSampleRate(rate);
      setSampleRate(formatHz(rate));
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

      await getModuleOrThrow().setTcpGain(gainValue);
      if (gainValue === -1) {
        setStatus("Gain: Auto");
        log("handleSetGain:ok:auto");
      } else {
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

      const parsedPort = Number.parseInt(port, 10);
      if (!Number.isFinite(parsedPort) || parsedPort <= 0 || parsedPort > 65535) {
        throw new Error("Enter a valid port number (1-65535)");
      }

      if (!host.trim()) {
        throw new Error("Enter a valid host or IP address");
      }

      setSampleCount(0);
      setLatestData([]);
      setStatus(`Connecting to ${host.trim()}:${parsedPort}...`);

      const freq = parseFrequency(frequency);
      const rate = parseFrequency(sampleRate);
      const gainValue = Number.parseFloat(gain);

      if (!Number.isFinite(freq) || freq <= 0) {
        throw new Error("Enter a valid frequency in Hz, kHz, MHz, or GHz");
      }
      if (!Number.isFinite(rate) || rate <= 0) {
        throw new Error("Enter a valid sample rate in Hz, kHz, MHz, or GHz");
      }
      if (!Number.isFinite(gainValue)) {
        throw new Error("Enter -1 for auto or a numeric gain value in dB");
      }

      await getModuleOrThrow().startTcpStream(host.trim(), parsedPort, freq, rate, gainValue);
      streamActiveRef.current = true;
      setIsReceiving(true);
      setStatus("Connected. Streaming via native module...");
      log("handleStartReceiving:ok", { host: host.trim(), parsedPort, freq, rate, gainValue });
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
      await cleanupStream("Stopped");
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
      await cleanupStream("Disconnected");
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
          <Text style={styles.configLabel}>Center Frequency (Hz / kHz / MHz / GHz)</Text>
          <View style={styles.inputGroup}>
            <TextInput style={styles.input} value={frequency} onChangeText={setFrequency} placeholder="98 MHz" keyboardType="default" autoCapitalize="none" autoCorrect={false} />
            <TouchableOpacity style={styles.smallButton} onPress={handleSetFrequency} disabled={loading}>
              <Text style={styles.smallButtonText}>Set</Text>
            </TouchableOpacity>
          </View>
          <Text style={styles.hint}>Examples: 98000000, 98 MHz, 0.098 GHz</Text>
        </View>

        {/* Sample Rate */}
        <View style={styles.configGroup}>
          <Text style={styles.configLabel}>Sample Rate (Hz / kHz / MHz / GHz)</Text>
          <View style={styles.inputGroup}>
            <TextInput style={styles.input} value={sampleRate} onChangeText={setSampleRate} placeholder="1.024 MHz" keyboardType="default" autoCapitalize="none" autoCorrect={false} />
            <TouchableOpacity style={styles.smallButton} onPress={handleSetSampleRate} disabled={loading}>
              <Text style={styles.smallButtonText}>Set</Text>
            </TouchableOpacity>
          </View>
          <Text style={styles.hint}>Examples: 1024000, 1.024 MHz, 512 kHz</Text>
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
          <Text style={styles.hint}>-1 = Auto, try: 0, 9.6, 19.2, 38.4 dB</Text>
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

            {/* Real-time spectrum analyzer (smoothed SVG line) */}
            {spectrum.length > 0 && (
              <View style={styles.spectrumContainer}>
                <Text style={styles.spectrumTitle}>RF Spectrum (dB Scale)</Text>
                <View style={styles.spectrumChart}>
                  <View style={styles.spectrumGridLeft}>
                    <Text style={styles.dbLabel}>0</Text>
                    <Text style={styles.dbLabel}>-20</Text>
                    <Text style={styles.dbLabel}>-40</Text>
                    <Text style={styles.dbLabel}>-60</Text>
                    <Text style={styles.dbLabel}>-80</Text>
                    <Text style={styles.dbLabel}>-90</Text>
                  </View>
                  <View
                    style={styles.spectrumLineArea}
                    onLayout={(event) => {
                      const measuredWidth = event.nativeEvent.layout.width;
                      if (measuredWidth > 0) {
                        setSpectrumChartWidth(measuredWidth);
                      }
                    }}
                  >
                    <Svg width="100%" height="100%">
                      {spectrumPath ? <Path d={spectrumPath} stroke="#00e5ff" strokeWidth={6} opacity={0.2} fill="none" /> : null}
                      {spectrumPath ? <Path d={spectrumPath} stroke="#00e5ff" strokeWidth={2} fill="none" /> : null}
                      {peakPoint ? <Line x1={peakPoint.x} y1={0} x2={peakPoint.x} y2={peakPoint.y} stroke="#00ff66" strokeWidth={2.5} opacity={0.95} /> : null}
                      {peakPoint ? <Circle cx={peakPoint.x} cy={peakPoint.y} r={4} fill="#00ff66" /> : null}
                    </Svg>
                  </View>
                </View>
                <View style={styles.frequencyAxis}>
                  <Text style={styles.frequencyAxisLabel}>{hasSpectrumSpan ? formatHz(spectrumStartHz) : "Start"}</Text>
                  <Text style={styles.frequencyAxisLabel}>{hasSpectrumSpan ? formatHz(spectrumCenterHz) : "Center"}</Text>
                  <Text style={styles.frequencyAxisLabel}>{hasSpectrumSpan ? formatHz(spectrumEndHz) : "End"}</Text>
                </View>
                <Text style={styles.spectrumInfo}>
                  Min: {smoothedSpectrum.length > 0 ? Math.min(...smoothedSpectrum).toFixed(1) : "N/A"} dB | Max: {smoothedSpectrum.length > 0 ? Math.max(...smoothedSpectrum).toFixed(1) : "N/A"} dB
                </Text>
              </View>
            )}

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
    backgroundColor: "#668968",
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

  // 📊 SPECTRUM STYLES
  spectrumContainer: {
    marginTop: 15,
    backgroundColor: "#1a1a2e",
    padding: 10,
    borderRadius: 8,
    borderTopWidth: 2,
    borderTopColor: "#667eea",
  },
  spectrumTitle: {
    fontSize: 13,
    fontWeight: "600",
    color: "#00ff88",
    marginBottom: 10,
    fontFamily: "monospace",
  },
  spectrumChart: {
    flexDirection: "row",
    height: 150,
    backgroundColor: "#0f1419",
    borderRadius: 4,
    overflow: "hidden",
    marginBottom: 8,
  },
  spectrumGridLeft: {
    width: 40,
    paddingVertical: 5,
    paddingHorizontal: 5,
    justifyContent: "space-between",
    borderRightWidth: 1,
    borderRightColor: "#444",
  },
  dbLabel: {
    fontSize: 9,
    color: "#888",
    fontFamily: "monospace",
  },
  spectrumLineArea: {
    flex: 1,
    height: SPECTRUM_HEIGHT,
    paddingHorizontal: 2,
    justifyContent: "center",
  },
  spectrumInfo: {
    fontSize: 11,
    color: "#aaa",
    textAlign: "center",
    fontFamily: "monospace",
  },
  frequencyAxis: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 6,
    marginBottom: 2,
    paddingHorizontal: 2,
  },
  frequencyAxisLabel: {
    flex: 1,
    fontSize: 10,
    color: "#9de7ff",
    fontFamily: "monospace",
    textAlign: "center",
  },
});

export default RTLSDRPage;
