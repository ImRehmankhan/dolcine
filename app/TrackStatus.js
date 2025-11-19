import { Ionicons } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import { Image, SafeAreaView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import Animated, { FadeIn, SlideInRight } from "react-native-reanimated";
import DebugPanel from "./DebugPanel";
import { Colors } from "./globalStyles";
import { isTrackingActive, startTrack, stopTrack } from "./LocationTracking";

const TrackStatus = ({ isTrack = false, poiId, onLogout }) => {
  const [track, setTrack] = useState(isTrack);

  // Device ID - generate unique ID for this session
  const deviceId = `user_device_${Math.random().toString(16).substr(2, 8)}`;

  // Check if background task is already running on component mount
  useEffect(() => {
    const checkTrackingStatus = async () => {
      try {
        const isActive = await isTrackingActive();
        if (isActive) {
          setTrack(true);
          console.log("📍 Background location task is already running");
        }
      } catch (error) {
        console.error("Error checking tracking status:", error);
      }
    };

    checkTrackingStatus();
  }, []);

  const handleStartTrack = async () => {
    try {
      await startTrack(poiId, deviceId);
      setTrack(true);
    } catch (error) {
      console.error("Error starting tracking:", error);

      // Provide user-friendly error messages
      let errorMessage = "Failed to start tracking. ";

      if (error.message?.includes("Location permissions")) {
        errorMessage +=
          "Please enable location permissions for Dolcine from your device settings. Make sure to allow location access 'All the time' for background tracking.";
      } else if (error.message?.includes("POI ID")) {
        errorMessage += "POI ID is missing. Please log out and log in again.";
      } else if (error.message?.includes("network") || error.message?.includes("MQTT")) {
        errorMessage += "Unable to connect to the server. Please check your internet connection and try again.";
      } else {
        errorMessage += error.message || "An unexpected error occurred. Please try again.";
      }

      alert(errorMessage);
    }
  };

  const handleStopTrack = async () => {
    await stopTrack();
    setTrack(false);
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Image source={require("../assets/images/Logo.png")} style={styles.logo} resizeMode="contain" />

        {onLogout && (
          <TouchableOpacity style={styles.logoutButton} onPress={onLogout}>
            <Ionicons name="log-out-outline" size={20} color={Colors.red} />
            <Text style={styles.logoutText}>Logout</Text>
          </TouchableOpacity>
        )}
      </View>

      <Animated.View entering={FadeIn.duration(600).delay(200)} style={styles.contentContainer}>
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Ionicons name="shield-checkmark" size={28} color={Colors.primary} />
            <Text style={styles.title}>Tracking Status</Text>
          </View>

          <View style={styles.divider} />

          <Animated.View entering={SlideInRight.duration(500).delay(400)} style={styles.statusWrapper}>
            <View style={[styles.statusIndicator, track ? styles.activeIndicator : styles.inactiveIndicator]}>
              <Ionicons name={track ? "location" : "location-outline"} size={24} color={Colors.white} />
            </View>

            <View style={styles.statusTextContainer}>
              <Text style={styles.statusTitle}>{track ? "Active" : "Inactive"}</Text>
              <Text style={styles.statusDescription}>
                {track ? `Your location is being tracked securely and privately.` : "Tracking is currently disabled for this device."}
              </Text>
            </View>
          </Animated.View>

          <TouchableOpacity
            onPress={track ? handleStopTrack : handleStartTrack}
            style={[styles.actionButton, { backgroundColor: track ? Colors.red : Colors.green }]}>
            <Text style={styles.actionButtonText}>{track ? "Stop Tracking" : "Start Tracking"}</Text>
            <Ionicons name={track ? "stop-circle" : "play"} size={20} color={Colors.white} style={styles.buttonIcon} />
          </TouchableOpacity>
        </View>
        <View style={styles.securityNote}>
          <Ionicons name="lock-closed" size={16} color={Colors.text} style={styles.securityIcon} />
          <Text style={styles.securityText}>Data is encrypted and secured following industry standards</Text>
        </View>
        <Animated.View entering={FadeIn.duration(800).delay(300)} style={styles.infoCard}>
          <View style={styles.infoHeader}>
            <Text style={styles.infoTitle}>📍 Why Dolcine needs your location:</Text>
          </View>
          <Text style={styles.infoText}>Dolcine helps law enforcement ensure your safety and verify your location when required.</Text>
          <Text style={styles.infoText}>
            Your live location, battery, and carrier info are securely sent to Dolcine servers only when you start tracking.
          </Text>
          <Text style={styles.infoText}>
            Please allow <Text style={styles.boldText}>location access all the time</Text> so background updates work correctly, even if the app is
            closed.
          </Text>
        </Animated.View>
        <DebugPanel deviceId={deviceId} trackingActive={track} />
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
  infoCard: {
    backgroundColor: Colors.white,
    borderRadius: 16,
    padding: 20,
    marginBottom: 2,
    marginTop: 16,
    borderLeftWidth: 4,
    borderLeftColor: Colors.primary,
    shadowColor: Colors.primary,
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
    color: Colors.primary,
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
  statusWrapper: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 24,
  },
  statusIndicator: {
    width: 48,
    height: 48,
    borderRadius: 24,
    justifyContent: "center",
    alignItems: "center",
    marginRight: 16,
  },
  activeIndicator: {
    backgroundColor: Colors.green,
  },
  inactiveIndicator: {
    backgroundColor: Colors.red,
  },
  statusTextContainer: {
    flex: 1,
  },
  statusTitle: {
    fontSize: 18,
    fontWeight: "600",
    color: Colors.text,
    marginBottom: 4,
  },
  statusDescription: {
    fontSize: 14,
    color: Colors.text,
    opacity: 0.8,
    lineHeight: 20,
  },
  actionButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 12,
    paddingVertical: 16,
    paddingHorizontal: 24,
  },
  actionButtonText: {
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
});

export default TrackStatus;
