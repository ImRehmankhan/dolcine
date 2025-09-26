const mqtt = require("mqtt");

const broker = "ws://208.109.191.222:9001"; // Note: use mqtt:// for node.js clients

const client = mqtt.connect(broker);

client.on("connect", () => {
  console.log("✅ Connected to MQTT broker", broker);
  client.subscribe("dolcine/poi/location", (err) => {
    if (!err) {
      console.log("✅ Subscribed to dolcine/poi/location");
      // Publish a test message
      client.publish("dolcine/poi/location", JSON.stringify({ test: true, time: new Date().toISOString() }));
    } else {
      console.error("❌ Subscribe error:", err);
    }
  });
});

client.on("message", (topic, message) => {
  console.log(`📨 Message received on ${topic}:`);
  try {
    const data = JSON.parse(message.toString());
    console.log("🔍 Parsed data:", {
      poiId: data.poiId,
      carrier: data.carrier,
      status: data.status,
      battery: data.battery + "%",
      timestamp: data.timestamp,
      location: `${data.latitude}, ${data.longitude}`,
    });
  } catch (error) {
    console.log("Raw message:", message.toString());
  }
  client.end();
});

client.on("error", (err) => {
  console.error("❌ MQTT error:", err);
});
