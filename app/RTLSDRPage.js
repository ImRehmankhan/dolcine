import { Canvas, Path, Skia } from "@shopify/react-native-skia";
import * as Location from "expo-location";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, NativeEventEmitter, NativeModules, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";

const { RTLSDRModule } = NativeModules;

const LOG_PREFIX = "[RTLSDRPage]";
const SPECTRUM_HEIGHT = 200;
const MIN_ZOOM = 1;
const MAX_ZOOM = 8;

// Skia Spectrum Canvas Component - Binance-style smoothing
const SpectrumCanvas = ({ data, width, height, peakInfo }) => {
  const chartPoints = useMemo(() => {
    if (!Array.isArray(data) || data.length === 0 || width <= 0 || height <= 0) {
      return [];
    }

    // Use fixed dB bounds for RF spectrum: 0 dB (top) to -30 dB (bottom)
    const dBMin = -30; // Bottom of visible range
    const dBMax = 0; // Top of visible range
    const range = dBMax - dBMin; // 30 dB range
    const denominator = Math.max(1, data.length - 1);

    return data.map((v, i) => {
      const x = (i / denominator) * width;
      // Clamp value to dB range, then normalize
      const clamped = Math.max(dBMin, Math.min(dBMax, v));
      const normalized = (clamped - dBMin) / range; // 0 to 1, where 1 is at top
      const y = height - normalized * height; // Flip so high dB is at top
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
    <Canvas style={{ height, }}>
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
  const [spectrum, setSpectrum] = useState([]); // FFT spectrum in dB
  const [spectrumChartWidth, setSpectrumChartWidth] = useState(0);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [measurements, setMeasurements] = useState([]); // [{angle: degrees, power: dBm}, ...]
  const [bestDirection, setBestDirection] = useState(null); // Best angle found
  const [bestDirectionPower, setBestDirectionPower] = useState(null);
  const [currentAngle, setCurrentAngle] = useState(0); // Current device heading (degrees)
  const [headingPermissionGranted, setHeadingPermissionGranted] = useState(false);
  const [signalByAngle, setSignalByAngle] = useState(() => Array(360).fill(null));
  const [lastStrongDirection, setLastStrongDirection] = useState(null);
  const [lastStrongPower, setLastStrongPower] = useState(null);
  const currentFrequency = frequency;

  const subscriptionsRef = useRef([]);
  const streamActiveRef = useRef(false);
  const prevSpectrumRef = useRef([]);
  const pinchStartDistanceRef = useRef(null);
  const pinchStartZoomRef = useRef(1);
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

  // Convert FFT bin index to frequency
  const binToFrequency = (binIndex) => {
    const Fc = parseFrequency(frequency); // Center frequency (Hz)
    const Fs = parseFrequency(sampleRate); // Sample rate (Hz)
    const N = spectrum.length; // FFT size

    if (!Number.isFinite(Fc) || !Number.isFinite(Fs) || N <= 0) {
      return NaN;
    }

    // Formula: frequency(i) = Fc + (i - N/2) * (Fs / N)
    return Fc + (binIndex - N / 2) * (Fs / N);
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

  const smoothSpectrum = (data) => {
    const alpha = 0.1; // Even stronger EMA smoothing for maximum smoothness

    const smoothed = data.map((v, i) => {
      const prev = prevSpectrumRef.current[i] ?? v;
      return alpha * v + (1 - alpha) * prev;
    });

    prevSpectrumRef.current = smoothed;
    return smoothed;
  };

  const downsample = (data, targetPoints = 150) => {
    if (!Array.isArray(data) || data.length <= targetPoints) {
      return data;
    }

    const bucketSize = data.length / targetPoints;
    const result = [];

    for (let i = 0; i < targetPoints; i++) {
      const start = Math.floor(i * bucketSize);
      const end = Math.min(data.length, Math.floor((i + 1) * bucketSize));
      let sum = 0;
      let count = 0;

      for (let j = start; j < end; j++) {
        sum += data[j];
        count += 1;
      }

      result.push(count > 0 ? sum / count : (data[start] ?? 0));
    }

    return result;
  };

  // Calculate peak frequency and value for display
  const getPeakInfo = () => {
    if (spectrum.length === 0) return { peak: -100, peakIndex: -1, peakFrequency: NaN };

    // Find peak in original spectrum (not downsampled) for accurate frequency
    const spectrumPeakIndex = spectrum.reduce((maxIdx, curr, idx) => (spectrum[maxIdx] < curr ? idx : maxIdx), 0);
    const peakValue = spectrum[spectrumPeakIndex];
    const peakFrequency = binToFrequency(spectrumPeakIndex);

    // Also return index for chart display (in downsampled data)
    const chartPeakIndex = chartData.reduce((maxIdx, curr, idx) => (chartData[maxIdx] < curr ? idx : maxIdx), 0);

    return {
      peak: peakValue,
      peakIndex: chartPeakIndex,
      peakFrequency: peakFrequency,
    };
  };

  const smoothedSpectrum = useMemo(() => smoothSpectrum(spectrum), [spectrum]);
  const chartData = useMemo(() => downsample(smoothedSpectrum, 100), [smoothedSpectrum]);
  const peakInfo = useMemo(() => getPeakInfo(), [chartData]);

  const visibleSpectrumData = useMemo(() => {
    if (!Array.isArray(chartData) || chartData.length === 0) {
      return [];
    }

    const visiblePoints = Math.max(16, Math.floor(chartData.length / zoomLevel));
    const center = Math.floor(chartData.length / 2);
    const halfWindow = Math.floor(visiblePoints / 2);
    const start = Math.max(0, center - halfWindow);
    const end = Math.min(chartData.length, start + visiblePoints);
    const correctedStart = Math.max(0, end - visiblePoints);

    return chartData.slice(correctedStart, end);
  }, [chartData, zoomLevel]);

  const visiblePeakInfo = useMemo(() => {
    if (!Array.isArray(visibleSpectrumData) || visibleSpectrumData.length === 0) {
      return { peak: -100, peakIndex: -1, peakFrequency: NaN };
    }

    const localPeakIndex = visibleSpectrumData.reduce((maxIdx, curr, idx) => (visibleSpectrumData[maxIdx] < curr ? idx : maxIdx), 0);
    return {
      peak: visibleSpectrumData[localPeakIndex],
      peakIndex: localPeakIndex,
      peakFrequency: peakInfo.peakFrequency,
    };
  }, [visibleSpectrumData, peakInfo.peakFrequency]);

  const spectrumAxisLabels = useMemo(() => {
    if (!Array.isArray(smoothedSpectrum) || smoothedSpectrum.length === 0) {
      return [0, -6, -12, -18, -24, -30];
    }

    const rawMax = Math.max(...smoothedSpectrum);
    const rawMin = Math.min(...smoothedSpectrum);
    const padding = Math.max(2, (rawMax - rawMin) * 0.15);
    const top = Math.ceil(rawMax + padding);
    const bottom = Math.floor(rawMin - padding);

    return Array.from({ length: 6 }, (_, index) => {
      const progress = index / 5;
      return Math.round(top + (bottom - top) * progress);
    });
  }, [smoothedSpectrum]);

  const handleZoomIn = () => {
    setZoomLevel((prev) => Math.min(MAX_ZOOM, Number((prev + 0.5).toFixed(1))));
  };

  const handleZoomOut = () => {
    setZoomLevel((prev) => Math.max(MIN_ZOOM, Number((prev - 0.5).toFixed(1))));
  };

  const getTouchDistance = (touches) => {
    if (!touches || touches.length < 2) {
      return null;
    }

    const [t1, t2] = touches;
    const dx = t1.pageX - t2.pageX;
    const dy = t1.pageY - t2.pageY;
    return Math.sqrt(dx * dx + dy * dy);
  };

  const handleSpectrumTouchStart = (event) => {
    const distance = getTouchDistance(event?.nativeEvent?.touches);
    if (distance && distance > 0) {
      pinchStartDistanceRef.current = distance;
      pinchStartZoomRef.current = zoomLevel;
    }
  };

  const handleSpectrumTouchMove = (event) => {
    const distance = getTouchDistance(event?.nativeEvent?.touches);
    const startDistance = pinchStartDistanceRef.current;

    if (!distance || !startDistance || startDistance <= 0) {
      return;
    }

    const scale = distance / startDistance;
    const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number((pinchStartZoomRef.current * scale).toFixed(2))));
    setZoomLevel(nextZoom);
  };

  const handleSpectrumTouchEnd = () => {
    pinchStartDistanceRef.current = null;
  };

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
      log("bestDirection:updated", { angle: best.angle, power: best.power, measurementCount: measurements.length });
    }
  }, [measurements]);

  const getStablePower = (currentPower) => {
    const lastSamples = measurements.slice(-4).map((measurement) => measurement.power);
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
            console.log("Heading:", heading?.magHeading, heading?.trueHeading);

            const nextHeading = Number.isFinite(heading?.magHeading) ? heading.magHeading : heading?.trueHeading;

            if (!Number.isFinite(nextHeading)) {
              return;
            }

            const normalizedHeading = ((nextHeading % 360) + 360) % 360;
            setCurrentAngle((prev) => smoothAngle(prev, normalizedHeading));
          },
          (errorMessage) => {
            log("heading:error", { message: errorMessage });
          },
        );

        if (!cancelled) {
          headingSubscriptionRef.current = subscription;
          log("heading:watch_started", { granted: true });
        }
      } catch (error) {
        log("heading:watch_failed", { message: error?.message });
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
    if (!Number.isFinite(currentAngle) || !Number.isFinite(peakInfo.peak)) return;

    if (lastAngleRef.current === null) {
      lastAngleRef.current = currentAngle;
      return;
    }

    const rawDiff = Math.abs(currentAngle - lastAngleRef.current);
    const diff = Math.min(rawDiff, 360 - rawDiff);

    if (diff < 2) return;

    const stablePower = getStablePower(peakInfo.peak);
    const roundedAngle = ((Math.round(currentAngle) % 360) + 360) % 360;

    setMeasurements((prev) => {
      const next = [...prev, { angle: roundedAngle, power: stablePower }];
      return next.length > 720 ? next.slice(next.length - 720) : next;
    });

    setSignalByAngle((prev) => {
      const next = [...prev];
      const existing = next[roundedAngle];
      next[roundedAngle] = Number.isFinite(existing) ? Math.max(existing, stablePower) : stablePower;
      return next;
    });

    lastAngleRef.current = currentAngle;
  }, [currentAngle, peakInfo.peak]);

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

    setLastStrongDirection(strongestAngle);
    setLastStrongPower(strongestAngle === null ? null : strongestPower);
  }, [signalByAngle]);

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
    setMeasurements([]);
    setSignalByAngle(Array(360).fill(null));
    setLastStrongDirection(null);
    setLastStrongPower(null);
    lastAngleRef.current = null;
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

            {/* Real-time spectrum analyzer (Skia Canvas) */}
            {spectrum.length > 0 && (
              <View style={styles.spectrumContainer}>
                <View style={styles.spectrumHeaderRow}>
                  <Text style={styles.spectrumTitle}>RF Spectrum Analyzer</Text>
                  <View style={styles.zoomControls}>
                    <TouchableOpacity style={styles.zoomButton} onPress={handleZoomOut}>
                      <Text style={styles.zoomButtonText}>-</Text>
                    </TouchableOpacity>
                    <Text style={styles.zoomLevelText}>{zoomLevel.toFixed(1)}x</Text>
                    <TouchableOpacity style={styles.zoomButton} onPress={handleZoomIn}>
                      <Text style={styles.zoomButtonText}>+</Text>
                    </TouchableOpacity>
                  </View>
                </View>
                <View style={styles.spectrumChart}>
                  <View style={styles.spectrumGridLeft}>
                    {spectrumAxisLabels.map((label, index) => (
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
                        setSpectrumChartWidth(measuredWidth);
                      }
                    }}
                    onTouchStart={handleSpectrumTouchStart}
                    onTouchMove={handleSpectrumTouchMove}
                    onTouchEnd={handleSpectrumTouchEnd}
                    onTouchCancel={handleSpectrumTouchEnd}
                  >
                    {spectrumChartWidth > 0 && <SpectrumCanvas data={visibleSpectrumData} width={spectrumChartWidth} height={SPECTRUM_HEIGHT} peakInfo={visiblePeakInfo} />}
                  </View>
                </View>

                {/* Stats row
                <View style={styles.spectrumStatsRow}>
                  <View style={styles.spectrumStatBox}>
                    <Text style={styles.spectrumStatLabel}>Min</Text>
                    <Text style={styles.spectrumStatValue}>{smoothedSpectrum.length > 0 ? Math.min(...smoothedSpectrum).toFixed(1) : "N/A"}</Text>
                    <Text style={styles.spectrumStatUnit}>dB</Text>
                  </View>

                  <View style={styles.spectrumStatBox}>
                    <Text style={styles.spectrumStatLabel}>Max</Text>
                    <Text style={styles.spectrumStatValue}>{smoothedSpectrum.length > 0 ? Math.max(...smoothedSpectrum).toFixed(1) : "N/A"}</Text>
                    <Text style={styles.spectrumStatUnit}>dB</Text>
                  </View>

                  <View style={styles.spectrumStatBox}>
                    <Text style={styles.spectrumStatLabel}>Peak</Text>
                    <Text style={[styles.spectrumStatValue, { color: "#ff1744" }]}>{peakInfo.peak.toFixed(1)}</Text>
                    <Text style={styles.spectrumStatUnit}>dB</Text>
                  </View>

                  <View style={styles.spectrumStatBox}>
                    <Text style={styles.spectrumStatLabel}>Bins</Text>
                    <Text style={styles.spectrumStatValue}>{chartData.length}</Text>
                    <Text style={styles.spectrumStatUnit}>FFT</Text>
                  </View>
                </View> */}
              </View>
            )}

            <View style={styles.signalCard}>
              <Text style={styles.signalTitle}>SIGNAL DETAILS</Text>

              {/* Peak Frequency (detected) */}
              <View style={styles.freqRow}>
                <Text style={styles.freqValue}>{Number.isFinite(peakInfo.peakFrequency) ? formatHz(peakInfo.peakFrequency) : currentFrequency}</Text>
                <View style={styles.activeBadge}>
                  <Text style={styles.activeText}>ACTIVE</Text>
                </View>
              </View>

              {/* Center Frequency (for reference) */}
              <Text style={styles.freqRefLabel}>Center: {currentFrequency}</Text>

              {/* Signal Strength */}
              <Text style={styles.signalLabel}>Signal Strength</Text>
              <Text style={styles.signalValue}>{peakInfo.peak.toFixed(1)} dBm</Text>

              {/* Progress bar */}
              <View style={styles.barContainer}>
                <View
                  style={[
                    styles.barFill,
                    {
                      width: `${Math.min(100, Math.max(0, ((peakInfo.peak + 20) / 180) * 100))}%`,
                    },
                  ]}
                />
              </View>

              {/* Scale */}
              <View style={styles.barLabels}>
                <Text style={styles.barText}>-90 dBm</Text>
                <Text style={styles.barText}>20 dBm</Text>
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
                  <Text style={styles.compassNorthLabel}>N</Text>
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
                  <Text style={[styles.compassLabel, styles.compassLabelS]}>S</Text>
                  <Text style={[styles.compassLabel, styles.compassLabelW]}>W</Text>

                  <View style={[styles.compassTick, styles.compassTickTop]} />
                  <View style={[styles.compassTick, styles.compassTickRight]} />
                  <View style={[styles.compassTick, styles.compassTickBottom]} />
                  <View style={[styles.compassTick, styles.compassTickLeft]} />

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
                </View>

                <View style={styles.compassCenterDot} />
              </View>

              {bestDirection !== null && (
                <View style={styles.resultBox}>
                  <Text style={styles.resultLabel}> Best Direction Found</Text>
                  <Text style={styles.resultAngle}>
                    {bestDirection.toFixed(1)}° {getCompassDirection(bestDirection)}
                  </Text>
                  <Text style={styles.resultPower}>Signal: {Number.isFinite(bestDirectionPower) ? `${bestDirectionPower.toFixed(1)} dBm` : "N/A"}</Text>
                  {lastStrongDirection !== null && (
                    <Text style={styles.lastStrongText}>
                      Last Strong: {lastStrongDirection.toFixed(0)}° {getCompassDirection(lastStrongDirection)} ({Number.isFinite(lastStrongPower) ? `${lastStrongPower.toFixed(1)} dBm` : "N/A"})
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
  spectrumStatsRow: {
    flexDirection: "row",
    justifyContent: "space-around",
    marginTop: 10,
    paddingHorizontal: 5,
  },
  spectrumStatBox: {
    alignItems: "center",
    paddingVertical: 8,
    paddingHorizontal: 10,
    backgroundColor: "#0f1419",
    borderRadius: 6,
    borderLeftWidth: 3,
    borderLeftColor: "#00ff88",
    minWidth: 70,
  },
  spectrumStatLabel: {
    fontSize: 10,
    color: "#888",
    fontFamily: "monospace",
    textTransform: "uppercase",
    fontWeight: "600",
  },
  spectrumStatValue: {
    fontSize: 14,
    fontWeight: "bold",
    color: "#00ff88",
    marginTop: 3,
  },
  spectrumStatUnit: {
    fontSize: 9,
    color: "#666",
    fontFamily: "monospace",
    marginTop: 2,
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

  compassLabelN: {
    top: 12,
    color: "#ff6b6b",
  },

  compassLabelE: {
    right: 15,
  },

  compassLabelS: {
    bottom: 12,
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
