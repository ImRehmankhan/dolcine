import { useEffect, useState } from "react";
import { NativeModules, Pressable, StyleSheet, Text, View } from "react-native";

const { NativeBridge } = NativeModules;

const App = () => {
  const [result, setResult] = useState("Loading...");
  const [status, setStatus] = useState("Idle");
  const [freq, setFreq] = useState(1000000);
  const [samples, setSamples] = useState(8192);
  const [gain, setGain] = useState(0);

  useEffect(() => {
    let isMounted = true;

    const loadResult = async () => {
      try {
        if (!NativeBridge) {
          throw new Error("NativeBridge is not available");
        }

        if (isMounted) {
          setResult("NativeBridge ready");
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
      if (!NativeBridge?.startSdr) {
        throw new Error("NativeBridge.startSdr is not available");
      }

      setStatus("Starting native stream...");
      const response = await NativeBridge.startSdr();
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
