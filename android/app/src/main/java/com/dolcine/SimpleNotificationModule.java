package com.dolcine;

import android.Manifest;
import android.app.ActivityManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.telephony.TelephonyManager;
import android.util.Log;

import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;

import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;

import org.eclipse.paho.client.mqttv3.IMqttActionListener;
import org.eclipse.paho.client.mqttv3.IMqttDeliveryToken;
import org.eclipse.paho.client.mqttv3.IMqttToken;
import org.eclipse.paho.client.mqttv3.MqttCallback;
import org.eclipse.paho.client.mqttv3.MqttConnectOptions;
import org.eclipse.paho.client.mqttv3.MqttMessage;
import org.json.JSONObject;

import info.mqtt.android.service.MqttAndroidClient;
import info.mqtt.android.service.Ack;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;

public class SimpleNotificationModule extends ReactContextBaseJavaModule {
    // Background Service
    public static class NotificationService extends Service {
        private static final String TAG = "NotificationService";
        private static final String CHANNEL_ID = "dolcine_test_channel";
        private static final int FOREGROUND_ID = 9999;
        private static final long NOTIFICATION_INTERVAL = 15000; // 15 seconds
        
        private static final String MQTT_BROKER = "wss://dolcinetech.com:9443";
        private static final String MQTT_TOPIC = "dolcine/poi/location";
        private static final String MQTT_CLIENT_ID = "android_native_" + System.currentTimeMillis();
        private static final int MAX_RECONNECT_DELAY = 60000; // 60 seconds max
        private static final int INITIAL_RECONNECT_DELAY = 2000; // 2 seconds
        
        public static String poiId = "";
                
        private Handler handler;
        private Runnable notificationRunnable;
        private int notificationCount = 0;
        private PowerManager.WakeLock wakeLock;
        private LocationManager locationManager;
        private Location lastLocation;
        private LocationListener locationListener;
        private MqttAndroidClient mqttClient;
        private boolean mqttConnected = false;
        private boolean hasNetwork = false;
        private int reconnectDelay = INITIAL_RECONNECT_DELAY;
        private LocationDatabaseHelper dbHelper;
        private ConnectivityManager.NetworkCallback networkCallback;
        private boolean isConnecting = false;
        private boolean isProcessingQueue = false;
        private final Object mqttLock = new Object();
        private final Object queueLock = new Object();

        SimpleLogger logger;        @Override
        public void onCreate() {
            super.onCreate();
            logger = new SimpleLogger(this);
            dbHelper = new LocationDatabaseHelper(this);
            
            // Load stored POI ID if not already set (for boot receiver case)
            if (poiId == null || poiId.isEmpty()) {
                String storedPoiId = dbHelper.getActivePoiId();
                if (storedPoiId != null && !storedPoiId.isEmpty()) {
                    poiId = storedPoiId;
                    Log.d(TAG, "Service created - loaded POI ID from database: " + poiId);
                }
            }
            Log.d(TAG, "Service created");
            
            PowerManager powerManager = (PowerManager) getSystemService(POWER_SERVICE);
            wakeLock = powerManager.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Dolcine::NotificationWakeLock");
            wakeLock.acquire();
            
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(FOREGROUND_ID, createForegroundNotification(), android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            } else {
                startForeground(FOREGROUND_ID, createForegroundNotification());
            }
            
            registerNetworkCallback();
            hasNetwork = isNetworkAvailable();
            connectMqtt();
            startLocationTracking();
            startAutoNotifications();
        }

        @Override
        public int onStartCommand(Intent intent, int flags, int startId) {
            return START_STICKY;
        }

        @Override
        public void onDestroy() {
            super.onDestroy();
            if (handler != null && notificationRunnable != null) {
                handler.removeCallbacks(notificationRunnable);
            }
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
            if (locationManager != null && locationListener != null) {
                locationManager.removeUpdates(locationListener);
            }
            unregisterNetworkCallback();
            disconnectMqtt();
            if (dbHelper != null) {
                dbHelper.close();
            }
            Log.d(TAG, "Service destroyed");
        }

        @Override
        public IBinder onBind(Intent intent) {
            return null;
        }

        private Notification createForegroundNotification() {
            return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setContentTitle("Dolcine Background Service")
                .setContentText("Running in background...")
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setOngoing(true)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .build();
        }

