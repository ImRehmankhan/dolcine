package com.dolcine;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.util.Log;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

public class LocationDatabaseHelper extends SQLiteOpenHelper {
    public static class LocationRecord {
        public final long id;
        public final String poiId;
        public final double latitude;
        public final double longitude;
        public final String status;
        public final String timestamp;
        public final boolean synced;
        public final int battery;
        public final String carrier;
        
        public LocationRecord(long id, String poiId, double latitude, double longitude, 
                            String status, String timestamp, boolean synced, int battery, String carrier) {
            this.id = id;
            this.poiId = poiId;
            this.latitude = latitude;
            this.longitude = longitude;
            this.status = status;
            this.timestamp = timestamp;
            this.synced = synced;
            this.battery = battery;
            this.carrier = carrier;
        }
        
        public JSONObject toJSON() throws Exception {
            JSONObject json = new JSONObject();
            json.put("poiId", poiId);
            json.put("carrier", carrier);
            json.put("status", status);
            json.put("battery", battery);
            json.put("timestamp", timestamp);
            json.put("longitude", longitude);
            json.put("latitude", latitude);
            return json;
        }
    }
    private static final String TAG = "LocationDB";
    private static final String DATABASE_NAME = "location_queue.db";
    
    private static final int DATABASE_VERSION = 3;
    private static final String TABLE_LOCATIONS = "locations";
    private static final String TABLE_SETTINGS = "settings";
    private static final String COLUMN_KEY = "key";
    private static final String COLUMN_VALUE = "value";
    private static final String SETTING_ACTIVE_POI_ID = "active_poi_id";
    private static final String COLUMN_ID = "id";
    private static final String COLUMN_POI_ID = "poi_id";
    private static final String COLUMN_LATITUDE = "latitude";
    private static final String COLUMN_LONGITUDE = "longitude";
    private static final String COLUMN_STATUS = "status";
    private static final String COLUMN_TIMESTAMP = "timestamp";
    private static final String COLUMN_BATTERY = "battery";
    private static final String COLUMN_CARRIER = "carrier";
    private static final String COLUMN_SYNCED = "synced";
    
    public LocationDatabaseHelper(Context context) {
        super(context, DATABASE_NAME, null, DATABASE_VERSION);
    }
    
