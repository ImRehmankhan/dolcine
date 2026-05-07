import { useEffect, useState } from "react";
import { NativeModules, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

const { NativeBridge } = NativeModules;

const App = () => {
  const [result, setResult] = useState("Loading...");
  const [frequencyHz, setFrequencyHz] = useState("100100000");
  const [iqSamples, setIqSamples] = useState("2400000");
  const [gainDb, setGainDb] = useState("40");
  const [status, setStatus] = useState("Idle");

  useEffect(() => {
    let isMounted = true;

    const loadResult = async () => {
      try {
        if (!NativeBridge?.getString) {
          throw new Error("NativeBridge is not available");
        }

        const value = await NativeBridge.getString();
        console.log(value);

        if (isMounted) {
          setResult(value);
        }
      } catch (error) {
        console.warn(error);

        if (isMounted) {
          setResult("Failed to load native result");
        }
      }
    };

    loadResult();

    return () => {
      isMounted = false;
    };
  }, []);

  const onStartReceiving = async () => {
    try {
      if (!NativeBridge?.startReceiving) {
        throw new Error("NativeBridge.startReceiving is not available");
      }

      const freq = Number(frequencyHz);
      const samples = Number(iqSamples);
      const gain = Number(gainDb);

      if (!Number.isFinite(freq) || freq <= 0) {
        throw new Error("Frequency must be a positive number in Hz");
      }

      if (!Number.isFinite(samples) || samples <= 0) {
        throw new Error("IQ samples must be a positive number");
      }

      if (!Number.isFinite(gain) || gain < 0) {
        throw new Error("Gain must be zero or a positive number (dB)");
      }

      setStatus("Starting native stream...");
      const response = await NativeBridge.startReceiving(freq, samples, gain);
      console.log("startReceiving response:", response);
      setStatus(response || `Requested: freq=${freq}Hz iq=${samples} gain=${gain}dB`);
    } catch (error) {
      console.warn(error);
      setStatus("Failed to start receiving");
    }
  };

  return (
    <View style={styles.container}>
      <Text style={styles.title}>RTL-SDR Receiver</Text>
      <Text style={styles.subtitle}>JNI Status: {result}</Text>

      <Text style={styles.label}>Frequency (Hz)</Text>
      <TextInput value={frequencyHz} onChangeText={setFrequencyHz} keyboardType="numeric" style={styles.input} placeholder="e.g. 100100000" placeholderTextColor="#8a8a8a" />

      <Text style={styles.label}>IQ Samples (sample rate)</Text>
      <TextInput value={iqSamples} onChangeText={setIqSamples} keyboardType="numeric" style={styles.input} placeholder="e.g. 2400000" placeholderTextColor="#8a8a8a" />

      <Text style={styles.label}>Gain (dB)</Text>
      <TextInput value={gainDb} onChangeText={setGainDb} keyboardType="numeric" style={styles.input} placeholder="e.g. 40" placeholderTextColor="#8a8a8a" />

      <Pressable style={styles.button} onPress={onStartReceiving}>
        <Text style={styles.buttonText}>Start Receiving</Text>
      </Pressable>

      <Text style={styles.status}>{status}</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: "center",
    padding: 20,
    backgroundColor: "#0f1115",
  },
  title: {
    color: "#f3f4f6",
    fontSize: 24,
    fontWeight: "700",
    marginBottom: 8,
  },
  subtitle: {
    color: "#c6d0dd",
    marginBottom: 20,
  },
  label: {
    color: "#e5e7eb",
    fontSize: 14,
    marginBottom: 6,
  },
  input: {
    borderWidth: 1,
    borderColor: "#263041",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: "#f8fafc",
    marginBottom: 14,
    backgroundColor: "#171b24",
  },
  button: {
    marginTop: 8,
    backgroundColor: "#2f6bff",
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: "center",
  },
  buttonText: {
    color: "#ffffff",
    fontSize: 16,
    fontWeight: "700",
  },
  status: {
    marginTop: 16,
    color: "#c6d0dd",
  },
});

export default App;
