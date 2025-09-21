# MQTT WebSocket Troubleshooting Guide

## Current Issues Analysis

Based on your logs, you're experiencing:

1. ✅ **Connection Success**: The broker accepts the connection initially
2. ❌ **Socket Errors**: `AMQJS0007E Socket error:undefined` - WebSocket connection drops
3. ❌ **Prototype Error**: Fixed in the updated code (Message constructor issue)

## Common Causes & Solutions

### 1. MQTT Broker WebSocket Configuration

**Problem**: Your broker at `192.168.1.96:9001` might not be properly configured for persistent WebSocket connections.

**Solutions**:

#### For Mosquitto Broker:

```bash
# mosquitto.conf
listener 1883
protocol mqtt

listener 9001
protocol websockets
websocket_headers_size 4096

allow_anonymous true
connection_messages true
log_type all
```

#### For HiveMQ or Other Brokers:

- Ensure WebSocket listener is enabled on port 9001
- Check if authentication is required
- Verify firewall rules allow port 9001

### 2. Network & Firewall Issues

**Check**:

```bash
# Test WebSocket connection manually
telnet 192.168.1.96 9001
```

**Common Issues**:

- Port 9001 blocked by firewall
- Router/network configuration blocking WebSocket upgrades
- Proxy servers interfering with WebSocket connections

### 3. React Native WebSocket Limitations

**Try Alternative Brokers**:

```javascript
// Test with public brokers first
host = "broker.hivemq.com"; // Port 8000
host = "test.mosquitto.org"; // Port 8080
```

### 4. MQTT Broker Recommendations

#### Option 1: Local Mosquitto with WebSocket

```bash
# Install Mosquitto
# Windows: Download from mosquitto.org
# Linux: sudo apt-get install mosquitto mosquitto-clients
# macOS: brew install mosquitto

# Create config file (mosquitto.conf):
listener 1883
protocol mqtt

listener 9001
protocol websockets

allow_anonymous true
log_type error
log_type warning
log_type notice
log_type information
log_type debug

# Start with config:
mosquitto -c mosquitto.conf -v
```

#### Option 2: Docker Mosquitto

```bash
# Create docker-compose.yml
version: '3'
services:
  mosquitto:
    image: eclipse-mosquitto:latest
    ports:
      - "1883:1883"
      - "9001:9001"
    volumes:
      - ./mosquitto.conf:/mosquitto/config/mosquitto.conf

# Run
docker-compose up
```

#### Option 3: Cloud MQTT Broker

```javascript
// HiveMQ Cloud (free tier)
host = "broker.hivemq.com";
port = 8000;

// Eclipse IoT
host = "mqtt.eclipseprojects.io";
port = 80;
```

### 5. Test Your Setup

#### Test 1: Verify Broker WebSocket Support

```bash
# Use online WebSocket tester
# Navigate to: https://www.piesocket.com/websocket-tester
# Connect to: ws://192.168.1.96:9001/mqtt
```

#### Test 2: Node.js Test Script

Create `test-websocket.js`:

```javascript
const mqtt = require("mqtt");

// Test WebSocket connection
const client = mqtt.connect("ws://192.168.1.96:9001", {
  clientId: "test_websocket_client",
  keepalive: 30,
  reconnectPeriod: 0, // Disable auto-reconnect for testing
});

client.on("connect", () => {
  console.log("✅ WebSocket MQTT Connected");
  client.subscribe("test/topic");
  client.publish("test/topic", "Hello WebSocket MQTT!");
});

client.on("message", (topic, message) => {
  console.log("📨 Received:", message.toString());
  client.end();
});

client.on("error", (err) => {
  console.error("❌ WebSocket Error:", err);
});

client.on("close", () => {
  console.log("🔌 WebSocket Connection Closed");
});
```

Run: `node test-websocket.js`

### 6. Quick Fixes to Try

1. **Change WebSocket Port**:

   ```javascript
   port = 8080; // or 8000, 80
   ```

2. **Use Public Broker for Testing**:

   ```javascript
   host = "broker.hivemq.com";
   port = 8000;
   ```

3. **Check Your dd.js Still Works**:
   ```bash
   node dd.js  # Should work on port 1883
   ```

### 7. Expected Behavior

**Working Setup Should Show**:

```
✅ MQTT connected successfully
📡 Location data sent: {data...}
💓 Heartbeat sent
```

**No More**:

- `Socket error:undefined`
- `Cannot read property 'prototype' of undefined`
- Constant reconnection loops

Let me know which broker you're using and I can provide more specific configuration help!