    @Override
    public void onCreate(SQLiteDatabase db) {
        String createTable = "CREATE TABLE " + TABLE_LOCATIONS + " (" +
            COLUMN_ID + " INTEGER PRIMARY KEY AUTOINCREMENT, " +
            COLUMN_POI_ID + " TEXT NOT NULL, " +
            COLUMN_LATITUDE + " REAL NOT NULL, " +
            COLUMN_LONGITUDE + " REAL NOT NULL, " +
            COLUMN_STATUS + " TEXT NOT NULL, " +
            COLUMN_TIMESTAMP + " TEXT NOT NULL, " +
            COLUMN_BATTERY + " INTEGER DEFAULT 100, " +
            COLUMN_CARRIER + " TEXT DEFAULT 'Unknown', " +
            COLUMN_SYNCED + " INTEGER DEFAULT 0)";
        db.execSQL(createTable);
        
        String createSettingsTable = "CREATE TABLE " + TABLE_SETTINGS + " (" +
            COLUMN_KEY + " TEXT PRIMARY KEY, " +
            COLUMN_VALUE + " TEXT)";
        db.execSQL(createSettingsTable);
        
        Log.d(TAG, "Database tables created");
    }
    
    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        if (oldVersion < 3) {
            String createSettingsTable = "CREATE TABLE IF NOT EXISTS " + TABLE_SETTINGS + " (" +
                COLUMN_KEY + " TEXT PRIMARY KEY, " +
                COLUMN_VALUE + " TEXT)";
            db.execSQL(createSettingsTable);
            Log.d(TAG, "Upgraded database to version 3, added settings table");
        }
    }
    
    public long queueLocation(String poiId, double latitude, double longitude, String status, String timestamp, int battery, String carrier) {
        SQLiteDatabase db = this.getWritableDatabase();
        ContentValues values = new ContentValues();
        values.put(COLUMN_POI_ID, poiId);
        values.put(COLUMN_LATITUDE, latitude);
        values.put(COLUMN_LONGITUDE, longitude);
        values.put(COLUMN_STATUS, status);
        values.put(COLUMN_TIMESTAMP, timestamp);
        values.put(COLUMN_BATTERY, battery);
        values.put(COLUMN_CARRIER, carrier);
        values.put(COLUMN_SYNCED, 0);
        
        long id = db.insert(TABLE_LOCATIONS, null, values);
        Log.d(TAG, "Queued location: " + id + " (lat: " + latitude + ", lon: " + longitude + ", status: " + status + ", battery: " + battery + "%, carrier: " + carrier + ")");
        return id;
    }
    
    public List<LocationRecord> getUnsyncedLocations() {
        List<LocationRecord> locations = new ArrayList<>();
        SQLiteDatabase db = this.getReadableDatabase();
        
        Cursor cursor = db.query(TABLE_LOCATIONS, null, 
            COLUMN_SYNCED + " = 0", null, null, null, 
            COLUMN_ID + " ASC");
        
        if (cursor.moveToFirst()) {
            do {
                LocationRecord record = new LocationRecord(
                    cursor.getLong(cursor.getColumnIndexOrThrow(COLUMN_ID)),
                    cursor.getString(cursor.getColumnIndexOrThrow(COLUMN_POI_ID)),
                    cursor.getDouble(cursor.getColumnIndexOrThrow(COLUMN_LATITUDE)),
                    cursor.getDouble(cursor.getColumnIndexOrThrow(COLUMN_LONGITUDE)),
                    cursor.getString(cursor.getColumnIndexOrThrow(COLUMN_STATUS)),
                    cursor.getString(cursor.getColumnIndexOrThrow(COLUMN_TIMESTAMP)),
                    false, // synced = false for unsynced locations
                    cursor.getInt(cursor.getColumnIndexOrThrow(COLUMN_BATTERY)),
                    cursor.getString(cursor.getColumnIndexOrThrow(COLUMN_CARRIER))
                );
                locations.add(record);
            } while (cursor.moveToNext());
        }
        cursor.close();
        
        Log.d(TAG, "Retrieved " + locations.size() + " unsynced locations");
        return locations;
    }
    
    public void markAsSynced(long id) {
        SQLiteDatabase db = this.getWritableDatabase();
        ContentValues values = new ContentValues();
        values.put(COLUMN_SYNCED, 1);
        
        int rows = db.update(TABLE_LOCATIONS, values, COLUMN_ID + " = ?", 
            new String[]{String.valueOf(id)});
        Log.d(TAG, "Marked location " + id + " as synced");
    }
    
    public void deleteOldSyncedLocations(int keepLastN) {
        SQLiteDatabase db = this.getWritableDatabase();
        String query = "DELETE FROM " + TABLE_LOCATIONS + 
            " WHERE " + COLUMN_SYNCED + " = 1 AND " + COLUMN_ID + 
            " NOT IN (SELECT " + COLUMN_ID + " FROM " + TABLE_LOCATIONS + 
            " WHERE " + COLUMN_SYNCED + " = 1 ORDER BY " + COLUMN_ID + 
            " DESC LIMIT " + keepLastN + ")";
        db.execSQL(query);
        Log.d(TAG, "Cleaned up old synced locations, keeping last " + keepLastN);
    }
    
    public int getQueuedCount() {
        SQLiteDatabase db = this.getReadableDatabase();
        Cursor cursor = db.rawQuery("SELECT COUNT(*) FROM " + TABLE_LOCATIONS + 
            " WHERE " + COLUMN_SYNCED + " = 0", null);
        int count = 0;
        if (cursor.moveToFirst()) {
            count = cursor.getInt(0);
        }
        cursor.close();
        return count;
    }
    
    public LocationRecord getLocationById(long id) {
        SQLiteDatabase db = this.getReadableDatabase();
        Cursor cursor = db.query(TABLE_LOCATIONS, null, 
            COLUMN_ID + " = ?", new String[]{String.valueOf(id)}, 
            null, null, null);
        
        LocationRecord record = null;
        if (cursor.moveToFirst()) {
            record = new LocationRecord(
                cursor.getLong(cursor.getColumnIndexOrThrow(COLUMN_ID)),
                cursor.getString(cursor.getColumnIndexOrThrow(COLUMN_POI_ID)),
                cursor.getDouble(cursor.getColumnIndexOrThrow(COLUMN_LATITUDE)),
                cursor.getDouble(cursor.getColumnIndexOrThrow(COLUMN_LONGITUDE)),
                cursor.getString(cursor.getColumnIndexOrThrow(COLUMN_STATUS)),
                cursor.getString(cursor.getColumnIndexOrThrow(COLUMN_TIMESTAMP)),
                cursor.getInt(cursor.getColumnIndexOrThrow(COLUMN_SYNCED)) == 1,
                cursor.getInt(cursor.getColumnIndexOrThrow(COLUMN_BATTERY)),
                cursor.getString(cursor.getColumnIndexOrThrow(COLUMN_CARRIER))
            );
        }
        cursor.close();
        return record;
    }
    
    public void saveActivePoiId(String poiId) {
        SQLiteDatabase db = this.getWritableDatabase();
        ContentValues values = new ContentValues();
        values.put(COLUMN_KEY, SETTING_ACTIVE_POI_ID);
        values.put(COLUMN_VALUE, poiId);
        
        db.insertWithOnConflict(TABLE_SETTINGS, null, values, SQLiteDatabase.CONFLICT_REPLACE);
        Log.d(TAG, "Saved active POI ID: " + poiId);
    }
    
    public String getActivePoiId() {
        SQLiteDatabase db = this.getReadableDatabase();
        Cursor cursor = db.query(TABLE_SETTINGS, new String[]{COLUMN_VALUE}, 
            COLUMN_KEY + " = ?", new String[]{SETTING_ACTIVE_POI_ID}, 
            null, null, null);
        
        String poiId = null;
        if (cursor.moveToFirst()) {
            poiId = cursor.getString(0);
        }
        cursor.close();
        
        Log.d(TAG, "Retrieved active POI ID: " + poiId);
        return poiId;
    }
    
    public void clearActivePoiId() {
        SQLiteDatabase db = this.getWritableDatabase();
        db.delete(TABLE_SETTINGS, COLUMN_KEY + " = ?", new String[]{SETTING_ACTIVE_POI_ID});
        Log.d(TAG, "Cleared active POI ID");
    }
}
