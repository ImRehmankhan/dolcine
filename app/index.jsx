import { useEffect, useState } from "react";
import { NativeModules, Pressable, StyleSheet, Text, View } from "react-native";

const { NativeBridge } = NativeModules;

const App = () => {
  const [result, setResult] = useState("Idle");
  const [status, setStatus] = useState("Idle");
  const [busy, setBusy] = useState(false);
  const [peakDb, setPeakDb] = useState(null);

  useEffect(() => {
    if (!NativeBridge) {
      return;
    }


  }, []);

  const onStartReceiving = async () => {
    if (!NativeBridge?.startSdr) {
      setStatus("NativeBridge.startSdr not found");
      setResult("Bridge not linked");
      return;
    }

    setBusy(true);
    setStatus("Starting SDR...");

    try {
      const response = await NativeBridge.startSdr();
      setResult(String(response ?? "startSdr called"));
      setStatus("Start request sent");
    } catch (err) {
      const msg = err?.message || JSON.stringify(err);
      setResult("Error");
      setStatus("Start failed: " + msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.container}>
      <Text style={styles.title}>RTL-SDR Receiver</Text>
      <Text style={styles.subtitle}>JNI Status: {result}</Text>
      <Text style={styles.subtitle}>
        Highest dB: {peakDb == null ? "--" : peakDb.toFixed(2)}
      </Text>

      <Pressable style={styles.button} onPress={onStartReceiving} disabled={busy}>
        <Text style={styles.buttonText}>{busy ? "Starting..." : "Start SDR"}</Text>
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
  button: {
    marginTop: 8,
    backgroundColor: "#2f6bff",
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: "center",
  },
  stopButton: {
    backgroundColor: "#ff3b3b",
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
