import { useState } from "react";
import { StatusBar, StyleSheet, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import BottomBar from "./BottomBar";
import { Colors } from "./globalStyles";
import RFPage from "./RFPage";
import TrackStatus from "./TrackStatus";
import RTLSDRPage from "./RTLSDRPage";

const MainApp = ({ poiId, onLogout }) => {
  const [activeTab, setActiveTab] = useState("tracking");

  const handleTabChange = (tab) => {
    setActiveTab(tab);
  };

  return (
    <View style={styles.container}>
      <StatusBar backgroundColor={Colors.background} barStyle="dark-content" />
      <Animated.View entering={FadeIn.duration(300)} style={styles.content}>
        {activeTab === "tracking" ? (
          <TrackStatus isTrack={false} poiId={poiId} onLogout={onLogout} />
        ) : activeTab === "rf" ? (
          <RFPage onLogout={onLogout} />
        ) : (
          <RTLSDRPage />
        )}
      </Animated.View>
      <BottomBar activeTab={activeTab} onTabChange={handleTabChange} />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  content: {
    flex: 1,
  },
});

export default MainApp;