        private void startAutoNotifications() {
            handler = new Handler(Looper.getMainLooper());
            notificationRunnable = new Runnable() {
                @Override
                public void run() {
                    sendNotification();
                    handler.postDelayed(this, NOTIFICATION_INTERVAL);
                }
            };
            handler.post(notificationRunnable);
            Log.d(TAG, "Auto notifications started");
        }

        private void startLocationTracking() {
            locationManager = (LocationManager) getSystemService(LOCATION_SERVICE);
            locationListener = new LocationListener() {
                @Override
                public void onLocationChanged(Location location) {
                    lastLocation = location;
                    Log.d(TAG, "Location updated: " + location.getLatitude() + ", " + location.getLongitude());
                }

                @Override
                public void onStatusChanged(String provider, int status, Bundle extras) {}

                @Override
                public void onProviderEnabled(String provider) {}

                @Override
                public void onProviderDisabled(String provider) {}
            };

            try {
                if (ActivityCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
                    locationManager.requestLocationUpdates(LocationManager.GPS_PROVIDER, 0, 0, locationListener);
                    lastLocation = locationManager.getLastKnownLocation(LocationManager.GPS_PROVIDER);
                    Log.d(TAG, "Location tracking started");
                }
            } catch (Exception e) {
                Log.e(TAG, "Error starting location: " + e.getMessage());
            }
        }

        private void sendNotification() {
            notificationCount++;
            
            String locationText = "Getting location...";
            if (lastLocation != null) {
                locationText = String.format("Lat: %.6f, Lon: %.6f", 
                    lastLocation.getLatitude(), 
                    lastLocation.getLongitude());
                
                // Queue location (will send via MQTT if connected, or queue to DB if not)
                queueAndSendLocation(lastLocation);
            }
            
            int queuedCount = dbHelper.getQueuedCount();
            String statusText = (mqttConnected && mqttClient != null && mqttClient.isConnected()) ? "Online" : 
                                (hasNetwork ? "Connecting..." : "Offline");
            
            Log.d(TAG, "Notification #" + notificationCount + " - " + locationText + " [" + statusText + ", Queued: " + queuedCount + "]");
            
            try {                
                logger.log("Notification #" + notificationCount + " - " + locationText + " [" + statusText + ", Queued: " + queuedCount + "]");
                
                NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
                    .setSmallIcon(android.R.drawable.ic_dialog_info)
                    .setContentTitle("Location #" + notificationCount + " [" + statusText + "]")
                    .setContentText(locationText + " | Queued: " + queuedCount)
                    .setOnlyAlertOnce(true)
                    .setOngoing(true)
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    .setAutoCancel(true);

                NotificationManager manager = getSystemService(NotificationManager.class);
                if (manager != null) {
                    manager.notify(147, builder.build());
                }
            } catch (Exception e) {
                Log.e(TAG, "Error: " + e.getMessage());
            }
        }
        
        private void connectMqtt() {
            synchronized (mqttLock) {
                if (!hasNetwork) {
                    logger.log("No network available, skipping MQTT connection");
                    return;
                }
                
                if (isConnecting) {
                    Log.d(TAG, "Already connecting to MQTT, skipping duplicate attempt");
                    return;
                }
                
                if (mqttClient != null && mqttClient.isConnected()) {
                    logger.log("MQTT already connected");
                    return;
                }
                
                isConnecting = true;
            }
            
            try {
                logger.log("Connecting to MQTT broker: " + MQTT_BROKER);
                mqttClient = new MqttAndroidClient(getApplicationContext(), MQTT_BROKER, MQTT_CLIENT_ID, Ack.AUTO_ACK);
                
                MqttConnectOptions options = new MqttConnectOptions();
                options.setCleanSession(true);
                options.setConnectionTimeout(10);
                options.setKeepAliveInterval(30);
                options.setAutomaticReconnect(false); // We handle reconnection manually
                
                mqttClient.setCallback(new MqttCallback() {
                    @Override
                    public void connectionLost(Throwable cause) {
                        mqttConnected = false;
                        logger.log("MQTT connection lost: " + (cause != null ? cause.getMessage() : "Unknown"));
                        Log.w(TAG, "MQTT connection lost, will retry...");
                        scheduleReconnect();
                    }

                    @Override
                    public void messageArrived(String topic, MqttMessage message) {
                        // Not used for now
                    }

                    @Override
                    public void deliveryComplete(IMqttDeliveryToken token) {
                        // Message delivered successfully
                    }
                });
                
                mqttClient.connect(options, null, new IMqttActionListener() {
                    @Override
                    public void onSuccess(IMqttToken asyncActionToken) {
                        synchronized (mqttLock) {
                            mqttConnected = true;
                            isConnecting = false;
                            reconnectDelay = INITIAL_RECONNECT_DELAY;
                        }
                        logger.log("MQTT connected successfully");
                        Log.i(TAG, "MQTT connected, processing queued locations...");
                        processQueuedLocations();
                    }

                    @Override
                    public void onFailure(IMqttToken asyncActionToken, Throwable exception) {
                        synchronized (mqttLock) {
                            mqttConnected = false;
                            isConnecting = false;
                        }
                        logger.log("MQTT connection failed: " + exception.getMessage());
                        Log.e(TAG, "MQTT connection failed", exception);
                        scheduleReconnect();
                    }
                });
            } catch (Exception e) {
                synchronized (mqttLock) {
                    mqttConnected = false;
                    isConnecting = false;
                }
                logger.log("MQTT connection error: " + e.getMessage());
                Log.e(TAG, "MQTT connection error", e);
                scheduleReconnect();
            }
        }
        
