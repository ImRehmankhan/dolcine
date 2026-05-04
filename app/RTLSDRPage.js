import { Canvas, Path, Skia } from "@shopify/react-native-skia";
import * as Location from "expo-location";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, NativeEventEmitter, NativeModules, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";

const { RTLSDRModule } = NativeModules;

const LOG_PREFIX = "[RTLSDRPage]";
const SPECTRUM_HEIGHT = 200;
const MAX_POINTS = 100;
const SIGNAL_SAMPLE_INTERVAL_MS = 600;
const CHART_DB_MIN = 0;
const CHART_DB_MAX = 10;
const MIN_ZOOM = 1;
const MAX_ZOOM = 8;

// Peak history chart component.
const SpectrumCanvas = ({ data, width, height, peakInfo }) => {
  const chartPoints = useMemo(() => {
    if (!Array.isArray(data) || data.length === 0 || width <= 0 || height <= 0) {
      return [];
    }

    const dBMin = CHART_DB_MIN;
    const dBMax = CHART_DB_MAX;
    const range = dBMax - dBMin;
    const denominator = Math.max(1, data.length - 1);

    return data.map((v, i) => {
      const x = (i / denominator) * width;
      const value = Number(v);
      const normalized = (value - dBMin) / range;
      const y = height - normalized * height;
      return { x, y };
    });
  }, [data, width, height]);

  const spectrumPath = useMemo(() => {
    if (chartPoints.length === 0) {
      return null;
    }

    const path = Skia.Path.Make();
    path.moveTo(chartPoints[0].x, chartPoints[0].y);

    // Use quadratic curves instead of straight line segments for a calmer visual style.
    for (let i = 1; i < chartPoints.length; i++) {
      const prev = chartPoints[i - 1];
      const curr = chartPoints[i];
      const cpX = (prev.x + curr.x) / 2;
      path.quadTo(cpX, prev.y, curr.x, curr.y);
    }

    return path;
  }, [chartPoints]);

  const fillPath = useMemo(() => {
    if (chartPoints.length === 0) {
      return null;
    }

    const path = Skia.Path.Make();
    path.moveTo(chartPoints[0].x, height);
    path.lineTo(chartPoints[0].x, chartPoints[0].y);

    for (let i = 1; i < chartPoints.length; i++) {
      const prev = chartPoints[i - 1];
      const curr = chartPoints[i];
      const cpX = (prev.x + curr.x) / 2;
      path.quadTo(cpX, prev.y, curr.x, curr.y);
    }

    const lastPoint = chartPoints[chartPoints.length - 1];
    path.lineTo(lastPoint.x, height);
    path.close();
    return path;
  }, [chartPoints, height]);

  const peakCirclePath = useMemo(() => {
    if (peakInfo.peakIndex >= 0 && chartPoints.length > 0) {
      const peak = chartPoints[Math.min(peakInfo.peakIndex, chartPoints.length - 1)];
      const path = Skia.Path.Make();
      path.addCircle(peak.x, peak.y, 5);
      return path;
    }
    return null;
  }, [peakInfo, chartPoints]);

  // Memoize Paint objects (CRITICAL - don't recreate every render)
  const linePaint = useMemo(() => {
    const p = Skia.Paint();
    p.setColor(Skia.Color("#00ff88"));
    p.setStrokeWidth(0.5);
    p.setStyle(1); // Stroke
    p.setAntiAlias(true);
    return p;
  }, []);

  const fillPaint = useMemo(() => {
    const p = Skia.Paint();
    p.setColor(Skia.Color("#00ff8826")); // Cyan with alpha
    p.setStyle(0); // Fill
    p.setAntiAlias(true);
    return p;
  }, []);

  const gridPaint = useMemo(() => {
    const p = Skia.Paint();
    p.setColor(Skia.Color("#333333"));
    p.setStrokeWidth(0.5);
    p.setStyle(1); // Stroke
    p.setAntiAlias(true);
    return p;
  }, []);

  const peakPaint = useMemo(() => {
    const p = Skia.Paint();
    p.setColor(Skia.Color("#198005"));
    p.setStyle(0); // Fill
    p.setAntiAlias(true);
    return p;
  }, []);

  // Safety check
  if (!width || !height || !data?.length || chartPoints.length === 0) {
    return null;
  }

  return (
    <Canvas style={{ height, flexShrink: 0 }}>
      {/* Grid lines */}
      <Path path={Skia.Path.Make(`M 0 ${height * 0.25} L ${width} ${height * 0.25}`)} paint={gridPaint} />
      <Path path={Skia.Path.Make(`M 0 ${height * 0.5} L ${width} ${height * 0.5}`)} paint={gridPaint} />
      <Path path={Skia.Path.Make(`M 0 ${height * 0.75} L ${width} ${height * 0.75}`)} paint={gridPaint} />

      {/* Background fill under spectrum */}
      {fillPath && <Path path={fillPath} paint={fillPaint} />}

      {/* Main spectrum line */}
      {spectrumPath && <Path path={spectrumPath} paint={linePaint} />}

      {/* Peak indicator circle */}
      {peakCirclePath && <Path path={peakCirclePath} paint={peakPaint} />}
    </Canvas>
  );
};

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
  const [signalHistory, setSignalHistory] = useState([]);
  const [signalChartWidth, setSignalChartWidth] = useState(0);
  const [measurements, setMeasurements] = useState([]); // [{angle: degrees, power: dBm}, ...]
  const [bestDirection, setBestDirection] = useState(null); // Best angle found
  const [bestDirectionPower, setBestDirectionPower] = useState(null);
  const [currentAngle, setCurrentAngle] = useState(0); // Current device heading (degrees)
  const [headingPermissionGranted, setHeadingPermissionGranted] = useState(false);
  const [signalByAngle, setSignalByAngle] = useState(() => Array(360).fill(null));
  const [lastStrongDirection, setLastStrongDirection] = useState(null);
  const [lastStrongPower, setLastStrongPower] = useState(null);
  const [prevStrongestPower, setPrevStrongestPower] = useState(-Infinity); // Hysteresis threshold for needle stability
  const currentFrequency = frequency;

  const subscriptionsRef = useRef([]);
  const streamActiveRef = useRef(false);
  const headingSubscriptionRef = useRef(null);
  const lastAngleRef = useRef(null);

  // Parse frequency string to Hz
  const parseFrequency = (value) => {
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
  };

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

  // Current frequency as Hz and a safe display string
  const currentFreqHz = useMemo(() => parseFrequency(currentFrequency), [currentFrequency]);
  const currentFreqDisplay = Number.isFinite(currentFreqHz) ? formatHz(currentFreqHz) : currentFrequency;

  const signalHistoryData = useMemo(() => signalHistory.slice(-MAX_POINTS), [signalHistory]);

  const signalPeak = useMemo(() => {
    if (signalHistoryData.length === 0) {
      return Number.NaN;
    }

    return signalHistoryData.reduce((maxValue, value) => (value > maxValue ? value : maxValue), signalHistoryData[0]);
  }, [signalHistoryData]);

  const latestSignal = useMemo(() => {
    if (signalHistoryData.length === 0) {
      return Number.NaN;
    }

    return signalHistoryData[signalHistoryData.length - 1];
  }, [signalHistoryData]);

  const signalHistoryMinMax = useMemo(() => {
    if (!signalHistoryData || signalHistoryData.length === 0) {
      return { min: CHART_DB_MIN, max: CHART_DB_MAX };
    }

    const finiteValues = signalHistoryData.filter(Number.isFinite);
    if (finiteValues.length === 0) {
      return { min: CHART_DB_MIN, max: CHART_DB_MAX };
    }

    const min = Math.min(...finiteValues);
    const max = Math.max(...finiteValues);

    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      return { min: CHART_DB_MIN, max: CHART_DB_MAX };
    }

    if (Math.abs(max - min) < 1e-6) {
      return { min: min - 1, max: max + 1 };
    }

    return { min, max };
  }, [signalHistoryData]);

  const signalHistoryIndex = useMemo(() => {
    if (signalHistoryData.length === 0 || !Number.isFinite(latestSignal)) {
      return -1;
    }

    return signalHistoryData.length - 1;
  }, [signalHistoryData, latestSignal]);

  const axisMinMax = useMemo(() => {
    if (!signalHistoryData || signalHistoryData.length === 0) {
      return { min: CHART_DB_MIN, max: CHART_DB_MAX };
    }
    const max = Math.max(...signalHistoryData.filter(Number.isFinite));
    const min = Math.min(...signalHistoryData.filter(Number.isFinite));
    if (!Number.isFinite(max) || !Number.isFinite(min)) {
      return { min: CHART_DB_MIN, max: CHART_DB_MAX };
    }
    return { min, max };
  }, [signalHistoryData]);

  const signalAxisLabels = useMemo(() => {
    let max = axisMinMax.max;
    let min = axisMinMax.min;
    if (!Number.isFinite(max) || !Number.isFinite(min)) {
      max = CHART_DB_MAX;
      min = CHART_DB_MIN;
    }

    // Ensure a range when min === max so labels differ
    if (Math.abs(max - min) < 1e-6) {
      max = max + 3;
      min = min - 2;
    }

    const floatVals = Array.from({ length: 6 }, (_, index) => max - (max - min) * (index / 5));
    const intVals = floatVals.map((v) => Math.round(v));

    // If rounding causes duplicates, fall back to a simple descending integer sequence from rounded max
    const uniqueSet = new Set(intVals);
    if (uniqueSet.size < intVals.length) {
      const top = Math.round(max);
      return Array.from({ length: 6 }, (_, i) => `${top - i} dB`);
    }

    return intVals.map((v) => `${v} dB`);
  }, [axisMinMax]);

  const signalTimeLabels = useMemo(() => {
    const totalWindowMs = Math.max(0, (MAX_POINTS - 1) * SIGNAL_SAMPLE_INTERVAL_MS);
    return [`${(totalWindowMs / 1000).toFixed(1)}s`, `${((totalWindowMs * 0.75) / 1000).toFixed(1)}s`, `${((totalWindowMs * 0.5) / 1000).toFixed(1)}s`, `${((totalWindowMs * 0.25) / 1000).toFixed(1)}s`, "0.0s"];
  }, []);

  const smoothAngle = (previousAngle, nextAngle) => {
    const diff = ((nextAngle - previousAngle + 540) % 360) - 180;
    return (previousAngle + diff * 0.2 + 360) % 360;
  };

  // Calculate best direction from all measurements
  const calculateBestDirection = () => {
    if (measurements.length < 10) {
      return null;
    }

    let sumX = 0;
    let sumY = 0;
    let totalWeight = 0;

    measurements.forEach((measurement) => {
      const radians = (measurement.angle * Math.PI) / 180;
      const weight = Math.max(0, measurement.power + 100);

      sumX += weight * Math.cos(radians);
      sumY += weight * Math.sin(radians);
      totalWeight += weight;
    });

    if (totalWeight <= 0) {
      return null;
    }

    const averageAngle = (Math.atan2(sumY, sumX) * 180) / Math.PI;
    const normalizedAngle = (averageAngle + 360) % 360;
    const averagePower = measurements.reduce((sum, measurement) => sum + measurement.power, 0) / measurements.length;

    return {
      angle: normalizedAngle,
      power: averagePower,
    };
  };

  // Format angle as compass direction (N, NE, E, SE, etc)
  const getCompassDirection = (angle) => {
    const directions = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
    const index = Math.round((angle % 360) / 22.5) % 16;
    return directions[index];
  };

  const signalRelativeAngle = lastStrongDirection !== null ? (lastStrongDirection - currentAngle + 360) % 360 : null;

  // Update best direction whenever measurements change
  useEffect(() => {
    const best = calculateBestDirection();
    setBestDirection(best?.angle ?? null);
    setBestDirectionPower(best?.power ?? null);
    if (best !== null) {
    }
  }, [measurements]);

  const getStablePower = (currentPower) => {
    const lastSamples = signalHistoryData.slice(-4);
    const samplePool = [...lastSamples, currentPower].filter((power) => Number.isFinite(power));

    if (samplePool.length === 0) {
      return -100;
    }

    return samplePool.reduce((sum, power) => sum + power, 0) / samplePool.length;
  };

  useEffect(() => {
    if (!isReceiving) {
      return () => {};
    }

    let cancelled = false;

    const startHeadingWatch = async () => {
      try {
        const permission = await Location.requestForegroundPermissionsAsync();
        if (cancelled) {
          return;
        }

        const granted = permission?.status === Location.PermissionStatus.GRANTED;
        setHeadingPermissionGranted(granted);

        if (!granted) {
          setStatus("Heading permission denied");
          return;
        }

        const subscription = await Location.watchHeadingAsync(
          (heading) => {

            const nextHeading = Number.isFinite(heading?.magHeading) ? heading.magHeading : heading?.trueHeading;

            if (!Number.isFinite(nextHeading)) {
              return;
            }

            const normalizedHeading = ((nextHeading % 360) + 360) % 360;
            setCurrentAngle((prev) => smoothAngle(prev, normalizedHeading));
          },
          (errorMessage) => {
          },
        );

        if (!cancelled) {
          headingSubscriptionRef.current = subscription;
        }
      } catch (error) {
      }
    };

    startHeadingWatch();

    return () => {
      cancelled = true;
      headingSubscriptionRef.current?.remove?.();
      headingSubscriptionRef.current = null;
    };
  }, [isReceiving]);

  useEffect(() => {
    if (!isReceiving || !headingPermissionGranted) return;
    if (!Number.isFinite(currentAngle) || !Number.isFinite(latestSignal)) return;

    if (lastAngleRef.current === null) {
      lastAngleRef.current = currentAngle;
      return;
    }

    const rawDiff = Math.abs(currentAngle - lastAngleRef.current);
    const diff = Math.min(rawDiff, 360 - rawDiff);

    if (diff < 2) return;

    const strongPower = Number.isFinite(latestSignal) ? latestSignal : getStablePower(signalPeak);
    const roundedAngle = ((Math.round(currentAngle) % 360) + 360) % 360;

    setMeasurements((prev) => {
      const next = [...prev, { angle: roundedAngle, power: strongPower }];
      return next.length > 720 ? next.slice(next.length - 720) : next;
    });

    setSignalByAngle((prev) => {
      const next = [...prev];
      const existing = next[roundedAngle];
      next[roundedAngle] = Number.isFinite(existing) ? Math.max(existing, strongPower) : strongPower;
      return next;
    });

    lastAngleRef.current = currentAngle;
  }, [currentAngle, latestSignal, isReceiving, headingPermissionGranted]);

  useEffect(() => {
    let strongestAngle = null;
    let strongestPower = -Infinity;

    for (let angle = 0; angle < signalByAngle.length; angle += 1) {
      const power = signalByAngle[angle];
      if (Number.isFinite(power) && power > strongestPower) {
        strongestPower = power;
        strongestAngle = angle;
      }
    }

    // Hysteresis: only switch to new direction if signal is 2dB stronger
    // This prevents needle from jumping around as device rotates
    const HYSTERESIS_THRESHOLD = 0;
    if (strongestAngle !== null && strongestPower > prevStrongestPower + HYSTERESIS_THRESHOLD) {
      setLastStrongDirection(strongestAngle);
      setLastStrongPower(strongestPower);
      setPrevStrongestPower(strongestPower);
      
    }
  }, [signalByAngle, prevStrongestPower]);

  const cleanupStream = async (nextStatus) => {
    
    if (streamActiveRef.current) {
      try {
        await getModuleOrThrow().stopTcpStream();
      } catch (error) {
       
      }
    }

    streamActiveRef.current = false;
    setIsReceiving(false);
    setLatestData([]);
    setSampleCount(0);
    setSignalHistory([]);
    setMeasurements([]);
    setSignalByAngle(Array(360).fill(null));
    setLastStrongDirection(null);
    setLastStrongPower(null);
    setPrevStrongestPower(-Infinity); // Reset hysteresis for next session
    lastAngleRef.current = null;
    if (nextStatus) {
      setStatus(nextStatus);
    }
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
      const peakValue = Number(event?.peak ?? event?.db);
      console.log("sepcuturn raw data", peakValue);
      if (Number.isFinite(peakValue)) {
        setSignalHistory((prev) => {
          const next = [...prev, Number(peakValue.toFixed(2))];
          return next.length > MAX_POINTS ? next.slice(next.length - MAX_POINTS) : next;
        });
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
    try {
      if (!isReceiving) {
        Alert.alert("Not Receiving", "Please start receiving first to apply presets");
        return;
      }

      setLoading(true);
      setStatus("Applying preset...");
      const presetFrequency = preset.frequency;
      setFrequency(presetFrequency.toString());
      await getModuleOrThrow().setTcpFrequency(presetFrequency);
      setStatus(`Preset applied: ${preset.name}`);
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
      const freq = parseFrequency(frequency);
      if (!Number.isFinite(freq) || freq <= 0) {
        throw new Error("Enter a valid frequency in Hz, kHz, MHz, or GHz");
      }
      await getModuleOrThrow().setTcpFrequency(freq);
      setFrequency(formatHz(freq));
      setStatus(`Frequency: ${formatHz(freq)}`);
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
      const rate = parseFrequency(sampleRate);
      if (!Number.isFinite(rate) || rate <= 0) {
        throw new Error("Enter a valid sample rate in Hz, kHz, MHz, or GHz");
      }
      await getModuleOrThrow().setTcpSampleRate(rate);
      setSampleRate(formatHz(rate));
      setStatus(`Sample Rate: ${formatHz(rate)}`);
    } catch (error) {
      setStatus("Sample rate error");
      Alert.alert("Error", error.message);
    } finally {
      log("handleSetSampleRate:finally");
      setLoading(false);
    }
  };

  const handleSetGain = async () => {
    try {
      setLoading(true);
      const gainValue = Number.parseFloat(gain);
      if (!Number.isFinite(gainValue)) {
        throw new Error("Enter -1 for auto or a numeric gain value in dB");
      }

      await getModuleOrThrow().setTcpGain(gainValue);
      if (gainValue === -1) {
        setStatus("Gain: Auto");
      } else {
        setStatus(`Gain: ${gainValue} dB`);
      }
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
      await cleanupStream("Stopped");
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
      await cleanupStream("Disconnected");
      setSampleCount(0);
      setLatestData([]);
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

            {/* Real-time spectrum analyzer (Skia Canvas) */}
            {signalHistory.length > 0 && (
              <View style={styles.spectrumContainer}>
                <View style={styles.spectrumHeaderRow}>
                  <Text style={styles.spectrumTitle}>Signal History Analyzer</Text>
                </View>
                <View style={styles.spectrumChart}>
                  <View style={styles.spectrumGridLeft}>
                    {signalAxisLabels.map((label, index) => (
                      <Text key={`${label}-${index}`} style={styles.dbLabel}>
                        {label}
                      </Text>
                    ))}
                  </View>
                  <View
                    style={styles.spectrumLineArea}
                    onLayout={(event) => {
                      const measuredWidth = event.nativeEvent.layout.width;
                      if (measuredWidth > 0) {
                        setSignalChartWidth(measuredWidth);
                      }
                    }}
                  >
                    {signalChartWidth > 0 && <SpectrumCanvas data={signalHistoryData} width={signalChartWidth} height={SPECTRUM_HEIGHT} peakInfo={{ peakIndex: signalHistoryIndex }} />}
                  </View>
                </View>

                {/* <View style={styles.spectrumTimeAxis}>
                  {signalTimeLabels.map((label, index) => (
                    <Text key={`${label}-${index}`} style={styles.spectrumTimeLabel}>
                      {label}
                    </Text>
                  ))}
                </View> */}

                {/* <Text style={styles.spectrumHint}>
                  {MAX_POINTS}-sample rolling window, one point every {SIGNAL_SAMPLE_INTERVAL_MS} ms
                </Text> */}
              </View>
            )}

            <View style={styles.signalCard}>
              <Text style={styles.signalTitle}>SIGNAL DETAILS</Text>

              <View style={styles.freqRow}>
                <Text style={styles.freqValue}>{Number.isFinite(currentFreqHz) ? currentFreqDisplay : "N/A"}</Text>
                <View style={styles.activeBadge}>
                  <Text style={styles.activeText}>ACTIVE</Text>
                </View>
              </View>

              {/* <Text style={styles.freqRefLabel}>Center: {currentFreqDisplay}</Text> */}

              <Text style={styles.signalLabel}>Signal Strength</Text>
              <Text style={styles.signalValue}>{Number.isFinite(latestSignal) ? latestSignal.toFixed(1) : "N/A"} dB</Text>

              {/* Progress bar */}
              <View style={styles.barContainer}>
                <View
                  style={[
                    styles.barFill,
                    {
                      width: `${Math.min(
                        100,
                        Math.max(
                          0,
                          (((Number.isFinite(latestSignal) ? latestSignal : signalHistoryMinMax.min) - signalHistoryMinMax.min) /
                            Math.max(1e-6, signalHistoryMinMax.max - signalHistoryMinMax.min)) *
                            100,
                        ),
                      )}%`,
                    },
                  ]}
                />
              </View>

              {/* Scale */}
              <View style={styles.barLabels}>
                <Text style={styles.barText}>{`${Math.floor(signalHistoryMinMax.min + 10)} dB`}</Text>
                <Text style={styles.barText}>{`${Math.floor(signalHistoryMinMax.max + 10)} dB`}</Text>
              </View>
            </View>

            <View style={styles.compassCard}>
              <View style={styles.compassHeaderRow}>
                <View>
                  <Text style={styles.compassTitle}>COMPASS</Text>
                  <Text style={styles.compassSubtitle}>Direction Finding</Text>
                </View>
                <View style={styles.directionDisplay}>
                  <Text style={styles.compassBearing}>{Number.isFinite(currentAngle) ? `${currentAngle.toFixed(0)}°` : "---°"}</Text>
                  <Text style={styles.directionText}>{Number.isFinite(currentAngle) ? getCompassDirection(currentAngle) : "---"}</Text>
                </View>
              </View>

              <View style={styles.compassDial}>
                <View style={styles.compassNorthPointer}>
                  <Text style={styles.compassNorthLabel}></Text>
                  <View style={styles.compassNorthTriangle} />
                </View>

                <View
                  style={[
                    styles.compassRing,
                    {
                      transform: [{ rotate: `${-currentAngle}deg` }],
                    },
                  ]}
                >
                  <Text style={[styles.compassLabel, styles.compassLabelE]}>E</Text>
                  <Text style={[styles.compassLabel, styles.compassLabelN]}>N</Text>
                  <Text style={[styles.compassLabel, styles.compassLabelS]}>S</Text>
                  <Text style={[styles.compassLabel, styles.compassLabelW]}>W</Text>

                  <View style={[styles.compassTick, styles.compassTickTop]} />
                  <View style={[styles.compassTick, styles.compassTickRight]} />
                  <View style={[styles.compassTick, styles.compassTickBottom]} />
                  <View style={[styles.compassTick, styles.compassTickLeft]} />
                </View>

                {signalRelativeAngle !== null && (
                  <View
                    style={[
                      styles.signalNeedleOuter,
                      {
                        transform: [{ rotate: `${signalRelativeAngle}deg` }],
                      },
                    ]}
                  >
                    <View style={styles.signalNeedleHead} />
                    <View style={styles.signalNeedleTail} />
                  </View>
                )}

                <View style={styles.compassCenterDot} />
              </View>

              {bestDirection !== null && (
                <View style={styles.resultBox}>
                  <Text style={styles.resultLabel}> Best Direction Found</Text>
                  <Text style={styles.resultAngle}>
                    {bestDirection.toFixed(1)}° {getCompassDirection(bestDirection)}
                  </Text>
                  <Text style={styles.resultPower}>Signal: <Text style={styles.signalValue}>{Number.isFinite(latestSignal) ? latestSignal.toFixed(1) : "N/A"} dB</Text></Text>
                  {lastStrongDirection !== null && (
                    <Text style={styles.lastStrongText}>
                      Last Strong: {lastStrongDirection.toFixed(0)}° {getCompassDirection(lastStrongDirection)} ({Number.isFinite(lastStrongPower) ? `${lastStrongPower.toFixed(1)} dB` : "N/A"})
                    </Text>
                  )}
                </View>
              )}
            </View>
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
  spectrumHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  zoomControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  zoomButton: {
    width: 24,
    height: 24,
    borderRadius: 6,
    backgroundColor: "#132033",
    borderWidth: 1,
    borderColor: "#2d425f",
    alignItems: "center",
    justifyContent: "center",
  },
  zoomButtonText: {
    color: "#8fd3ff",
    fontSize: 15,
    fontWeight: "700",
    lineHeight: 18,
  },
  zoomLevelText: {
    color: "#9cb7d8",
    fontSize: 11,
    minWidth: 34,
    textAlign: "center",
    fontFamily: "monospace",
  },
  spectrumChart: {
    flexDirection: "row",
    height: 220,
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
  spectrumTimeAxis: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 4,
    paddingHorizontal: 2,
  },
  spectrumTimeLabel: {
    color: "#6f7f99",
    fontSize: 9,
    fontFamily: "monospace",
  },
  spectrumHint: {
    color: "#6f7f99",
    fontSize: 10,
    marginTop: 6,
    fontFamily: "monospace",
  },
  signalCard: {
    backgroundColor: "#0b1220",
    borderRadius: 12,
    padding: 16,
    marginTop: 15,
  },

  signalTitle: {
    color: "#8aa0c8",
    fontSize: 12,
    letterSpacing: 1,
    marginBottom: 10,
  },

  freqRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },

  freqValue: {
    fontSize: 28,
    fontWeight: "bold",
    color: "#00ff88",
  },

  activeBadge: {
    borderWidth: 1,
    borderColor: "#00ff88",
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },

  activeText: {
    color: "#00ff88",
    fontSize: 10,
  },

  signalLabel: {
    color: "#8aa0c8",
    marginTop: 15,
    fontSize: 12,
  },

  signalValue: {
    fontSize: 22,
    color: "#00ff88",
    fontWeight: "bold",
    marginTop: 4,
  },

  barContainer: {
    height: 6,
    backgroundColor: "#1f2a3a",
    borderRadius: 4,
    marginTop: 10,
    overflow: "hidden",
  },

  barFill: {
    height: "100%",
    backgroundColor: "#00ff88",
  },

  barLabels: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 6,
  },

  barText: {
    color: "#8aa0c8",
    fontSize: 10,
  },

  freqRefLabel: {
    color: "#5a7b9d",
    fontSize: 11,
    marginTop: 6,
    fontStyle: "italic",
  },

  compassCard: {
    marginTop: 15,
    backgroundColor: "#0f1728",
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: "#233045",
  },

  compassHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 14,
  },

  compassTitle: {
    color: "#8aa0c8",
    fontSize: 12,
    letterSpacing: 1,
  },

  compassBearing: {
    color: "#ffd166",
    fontSize: 14,
    fontWeight: "700",
  },

  compassDial: {
    alignSelf: "center",
    width: 210,
    height: 210,
    borderRadius: 105,
    backgroundColor: "#0b1220",
    borderWidth: 2,
    borderColor: "#334766",
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },

  compassRing: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 105,
  },

  compassNorthPointer: {
    position: "absolute",
    top: 8,
    alignSelf: "center",
    alignItems: "center",
    zIndex: 3,
  },

  compassNorthLabel: {
    color: "#ff6b6b",
    fontSize: 13,
    fontWeight: "800",
    marginBottom: 1,
  },

  compassNorthTriangle: {
    width: 0,
    height: 0,
    borderLeftWidth: 8,
    borderRightWidth: 8,
    borderBottomWidth: 12,
    borderLeftColor: "transparent",
    borderRightColor: "transparent",
    borderBottomColor: "#ff6b6b",
  },

  compassLabel: {
    position: "absolute",
    color: "#d3deef",
    fontWeight: "700",
    fontSize: 14,
  },

  compassLabelE: {
    right: 15,
  },

  compassLabelS: {
    bottom: 12,
  },
  compassLabelN: {
    top: 2,
    color: "#ff6b6b",
  },
  compassLabelW: {
    left: 15,
  },

  compassTick: {
    position: "absolute",
    width: 2,
    height: 12,
    backgroundColor: "#4f6286",
    borderRadius: 2,
  },

  compassTickTop: {
    top: 28,
  },

  compassTickRight: {
    right: 28,
    width: 12,
    height: 2,
  },

  compassTickBottom: {
    bottom: 28,
  },

  compassTickLeft: {
    left: 28,
    width: 12,
    height: 2,
  },

  needleOuter: {
    width: 8,
    height: 120,
    alignItems: "center",
    justifyContent: "space-between",
    transform: [{ rotate: "324deg" }],
  },

  needleHead: {
    width: 0,
    height: 0,
    borderLeftWidth: 10,
    borderRightWidth: 10,
    borderBottomWidth: 45,
    borderLeftColor: "transparent",
    borderRightColor: "transparent",
    borderBottomColor: "#ff6b6b",
  },

  needleTail: {
    width: 0,
    height: 0,
    borderLeftWidth: 7,
    borderRightWidth: 7,
    borderTopWidth: 30,
    borderLeftColor: "transparent",
    borderRightColor: "transparent",
    borderTopColor: "#5f799f",
  },

  compassCenterDot: {
    position: "absolute",
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: "#ffd166",
    borderWidth: 2,
    borderColor: "#1b2740",
  },

  compassHint: {
    textAlign: "center",
    color: "#6f84a9",
    fontSize: 11,
    marginTop: 12,
  },

  compassSubtitle: {
    color: "#5a7b9d",
    fontSize: 11,
    marginTop: 2,
  },

  directionDisplay: {
    alignItems: "flex-end",
  },

  directionText: {
    color: "#ffd166",
    fontSize: 12,
    marginTop: 2,
  },

  angleDisplay: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "#233045",
  },

  angleLabel: {
    color: "#8aa0c8",
    fontSize: 12,
    fontWeight: "600",
    marginBottom: 8,
  },

  rotationControls: {
    flexDirection: "row",
    gap: 8,
  },

  measurementSection: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "#233045",
  },

  measurementLabel: {
    color: "#8aa0c8",
    fontSize: 12,
    fontWeight: "600",
    marginBottom: 8,
  },

  recordingControls: {
    flexDirection: "row",
    gap: 8,
  },

  recordButton: {
    backgroundColor: "#2d5a3d",
    borderWidth: 1,
    borderColor: "#00ff88",
  },

  clearButton: {
    backgroundColor: "#5a3d3d",
    borderWidth: 1,
    borderColor: "#ff6b6b",
  },

  resultBox: {
    marginTop: 12,
    paddingTop: 12,
    paddingBottom: 8,
    borderTopWidth: 1,
    borderTopColor: "#233045",
    backgroundColor: "#1a2a3a",
    borderRadius: 8,
    padding: 10,
  },

  resultLabel: {
    color: "#ffd166",
    fontSize: 11,
    fontWeight: "600",
    marginBottom: 6,
  },

  resultAngle: {
    color: "#00ff88",
    fontSize: 16,
    fontWeight: "bold",
    marginBottom: 4,
  },

  resultPower: {
    color: "#8aa0c8",
    fontSize: 11,
  },
  signalNeedleOuter: {
    position: "absolute",
    width: 7,
    height: 108,
    alignItems: "center",
    justifyContent: "space-between",
    opacity: 0.95,
    zIndex: 2,
    top: "50%",
    left: "50%",
    marginLeft: -3.5,
    marginTop: -54,
  },
  signalNeedleHead: {
    width: 0,
    height: 0,
    borderLeftWidth: 8,
    borderRightWidth: 8,
    borderBottomWidth: 30,
    borderLeftColor: "transparent",
    borderRightColor: "transparent",
    borderBottomColor: "#00ff88",
  },
  signalNeedleTail: {
    width: 0,
    height: 0,
    borderLeftWidth: 6,
    borderRightWidth: 6,
    borderTopWidth: 20,
    borderLeftColor: "transparent",
    borderRightColor: "transparent",
    borderTopColor: "#1f3f32",
  },
  lastStrongText: {
    color: "#ffd166",
    fontSize: 11,
    marginTop: 6,
  },
});

export default RTLSDRPage;
