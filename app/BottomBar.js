import { Ionicons } from "@expo/vector-icons";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Colors } from "./globalStyles";

const BottomBar = ({ activeTab, onTabChange }) => {
  return (
    <View style={styles.container}>
      <TouchableOpacity style={[styles.tab, activeTab === "tracking" && styles.activeTab]} onPress={() => onTabChange("tracking")}>
        <Ionicons
          name={activeTab === "tracking" ? "location" : "location-outline"}
          size={24}
          color={activeTab === "tracking" ? Colors.primary : Colors.text}
        />
        <Text style={[styles.tabText, activeTab === "tracking" && styles.activeTabText]}>Tracking</Text>
        {activeTab === "tracking" && <View style={styles.activeIndicator} />}
      </TouchableOpacity>

      <TouchableOpacity style={[styles.tab, activeTab === "rf" && styles.activeTab]} onPress={() => onTabChange("rf")}>
        <Ionicons name={activeTab === "rf" ? "radio" : "radio-outline"} size={24} color={activeTab === "rf" ? Colors.accent : Colors.text} />
        <Text style={[styles.tabText, activeTab === "rf" && styles.activeTabText]}>RF</Text>
        {activeTab === "rf" && <View style={[styles.activeIndicator, { backgroundColor: Colors.accent }]} />}
      </TouchableOpacity>

      <TouchableOpacity style={[styles.tab, activeTab === "rtlsdr" && styles.activeTab]} onPress={() => onTabChange("rtlsdr")}>
        <Ionicons name={activeTab === "rtlsdr" ? "radio" : "radio-outline"} size={24} color={activeTab === "rtlsdr" ? "#667eea" : Colors.text} />
        <Text style={[styles.tabText, activeTab === "rtlsdr" && styles.activeTabText]}>SDR</Text>
        {activeTab === "rtlsdr" && <View style={[styles.activeIndicator, { backgroundColor: "#667eea" }]} />}
      </TouchableOpacity>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: "row",
    backgroundColor: Colors.white,
    borderTopWidth: 1,
    borderTopColor: "rgba(0,0,0,0.08)",
    paddingBottom: 8,
    paddingTop: 8,
    elevation: 10,
    shadowColor: Colors.primary,
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.1,
    shadowRadius: 12,
  },
  tab: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
    position: "relative",
  },
  activeTab: {
    backgroundColor: "rgba(0, 47, 108, 0.05)",
  },
  tabText: {
    fontSize: 12,
    color: Colors.text,
    marginTop: 4,
    fontWeight: "500",
  },
  activeTabText: {
    fontWeight: "700",
    color: Colors.primary,
  },
  activeIndicator: {
    position: "absolute",
    top: 0,
    width: "80%",
    height: 3,
    backgroundColor: Colors.primary,
    borderRadius: 2,
  },
});

export default BottomBar;
