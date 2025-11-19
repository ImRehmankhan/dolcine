import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as FileSystem from "expo-file-system";
import * as Sharing from "expo-sharing";
import { useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { Colors } from "./globalStyles";

const DebugPanel = ({ deviceId, trackingActive }) => {
  const [isDebugExpanded, setIsDebugExpanded] = useState(false);
  const debugHeight = useSharedValue(0);

  const toggleDebugPanel = () => {
    setIsDebugExpanded(!isDebugExpanded);
    debugHeight.value = withSpring(isDebugExpanded ? 0 : 1, {
      damping: 15,
      stiffness: 100,
    });
  };

  const animatedDebugStyle = useAnimatedStyle(() => {
    return {
      height: debugHeight.value * 60,
      opacity: debugHeight.value,
      marginTop: debugHeight.value * 12,
    };
  });

  const handleSendLogs = async () => {
    try {
      // Get all AsyncStorage keys
      const allKeys = await AsyncStorage.getAllKeys();
      const allData = await AsyncStorage.multiGet(allKeys);

      // Convert to object format
      const storageData = {};
      allData.forEach(([key, value]) => {
        try {
          // Try to parse JSON values
          storageData[key] = JSON.parse(value);
        } catch {
          // If not JSON, store as string
          storageData[key] = value;
        }
      });

      // Add metadata
      const logData = {
        timestamp: new Date().toISOString(),
        deviceId: deviceId,
        trackingActive: trackingActive,
        asyncStorage: storageData,
      };

      // Create JSON file
      const fileName = `dolcine_logs_${Date.now()}.json`;
      const fileUri = FileSystem.documentDirectory + fileName;

      await FileSystem.writeAsStringAsync(fileUri, JSON.stringify(logData, null, 2), { encoding: FileSystem.EncodingType.UTF8 });

      // Check if sharing is available
      const isSharingAvailable = await Sharing.isAvailableAsync();

      if (isSharingAvailable) {
        await Sharing.shareAsync(fileUri, {
          mimeType: "application/json",
          dialogTitle: "Share Dolcine Logs",
          UTI: "public.json",
        });
      } else {
        alert(`Logs saved to: ${fileUri}\n\nSharing is not available on this device.`);
      }
    } catch (error) {
      console.error("Error creating/sharing logs:", error);
      alert("Failed to create logs: " + error.message);
    }
  };

  return (
    <View style={styles.debugContainer}>
      <TouchableOpacity style={styles.debugTrigger} onPress={toggleDebugPanel} activeOpacity={0.7}>
        <View style={styles.debugDots}>
          <View style={styles.dot} />
          <View style={styles.dot} />
          <View style={styles.dot} />
        </View>
      </TouchableOpacity>

      <Animated.View style={[styles.debugPanel, animatedDebugStyle]}>
        <TouchableOpacity style={styles.sendLogsButton} onPress={handleSendLogs} activeOpacity={0.8}>
          <Ionicons name="bug-outline" size={18} color={Colors.white} />
          <Text style={styles.sendLogsText}>Send Logs</Text>
          <Ionicons name="share-outline" size={16} color={Colors.white} />
        </TouchableOpacity>
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  debugContainer: {
    alignItems: "center",
    marginTop: 24,
    marginBottom: 8,
  },
  debugTrigger: {
    padding: 8,
    borderRadius: 20,
  },
  debugDots: {
    flexDirection: "row",
    gap: 4,
  },
  dot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: Colors.text,
    opacity: 0.2,
  },
  debugPanel: {
    overflow: "hidden",
    width: "100%",
  },
  sendLogsButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: Colors.primary,
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 10,
    gap: 8,
    shadowColor: Colors.primary,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
    elevation: 3,
  },
  sendLogsText: {
    color: Colors.white,
    fontSize: 14,
    fontWeight: "600",
  },
});

export default DebugPanel;
