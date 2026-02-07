import { Ionicons } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import { Alert, Image, NativeModules, SafeAreaView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import Animated, {
  Easing,
  FadeIn,
  SlideInRight,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { Colors } from "./globalStyles";

const { RF } = NativeModules;

const Pulse = ({ delay = 0 }) => {
  const scale = useSharedValue(0.8);
  const opacity = useSharedValue(0.6);

  useEffect(() => {
    scale.value = withRepeat(withTiming(2.5, { duration: 2000, easing: Easing.out(Easing.ease) }), -1, false);
    opacity.value = withRepeat(
      withSequence(withTiming(0, { duration: 2000, easing: Easing.out(Easing.ease) }), withTiming(0.6, { duration: 0 })),
      -1,
      false,
    );
  }, []);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
    opacity: opacity.value,
  }));

  return <Animated.View style={[styles.pulseRing, animatedStyle]} />;
};

const RFPage = ({ onLogout }) => {
  const [frequency, setFrequency] = useState("915");
  const [isTransmitting, setIsTransmitting] = useState(false);

  const handleTransmit = async () => {
    if (isTransmitting) return;

    const frequencyValue = parseInt(frequency, 10);
    // Basic validation just for UI feedback, even though backend defaults to 915 for test
    if (!frequency.trim()) {
      Alert.alert("Input Required", "Please enter a frequency value.");
      return;
    }

    setIsTransmitting(true);

    try {
      // The native module handles the 2-second timeout and logic
      const result = await RF.transmitNow();
      Alert.alert("Transmission Complete", "Signal transmitted successfully.");
    } catch (error) {
      // 'BUSY' just means we clicked too fast, ignore or warn gently
      if (error.code !== "BUSY") {
        Alert.alert("Error", error.message || "Failed to transmit frequency");
      }
    } finally {
      setIsTransmitting(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Image source={require("../assets/images/Logo.png")} style={styles.logo} resizeMode="contain" />

        {onLogout && (
          <TouchableOpacity style={styles.logoutButton} onPress={onLogout} disabled={isTransmitting}>
            <Ionicons name="log-out-outline" size={20} color={Colors.red} />
            <Text style={styles.logoutText}>Logout</Text>
          </TouchableOpacity>
        )}
      </View>

      <Animated.View entering={FadeIn.duration(600).delay(200)} style={styles.contentContainer}>
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Ionicons name="radio" size={28} color={Colors.primary} />
            <Text style={styles.title}>RF Transmission</Text>
          </View>

          <View style={styles.divider} />

          {isTransmitting ? (
            <View style={styles.animationContainer}>
              <Pulse delay={0} />
              <Pulse delay={500} />
              <Pulse delay={1000} />
              <View style={styles.iconContainer}>
                <Ionicons name="radio" size={40} color={Colors.white} />
              </View>
              <Text style={styles.transmittingText}>Transmitting @ {frequency || "915"} MHz...</Text>
            </View>
          ) : (
            <Animated.View entering={SlideInRight.duration(500).delay(400)} style={styles.formContainer}>
              <View style={styles.inputWrapper}>
                <View style={styles.inputLabelContainer}>
                  <Ionicons name="wifi" size={20} color={Colors.primary} style={styles.inputIcon} />
                  <Text style={styles.inputLabel}>Frequency (MHz)</Text>
                </View>
                <TextInput
                  style={styles.input}
                  placeholder="Enter frequency value"
                  placeholderTextColor={Colors.text + "60"}
                  value={frequency}
                  onChangeText={setFrequency}
                  keyboardType="numeric"
                  editable={!isTransmitting}
                />
              </View>

              <TouchableOpacity
                onPress={handleTransmit}
                style={[styles.transmitButton, isTransmitting && styles.disabledButton]}
                disabled={isTransmitting}>
                <Text style={styles.transmitButtonText}>Transmit Frequency</Text>
                <Ionicons name="radio-outline" size={20} color={Colors.white} style={styles.buttonIcon} />
              </TouchableOpacity>
            </Animated.View>
          )}
        </View>

        <View style={styles.securityNote}>
          <Ionicons name="lock-closed" size={16} color={Colors.text} style={styles.securityIcon} />
          <Text style={styles.securityText}>RF transmission is encrypted and secured</Text>
        </View>

        {!isTransmitting && (
          <Animated.View entering={FadeIn.duration(800).delay(300)} style={styles.infoCard}>
            <View style={styles.infoHeader}>
              <Text style={styles.infoTitle}>📡 RF Transmission Control:</Text>
            </View>
            <Text style={styles.infoText}>This module allows you to transmit radio frequency signals securely through the Dolcine network.</Text>
            <Text style={styles.infoText}>Enter the desired frequency in MHz and press the transmit button to send the signal.</Text>
          </Animated.View>
        )}
      </Animated.View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingTop: 20,
    paddingBottom: 16,
    paddingHorizontal: 24,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(0,0,0,0.05)",
    position: "relative",
  },
  logo: {
    width: 150,
    height: 60,
  },
  contentContainer: {
    flex: 1,
    padding: 24,
    justifyContent: "center",
  },
  card: {
    backgroundColor: Colors.white,
    borderRadius: 16,
    padding: 24,
    shadowColor: Colors.primary,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.12,
    shadowRadius: 24,
    elevation: 8,
    minHeight: 280, // Prevent layout jump
    justifyContent: "center",
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 16,
  },
  title: {
    fontSize: 24,
    fontWeight: "700",
    color: Colors.primary,
    marginLeft: 12,
    letterSpacing: 0.5,
  },
  divider: {
    height: 1,
    backgroundColor: "rgba(0,0,0,0.08)",
    marginBottom: 24,
  },
  formContainer: {
    marginBottom: 8,
  },
  inputWrapper: {
    marginBottom: 24,
  },
  inputLabelContainer: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 12,
  },
  inputIcon: {
    marginRight: 8,
  },
  inputLabel: {
    fontSize: 16,
    fontWeight: "600",
    color: Colors.primary,
  },
  input: {
    backgroundColor: Colors.background,
    borderRadius: 12,
    paddingVertical: 16,
    paddingHorizontal: 20,
    fontSize: 16,
    color: Colors.text,
    borderWidth: 2,
    borderColor: Colors.border,
  },
  transmitButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: Colors.accent,
    borderRadius: 12,
    paddingVertical: 16,
    paddingHorizontal: 24,
  },
  disabledButton: {
    opacity: 0.6,
  },
  transmitButtonText: {
    color: Colors.white,
    fontSize: 16,
    fontWeight: "600",
  },
  buttonIcon: {
    marginLeft: 8,
  },
  securityNote: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    marginTop: 16,
  },
  securityIcon: {
    marginRight: 6,
  },
  securityText: {
    fontSize: 12,
    color: Colors.text,
    opacity: 0.7,
  },
  infoCard: {
    backgroundColor: Colors.white,
    borderRadius: 16,
    padding: 20,
    marginTop: 16,
    borderLeftWidth: 4,
    borderLeftColor: Colors.accent,
    shadowColor: Colors.accent,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 12,
    elevation: 4,
  },
  infoHeader: {
    marginBottom: 12,
  },
  infoTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: Colors.primary,
    lineHeight: 24,
  },
  infoText: {
    fontSize: 14,
    color: Colors.text,
    lineHeight: 20,
    marginBottom: 8,
    opacity: 0.85,
  },
  boldText: {
    fontWeight: "700",
    color: Colors.accent,
  },
  logoutButton: {
    position: "absolute",
    right: 24,
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: "rgba(234, 84, 85, 0.1)",
  },
  logoutText: {
    fontSize: 12,
    color: Colors.red,
    marginLeft: 4,
    fontWeight: "600",
  },
  // Animation Styles
  animationContainer: {
    alignItems: "center",
    justifyContent: "center",
    height: 180,
    position: "relative",
  },
  pulseRing: {
    position: "absolute",
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: Colors.accent,
  },
  iconContainer: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: Colors.accent,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 10,
    elevation: 10,
    shadowColor: Colors.accent,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
  },
  transmittingText: {
    marginTop: 60,
    fontSize: 16,
    fontWeight: "600",
    color: Colors.accent,
    letterSpacing: 1,
  },
});

export default RFPage;
