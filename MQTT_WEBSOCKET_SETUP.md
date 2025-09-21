# MQTT WebSocket Setup for React Native

## The Problem

The `react-native-mqtt` library is outdated and doesn't work with modern React Native versions. We've switched to `paho-mqtt` which uses WebSockets.

## MQTT Broker Configuration

### If using Mosquitto (recommended):

1. **Install Mosquitto** (if not already installed):

   - Windows: Download from https://mosquitto.org/download/
   - Linux: `sudo apt-get install mosquitto mosquitto-clients`
   - macOS: `brew install mosquitto`

2. **Configure WebSocket support**:
   Create/edit the Mosquitto config file (`mosquitto.conf`):

   ```
   # Standard MQTT port
   listener 1883
   protocol mqtt

   # WebSocket port for React Native
   listener 8080
   protocol websockets

   # Allow anonymous connections (for testing)
   allow_anonymous true
   ```

3. **Start Mosquitto with the config**:
   ```bash
   mosquitto -c mosquitto.conf
   ```

### Alternative: Use a cloud MQTT broker that supports WebSockets:

- **HiveMQ Cloud** (free tier available): `broker.hivemq.com:8000`
- **Eclipse IoT** (free): `mqtt.eclipseprojects.io:80`

## Update MqttService Configuration

In `MqttService.js`, update the connection settings:

```javascript
// For local Mosquitto with WebSocket
host = "localhost";
port = 8080;

// Or for HiveMQ Cloud
host = "broker.hivemq.com";
port = 8000;
```

## Testing

1. **Test with your Node.js script** (`dd.js`) - it should still work on port 1883
2. **Test with React Native app** - it will use port 8080 (WebSocket)

## Important Notes

- **Port 1883**: Standard MQTT (for Node.js, dd.js)
- **Port 8080**: WebSocket MQTT (for React Native app)
- Both can connect to the same broker and communicate with each other
- Make sure your firewall allows both ports if testing over network
