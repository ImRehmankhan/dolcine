import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import {
  Alert,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  SafeAreaView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  TouchableWithoutFeedback,
  View,
} from "react-native";
import Animated, { FadeIn, SlideInDown } from "react-native-reanimated";
import AuthService from "./AuthService";
import { Colors } from "./globalStyles";
import StorageService from "./StorageService";

const LoginScreen = ({ onLoginSuccess }) => {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);

  const handleLogin = async () => {
    // Validate inputs
    if (!email.trim()) {
      Alert.alert("Error", "Please enter your email address");
      return;
    }

    if (!code.trim()) {
      Alert.alert("Error", "Please enter your access code");
      return;
    }

    // Validate email format
    if (!AuthService.validateEmail(email)) {
      Alert.alert("Error", "Please enter a valid email address");
      return;
    }

    // Validate code format (6 alphanumeric characters)
    if (!AuthService.validateCode(code)) {
      Alert.alert("Error", "Access code must be exactly 6 characters (letters and numbers)");
      return;
    }

    setLoading(true);

    try {
      // Call your real API to authenticate
      const result = await AuthService.authenticateUser(email, code);

      if (result.success && result.poiId) {
        // Store POI ID in local database
        const stored = await StorageService.storePOIId(result.poiId, email);

        if (stored) {
          // Success - notify parent component
          onLoginSuccess(result.poiId);
        } else {
          Alert.alert("Storage Error", "Failed to save login data. Please try again.");
        }
      } else {
        // Authentication failed
        Alert.alert("Authentication Failed", result.message || "Invalid email or code. Please try again.");
      }
    } catch (error) {
      console.error("Login error:", error);
      Alert.alert("Connection Error", "Unable to connect to server. Please check your internet connection and try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={styles.keyboardContainer}>
        <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
          <View style={styles.inner}>
            {/* Header */}
            <Animated.View entering={FadeIn.duration(800)} style={styles.header}>
              <Image source={require("../assets/images/Logo.png")} style={styles.logo} resizeMode="contain" />
              <Text style={styles.title}>Welcome Back</Text>
              <Text style={styles.subtitle}>Authorized users can log in to start secure location tracking registered by Dolcine Tech.</Text>
            </Animated.View>

            {/* Login Form */}
            <Animated.View entering={SlideInDown.duration(600).delay(400)} style={styles.formContainer}>
              <View style={styles.card}>
                <View style={styles.inputContainer}>
                  <Ionicons name="mail-outline" size={20} color={Colors.primary} style={styles.inputIcon} />
                  <TextInput
                    style={styles.input}
                    placeholder="Email Address"
                    placeholderTextColor={Colors.border}
                    value={email}
                    onChangeText={setEmail}
                    keyboardType="email-address"
                    autoCapitalize="none"
                    autoCorrect={false}
                    editable={!loading}
                  />
                </View>

                <View style={styles.inputContainer}>
                  <Ionicons name="key-outline" size={20} color={Colors.primary} style={styles.inputIcon} />
                  <TextInput
                    style={styles.input}
                    placeholder="6-Character Access Code (e.g., ABC123)"
                    placeholderTextColor={Colors.border}
                    value={code}
                    onChangeText={setCode}
                    maxLength={6}
                    autoCapitalize="characters"
                    autoCorrect={false}
                    editable={!loading}
                  />
                </View>

                <TouchableOpacity style={[styles.loginButton, loading && styles.loginButtonDisabled]} onPress={handleLogin} disabled={loading}>
                  {loading ? (
                    <View style={styles.loadingContainer}>
                      <Text style={styles.loginButtonText}>Authenticating...</Text>
                    </View>
                  ) : (
                    <>
                      <Text style={styles.loginButtonText}>Login</Text>
                      <Ionicons name="arrow-forward" size={20} color={Colors.white} style={styles.buttonIcon} />
                    </>
                  )}
                </TouchableOpacity>
              </View>
            </Animated.View>

            {/* Security Note */}
            <Animated.View entering={FadeIn.delay(800).duration(500)} style={styles.securityNote}>
              <Ionicons name="shield-checkmark-outline" size={16} color={Colors.text} style={styles.securityIcon} />
              <Text style={styles.securityText}>Your credentials are secured with end-to-end encryption.</Text>
            </Animated.View>
          </View>
        </TouchableWithoutFeedback>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  keyboardContainer: {
    flex: 1,
  },
  inner: {
    flex: 1,
    padding: 24,
    justifyContent: "center",
  },
  header: {
    alignItems: "center",
    marginBottom: 40,
  },
  logo: {
    width: 120,
    height: 48,
    marginBottom: 24,
  },
  title: {
    fontSize: 28,
    fontWeight: "700",
    color: Colors.primary,
    marginBottom: 8,
    letterSpacing: 0.5,
  },
  subtitle: {
    fontSize: 16,
    color: Colors.text,
    opacity: 0.8,
    textAlign: "center",
  },
  formContainer: {
    marginBottom: 24,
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
  },
  inputContainer: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 16,
    marginBottom: 16,
    backgroundColor: Colors.background,
  },
  inputIcon: {
    marginRight: 12,
  },
  input: {
    flex: 1,
    fontSize: 16,
    color: Colors.text,
  },
  loginButton: {
    backgroundColor: Colors.primary,
    borderRadius: 12,
    paddingVertical: 16,
    paddingHorizontal: 24,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    marginTop: 8,
  },
  loginButtonDisabled: {
    backgroundColor: Colors.border,
  },
  loginButtonText: {
    color: Colors.white,
    fontSize: 16,
    fontWeight: "600",
  },
  buttonIcon: {
    marginLeft: 8,
  },
  loadingContainer: {
    flexDirection: "row",
    alignItems: "center",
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
    textAlign: "center",
  },
});

export default LoginScreen;
