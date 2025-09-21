import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { Image, SafeAreaView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import Animated, { FadeIn, SlideInRight } from "react-native-reanimated";
import { Colors } from "./globalStyles";
import { startTrack, stopTrack } from "./LocationTracking";

const TrackStatus = ({ isTrack = false }) => {
  const [track, setTrack] = useState(isTrack);

  // POI ID and Device ID - replace with actual values from your app
  const poiId = "6892450ac9b90f459b088729";
  const deviceId = `user_device_${Math.random().toString(16).substr(2, 8)}`;

  const handleStartTrack = async () => {
    await startTrack(poiId, deviceId);
    setTrack(true);
  };

  const handleStopTrack = async () => {
    await stopTrack();
    setTrack(false);
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Image source={require("../assets/images/Logo.png")} style={styles.logo} resizeMode="contain" />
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
    alignItems: "center",
    paddingTop: 20,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(0,0,0,0.05)",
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
});

export default TrackStatus;
