package com.dolcine;

import android.content.Context;

import java.io.File;
import java.io.FileWriter;
import java.io.IOException;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

public class SimpleLogger {
    private File logFile;
    private SimpleDateFormat dateFormat;

    public SimpleLogger(Context context) {
        // This will create "app_logs.txt" in the app's external files directory
        logFile = new File(context.getExternalFilesDir(null), "app_logs.txt");
        dateFormat = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss.SSS", Locale.US);
    }

    public void log(String message) {
        try (FileWriter writer = new FileWriter(logFile, true)) { // append mode
            String timestamp = dateFormat.format(new Date());
            writer.write(timestamp + ": " + message + "\n");
        } catch (IOException e) {
            e.printStackTrace();
        }
    }

    public File getLogFile() {
        return logFile;
    }

    public void clear() {
        try (FileWriter writer = new FileWriter(logFile, false)) {
            writer.write("");
        } catch (IOException e) {
            e.printStackTrace();
        }
    }
}