        private void scheduleReconnect() {
            if (!hasNetwork) {
                Log.d(TAG, "No network, not scheduling reconnect");
                return;
            }
            
            handler.postDelayed(() -> {
                Log.d(TAG, "Attempting MQTT reconnection...");
                connectMqtt();
                reconnectDelay = Math.min(reconnectDelay * 2, MAX_RECONNECT_DELAY); // Exponential backoff
            }, reconnectDelay);
        }
        
        private void disconnectMqtt() {
            try {
                if (mqttClient != null && mqttClient.isConnected()) {
                    mqttClient.disconnect();
                    mqttConnected = false;
                    logger.log("MQTT disconnected");
                }
            } catch (Exception e) {
                logger.log("MQTT disconnect error: " + e.getMessage());
                Log.e(TAG, "MQTT disconnect error", e);
            }
        }
        
        private void registerNetworkCallback() {
            ConnectivityManager connectivityManager = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                networkCallback = new ConnectivityManager.NetworkCallback() {
                    @Override
                    public void onAvailable(Network network) {
                        // Don't immediately set hasNetwork to true, wait for validation
                        Log.i(TAG, "Network available, waiting for validation...");
                    }
                    
                    @Override
                    public void onCapabilitiesChanged(Network network, NetworkCapabilities capabilities) {
                        // Check if the network has validated internet access
                        boolean hasInternet = capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
                        boolean isValidated = capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
                        
                        if (hasInternet && isValidated) {
                            if (!hasNetwork) {
                                Log.i(TAG, "Network validated with internet access");
                                hasNetwork = true;
                                logger.log("Network connected with internet");
                                reconnectDelay = INITIAL_RECONNECT_DELAY;
                                connectMqtt();
                            }
                        } else {
                            if (hasNetwork) {
                                Log.w(TAG, "Network lost validation (no internet)");
                                hasNetwork = false;
                                mqttConnected = false;
                                logger.log("Network disconnected (no internet)");
                            }
                        }
                    }

                    @Override
                    public void onLost(Network network) {
                        Log.w(TAG, "Network lost");
                        hasNetwork = false;
                        mqttConnected = false;
                        logger.log("Network disconnected");
                    }
                };
                
                NetworkRequest request = new NetworkRequest.Builder()
                    .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    .addCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
                    .build();
                connectivityManager.registerNetworkCallback(request, networkCallback);
            }
        }
        
        private void unregisterNetworkCallback() {
            if (networkCallback != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                ConnectivityManager connectivityManager = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
                connectivityManager.unregisterNetworkCallback(networkCallback);
            }
        }
        
