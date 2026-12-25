package com.zyuccb.kernelforge;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;

/**
 * Minimal foreground service that keeps the app process alive while a kernel
 * build or environment installation is running. The WebView is not needed for
 * the actual work — root commands run in {@link KFShell} threads and downloads
 * in {@link KFDownloader} threads — but the foreground service prevents the
 * system from killing the process while the screen is off.
 */
public class KeepAliveService extends Service {

    private static final String TAG = "KernelForge";
    private static final String CHANNEL_ID = "kf_workbench";
    private static final int NOTIFICATION_ID = 2101;
    public static final String EXTRA_TEXT = "text";

    private static volatile boolean sRunning = false;

    public static boolean isRunning() {
        return sRunning;
    }

    public static void start(Context ctx, String text) {
        try {
            Intent i = new Intent(ctx, KeepAliveService.class);
            i.putExtra(EXTRA_TEXT, text == null ? "正在执行本机任务" : text);
            ctx.startForegroundService(i);
        } catch (Exception e) {
            Log.w(TAG, "keepAlive start failed", e);
        }
    }

    public static void stop(Context ctx) {
        try {
            ctx.stopService(new Intent(ctx, KeepAliveService.class));
        } catch (Exception e) {
            Log.w(TAG, "keepAlive stop failed", e);
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        createChannel();
    }

    private void createChannel() {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) {
                return;
            }
            if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "编译保持运行", NotificationManager.IMPORTANCE_LOW);
                ch.setDescription("正在本机编译内核或安装环境时保持运行");
                ch.setShowBadge(false);
                ch.enableVibration(false);
                ch.setSound(null, null);
                nm.createNotificationChannel(ch);
            }
        } catch (Exception e) {
            Log.w(TAG, "createChannel failed", e);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String text = intent == null ? null : intent.getStringExtra(EXTRA_TEXT);
        if (text == null || text.trim().isEmpty()) {
            text = "正在本机执行任务";
        }
        if (text.length() > 80) {
            text = text.substring(0, 80);
        }
        Notification n = buildNotification(text);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(NOTIFICATION_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            } else {
                startForeground(NOTIFICATION_ID, n);
            }
            sRunning = true;
        } catch (Exception e) {
            Log.e(TAG, "startForeground failed", e);
            sRunning = false;
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    private Notification buildNotification(String text) {
        Intent open = new Intent(this, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, piFlags);
        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            b = new Notification.Builder(this, CHANNEL_ID);
        } else {
            // Unreachable at minSdk 26, kept for clarity.
            b = new Notification.Builder(this);
        }
        b.setSmallIcon(R.drawable.ic_stat_forge)
                .setContentTitle("内核工坊")
                .setContentText(text)
                .setContentIntent(pi)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setCategory(Notification.CATEGORY_PROGRESS)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setColor(0xFFF2A33A)
                .setPriority(Notification.PRIORITY_LOW);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        }
        return b.build();
    }

    @Override
    public void onDestroy() {
        sRunning = false;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
