import { StyleSheet } from "react-native";

const Colors = {
  primary: "#002F6C",
  accent: "#7D3AF0",
  softAccent: "#AE8CFA",
  text: "#4A4A4A",
  border: "#BDBDBD",
  background: "#F0F4F9",
  white: "#FFFFFF",
  green: "#28C76F",
  red: "#EA5455",
  alert: "#FF9F43",
};

const globalStyles = StyleSheet.create({
  screen: {
    backgroundColor: Colors.background,
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  text: {
    color: Colors.text,
  },
});

export { Colors, globalStyles };
