import * as SplashScreen from "expo-splash-screen";
import React, { useEffect, useState } from "react";
import { Dimensions, Image, ImageBackground, StatusBar, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn, ZoomIn, ZoomOut } from "react-native-reanimated";
import TrackStatus from "./TrackStatus";
import { Colors } from "./globalStyles";

const { width, height } = Dimensions.get("window");

export default function App() {
  const [appReady, setAppReady] = useState(false);

  useEffect(() => {
    const prepareApp = async () => {
      // Simulate loading or asset preparation
      await new Promise((resolve) => setTimeout(resolve, 2100));
      setAppReady(true);
      await SplashScreen.hideAsync();
    };

    prepareApp();
  }, []);

  if (!appReady) {
    return (
      <>
        <StatusBar translucent backgroundColor="transparent" barStyle="light-content" />
        <ImageBackground source={require("../assets/images/Splash.png")} style={styles.background} resizeMode="cover">
          <View style={styles.overlay}>
            <View style={styles.centerContent}>
              <Animated.View entering={ZoomIn.duration(800).springify()} exiting={ZoomOut.duration(400)}>
                <Image source={require("../assets/images/Logo.png")} style={styles.logo} resizeMode="contain" />
              </Animated.View>

              <Animated.View entering={FadeIn.delay(600).duration(500)} style={styles.taglineContainer}>
                <Text style={styles.tagline}>Secure Tracking Service</Text>
              </Animated.View>
            </View>

            <Animated.View entering={FadeIn.delay(900).duration(500)} style={styles.versionContainer}>
              <Text style={styles.versionText}>v1.0.0</Text>
            </Animated.View>
          </View>
        </ImageBackground>
      </>
    );
  }

  return (
    <Animated.View entering={FadeIn.duration(300)} style={{ flex: 1 }}>
      <StatusBar backgroundColor={Colors.background} barStyle="dark-content" />
      <TrackStatus isTrack={false} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  background: {
    flex: 1,
    width,
    height,
  },
  overlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.25)",
  },
  centerContent: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  logo: {
    width: width * 0.5,
    height: width * 0.3,
    marginBottom: 24,
  },
  taglineContainer: {
    backgroundColor: "rgba(255,255,255,0.15)",
    paddingVertical: 8,
    paddingHorizontal: 24,
    borderRadius: 24,
  },
  tagline: {
    color: "#FFFFFF",
    fontSize: 16,
    fontWeight: "600",
    letterSpacing: 0.6,
  },
  versionContainer: {
    position: "absolute",
    bottom: 40,
    alignSelf: "center",
  },
  versionText: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 12,
    fontWeight: "500",
  },
});
