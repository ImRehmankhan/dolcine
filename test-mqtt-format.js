// Test script to show the new MQTT message format
const testLocationData = {
  poiId: "6892450ac9b90f459b088729", // Your dummy POI ID
  carrier: "T-Mobile", // Example carrier
  status: "Online", // Always "Online"
  battery: 85, // Actual battery percentage (0-100)
  timestamp: new Date().toISOString(),
  longitude: 55.7738389, // Example longitude from your logs
  latitude: 24.2777754, // Example latitude from your logs
};

console.log("🔍 New MQTT Message Format:");
console.log(JSON.stringify(testLocationData, null, 2));

console.log("\n📏 Message size:", JSON.stringify(testLocationData).length, "bytes");
console.log("📋 Fields included:", Object.keys(testLocationData).join(", "));