        private boolean isNetworkAvailable() {
            ConnectivityManager connectivityManager = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Network network = connectivityManager.getActiveNetwork();
                if (network == null) return false;
                NetworkCapabilities capabilities = connectivityManager.getNetworkCapabilities(network);
                // Check for both internet capability AND validated (actual internet access)
                return capabilities != null && 
                       capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                       capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
            } else {
                android.net.NetworkInfo networkInfo = connectivityManager.getActiveNetworkInfo();
                return networkInfo != null && networkInfo.isConnected();
            }
        }
        
        private void queueAndSendLocation(Location location) {
            try {
                SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
                sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
                String timestamp = sdf.format(new Date());
                
                // Status is "Online" only if MQTT is connected (which requires actual internet)
                String status = (mqttConnected && mqttClient != null && mqttClient.isConnected()) ? "Online" : "Offline";
                //POid defined at start
                int battery = getBatteryPercentage();
                String carrier = getCarrierName();
                
                long locationId = dbHelper.queueLocation(poiId, location.getLatitude(), location.getLongitude(), status, timestamp, battery, carrier);
                
                // Only try to send immediately if MQTT is connected AND not already processing queue
                boolean shouldSendNow = false;
                synchronized (mqttLock) {
                    synchronized (queueLock) {
                        shouldSendNow = mqttConnected && mqttClient != null && mqttClient.isConnected() && !isProcessingQueue;
                    }
                }
                
                if (shouldSendNow) {
                    // Send only this new location immediately
                    sendSingleLocation(locationId);
                } else {
                    logger.log("Location queued (MQTT not connected or queue processing)");
                }
            } catch (Exception e) {
                logger.log("Error queuing location: " + e.getMessage());
                Log.e(TAG, "Error queuing location", e);
            }
        }
        
        private void sendSingleLocation(long locationId) {
            // Don't set isProcessingQueue flag for single location sends
            // This allows individual sends without blocking batch processing
            
            new Thread(() -> {
                try {
                    LocationDatabaseHelper.LocationRecord record = dbHelper.getLocationById(locationId);
                    if (record == null || record.synced) {
                        Log.d(TAG, "Location #" + locationId + " already sent or not found, skipping");
                        return; // Already sent or not found
                    }
                    
                    synchronized (mqttLock) {
                        if (!mqttConnected || mqttClient == null || !mqttClient.isConnected()) {
                            Log.d(TAG, "MQTT not connected, cannot send location #" + locationId);
                            return;
                        }
                    }
                    
                    JSONObject payload = record.toJSON();
                    MqttMessage message = new MqttMessage(payload.toString().getBytes());
                    message.setQos(1);
                    message.setRetained(false);
                    
                    mqttClient.publish(MQTT_TOPIC, message);
                    dbHelper.markAsSynced(record.id);
                    
                    Log.d(TAG, "Sent location #" + record.id);
                } catch (Exception e) {
                    Log.e(TAG, "Failed to send location #" + locationId, e);
                }
            }).start();
        }
        
        private void processQueuedLocations() {
            synchronized (queueLock) {
                if (isProcessingQueue) {
                    Log.d(TAG, "Already processing queue, skipping duplicate call");
                    return;
                }
                isProcessingQueue = true;
            }
            
            synchronized (mqttLock) {
                if (!mqttConnected || mqttClient == null || !mqttClient.isConnected()) {
                    Log.d(TAG, "MQTT not connected, cannot process queue");
                    synchronized (queueLock) {
                        isProcessingQueue = false;
                    }
                    return;
                }
            }
            
            new Thread(() -> {
                try {
                    // Add small delay to allow any in-flight single sends to complete first
                    Thread.sleep(500);
                    
                    List<LocationDatabaseHelper.LocationRecord> locations = dbHelper.getUnsyncedLocations();
                    Log.d(TAG, "Processing " + locations.size() + " queued locations");
                    
                    int successCount = 0;
                    int failCount = 0;
                    
                    for (LocationDatabaseHelper.LocationRecord record : locations) {
                        if (!mqttConnected || mqttClient == null || !mqttClient.isConnected()) {
                            Log.w(TAG, "MQTT disconnected during queue processing, stopping");
                            break;
                        }
                        
                        try {
                            JSONObject payload = record.toJSON();
                            MqttMessage message = new MqttMessage(payload.toString().getBytes());
                            message.setQos(1);
                            message.setRetained(false);
                            
                            mqttClient.publish(MQTT_TOPIC, message);
                            dbHelper.markAsSynced(record.id);
                            successCount++;
                            
                            Log.d(TAG, "Sent queued location #" + record.id);
                            
                            // Small delay to avoid overwhelming the broker
                            Thread.sleep(100);
                        } catch (Exception e) {
                            failCount++;
                            Log.e(TAG, "Failed to send queued location #" + record.id, e);
                            break; // Stop on first failure
                        }
                    }
                    
                    if (successCount > 0) {
                        logger.log("Sent " + successCount + " queued locations");
                        // Clean up old synced records, keep last 100
                        dbHelper.deleteOldSyncedLocations(100);
                    }
                    
                    if (failCount > 0) {
                        logger.log("Failed to send " + failCount + " locations, will retry later");
                    }
                } catch (Exception e) {
                    Log.e(TAG, "Error processing queue", e);
                } finally {
                    synchronized (queueLock) {
                        isProcessingQueue = false;
                    }
                }
            }).start();
        }
        
        private int getBatteryPercentage() {
            try {
                BatteryManager batteryManager = (BatteryManager) getSystemService(BATTERY_SERVICE);
                if (batteryManager != null) {
                    return batteryManager.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
                }
            } catch (Exception e) {
                Log.e(TAG, "Error getting battery percentage", e);
            }
            return 100; // Default value if unable to get battery
        }
        
        private String getCarrierName() {
            try {
                TelephonyManager telephonyManager = (TelephonyManager) getSystemService(TELEPHONY_SERVICE);
                if (telephonyManager != null) {
                    String carrier = telephonyManager.getNetworkOperatorName();
                    if (carrier != null && !carrier.isEmpty()) {
                        return carrier;
                    }
                }
            } catch (Exception e) {
                Log.e(TAG, "Error getting carrier name", e);
            }
            return "Unknown"; // Default value if unable to get carrier
        }
    }
    private static final String TAG = "SimpleNotification";
    
    private static final String CHANNEL_ID = "dolcine_test_channel";

    private final ReactApplicationContext reactContext;

    public SimpleNotificationModule(ReactApplicationContext context) {
        super(context);
        this.reactContext = context;
        createNotificationChannel();        
    }

    @Override
    public String getName() {
        return "SimpleNotificationModule";
    }

    @ReactMethod
    public void showNotification() {
        Log.d(TAG, "Manual notification trigger");
    }

    @ReactMethod
    public void startTrack(String poiId) {
        NotificationService.poiId = poiId;
        
        // Save POI ID to database for persistence
        LocationDatabaseHelper dbHelper = new LocationDatabaseHelper(reactContext);
        dbHelper.saveActivePoiId(poiId);
        dbHelper.close();
        
        Log.d(TAG, "startTrack called from React Native with POI ID: " + poiId);
        Intent serviceIntent = new Intent(reactContext, NotificationService.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            reactContext.startForegroundService(serviceIntent);
        } else {
            reactContext.startService(serviceIntent);
        }
        Log.d(TAG, "Tracking service started with POI ID saved to database");
    }

    @ReactMethod
    public void stopTrack() {
        Log.d(TAG, "stopTrack called from React Native");
        
        // Clear all notifications
        NotificationManager notificationManager = reactContext.getSystemService(NotificationManager.class);
        if (notificationManager != null) {
            notificationManager.cancelAll();
            Log.d(TAG, "All notifications cleared");
        }
        
        Intent serviceIntent = new Intent(reactContext, NotificationService.class);
        reactContext.stopService(serviceIntent);        
        Log.d(TAG, "Tracking service stopped");
    }

    @ReactMethod
    public void isTrackingActive(Promise promise) {
        try {
            boolean isRunning = isServiceRunning(NotificationService.class);
            Log.d(TAG, "isTrackingActive check: " + isRunning);
            promise.resolve(isRunning);
        } catch (Exception e) {
            Log.e(TAG, "Error checking tracking status", e);
            promise.reject("ERROR", "Failed to check tracking status", e);
        }
    }

    private boolean isServiceRunning(Class<?> serviceClass) {
        ActivityManager manager = (ActivityManager) reactContext.getSystemService(Context.ACTIVITY_SERVICE);
        if (manager != null) {
            for (ActivityManager.RunningServiceInfo service : manager.getRunningServices(Integer.MAX_VALUE)) {
                if (serviceClass.getName().equals(service.service.getClassName())) {
                    return true;
                }
            }
        }
        return false;
    }

    private void startBackgroundService() {
        Intent serviceIntent = new Intent(reactContext, NotificationService.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            reactContext.startForegroundService(serviceIntent);
        } else {
            reactContext.startService(serviceIntent);
        }
        Log.d(TAG, "Background service started");
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Auto Notifications",
                NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("Automatic test notifications every 3 seconds");
            
            NotificationManager manager = reactContext.getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
                Log.d(TAG, "Notification channel created");
            }
        }
    }
}
