package com.mohamedabdo.youmy;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.widget.Toast;


import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

/**
 * The «YoumyNative» JavascriptInterface exposed to the web core.
 * Full contract is documented in android/README.md. Methods run on a
 * WebView bridge thread; anything touching UI is posted to the activity.
 */
public class YoumyNativeBridge {

    private final MainActivity activity;

    YoumyNativeBridge(MainActivity activity) {
        this.activity = activity;
    }

    private Context ctx() {
        return activity;
    }

    // ------------------------------------------------------------------
    // Reminders
    // ------------------------------------------------------------------

    /** Schedules (or replaces) a reminder. Returns true if armed. */
    @JavascriptInterface
    public boolean scheduleNotification(String id, String title, String body, long epochMs) {
        if (id == null || id.isEmpty()) return false;
        ReminderState.scheduleReminder(ctx(), id, title, body, epochMs);
        return true;
    }

    /**
     * Extended reminder. actionsJson: [{id,label,action}, ...] with
     * action in done|snooze60|snoozeTomorrow|custom (max 3 buttons;
     * "[]" = none). alarm=true posts on the loud alarm channel
     * (alarm sound + long vibration; no full-screen intent).
     * Tapping the notification, or a custom button, opens the app and
     * records a pending action carrying openPage for the web core.
     * Returns false (nothing scheduled) on invalid actionsJson.
     */
    @JavascriptInterface
    public boolean scheduleNotificationEx(String id, String title, String body,
                                          long epochMs, String actionsJson,
                                          boolean alarm, String openPage) {
        if (id == null || id.isEmpty()) return false;
        return ReminderState.scheduleReminderEx(
                ctx(), id, title, body, epochMs, actionsJson, alarm, openPage);
    }

    @JavascriptInterface
    public void cancelNotification(String id) {
        if (id != null) ReminderState.cancelReminder(ctx(), id);
    }

    /**
     * JSON array of notification actions since the last call, e.g.
     * [{"id":"task1","taskId":"task1","action":"done","at":1730000000000},
     *  {"id":"task2","taskId":"task2","action":"snooze60","actionId":"later",
     *   "page":"shopping","openPage":"shopping","at":...,"newEpochMs":...},
     *  {"id":"task3","taskId":"task3","action":"open","page":"errands",...}]
     * Legacy buttons keep snooze_hour / snooze_tomorrow. A plain tap
     * records action "open" and a custom button records "custom", both
     * with the page to show. Reading clears the list.
     */
    @JavascriptInterface
    public String getPendingActions() {
        return ReminderState.getAndClearPendingActions(ctx());
    }

    @JavascriptInterface
    public boolean hasExactAlarmPermission() {
        return ReminderState.canScheduleExact(ctx());
    }

    @JavascriptInterface
    public void openExactAlarmSettings() {
        if (Build.VERSION.SDK_INT >= 31) {
            openSettings(new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                    Uri.parse("package:" + ctx().getPackageName())));
        }
    }

    @JavascriptInterface
    public boolean hasNotificationPermission() {
        if (Build.VERSION.SDK_INT < 33) return true;
        return ctx().checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
    }

    @JavascriptInterface
    public void requestNotificationPermission() {
        activity.requestNotificationPermission();
    }

    // ------------------------------------------------------------------
    // Biometric, maps, downloads
    // ------------------------------------------------------------------

    /** Result arrives via window.__youmyBiometricResult(true/false). */
    @JavascriptInterface
    public void biometricUnlock() { biometricUnlock("fingerprint"); }

    /** mode: "fingerprint" or "face" — each independently chosen in
        Youmy settings; PIN always remains the fallback. */
    @JavascriptInterface
    public void biometricUnlock(final String mode) {
        activity.runOnUiThread(new Runnable() {
            @Override public void run() { activity.biometricUnlockNative(mode); }
        });
    }

    @JavascriptInterface
    public void openMaps(String query) {
        final String q = query == null ? "" : query;
        activity.runOnUiThread(new Runnable() {
            @Override public void run() {
            Intent geo = new Intent(Intent.ACTION_VIEW,
                    Uri.parse("geo:0,0?q=" + Uri.encode(q)));
            try {
                activity.startActivity(geo);
            } catch (Exception e) {
                try {
                    activity.startActivity(new Intent(Intent.ACTION_VIEW,
                            Uri.parse("https://maps.google.com/?q=" + Uri.encode(q))));
                } catch (Exception ignored) {}
            }
            }
        });
    }

    /** Saves base64 content (data: prefix tolerated) into Downloads. */
    @JavascriptInterface
    public boolean downloadFile(final String name, final String base64, final String mime) {
        if (Build.VERSION.SDK_INT < 29
                && ctx().checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE)
                != PackageManager.PERMISSION_GRANTED) {
            activity.runOnUiThread(new Runnable() {
                @Override public void run() { activity.requestLegacyStorageIfNeeded(); }
            });
            toast(ctx().getString(R.string.download_failed));
            return false;
        }
        try {
            String data = base64 == null ? "" : base64;
            int comma = data.indexOf(',');
            if (data.startsWith("data:") && comma >= 0) data = data.substring(comma + 1);
            byte[] bytes = Base64.decode(data, Base64.DEFAULT);
            String safeName = sanitizeFileName(name);
            String type = (mime == null || mime.isEmpty())
                    ? "application/octet-stream" : mime;
            boolean ok = saveToDownloads(safeName, bytes, type);
            toast(ok
                    ? ctx().getString(R.string.download_saved, safeName)
                    : ctx().getString(R.string.download_failed));
            return ok;
        } catch (Exception e) {
            toast(ctx().getString(R.string.download_failed));
            return false;
        }
    }

    private boolean saveToDownloads(String name, byte[] bytes, String mime) {
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                ContentResolver resolver = ctx().getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, name);
                values.put(MediaStore.Downloads.MIME_TYPE, mime);
                values.put(MediaStore.Downloads.RELATIVE_PATH,
                        Environment.DIRECTORY_DOWNLOADS);
                values.put(MediaStore.Downloads.IS_PENDING, 1);
                Uri uri = resolver.insert(
                        MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri == null) return false;
                try (OutputStream out = resolver.openOutputStream(uri)) {
                    if (out == null) return false;
                    out.write(bytes);
                }
                values.clear();
                values.put(MediaStore.Downloads.IS_PENDING, 0);
                resolver.update(uri, values, null, null);
                return true;
            } else {
                File dir = Environment.getExternalStoragePublicDirectory(
                        Environment.DIRECTORY_DOWNLOADS);
                if (!dir.exists() && !dir.mkdirs()) return false;
                File file = new File(dir, name);
                try (FileOutputStream out = new FileOutputStream(file)) {
                    out.write(bytes);
                }
                // Make it visible to other apps / gallery scanners.
                ctx().sendBroadcast(new Intent(Intent.ACTION_MEDIA_SCANNER_SCAN_FILE,
                        Uri.fromFile(file)));
                return true;
            }
        } catch (Exception e) {
            return false;
        }
    }

    private static String sanitizeFileName(String name) {
        String n = (name == null || name.trim().isEmpty()) ? "youmy-file" : name.trim();
        n = n.replaceAll("[\\\\/:*?\"<>|]", "_");
        return n.length() > 120 ? n.substring(0, 120) : n;
    }

    // ------------------------------------------------------------------
    // Misc
    // ------------------------------------------------------------------

    @JavascriptInterface
    public boolean isNative() {
        return true;
    }

    @JavascriptInterface
    public String getAppVersion() {
        try {
            String v = ctx().getPackageManager()
                    .getPackageInfo(ctx().getPackageName(), 0).versionName;
            return v == null ? "" : v;
        } catch (Exception e) {
            return "";
        }
    }

    /**
     * Auto-update from GitHub Releases (see YoumyUpdater). Returns a JSON
     * string immediately: {"status":"checking"} or
     * {"status":"not-configured"} (empty/placeholder owner). The rest is
     * async native UI: Arabic update dialog that opens the GitHub
     * download in the browser (Youmy never installs APKs itself).
     * silent=true (startup): nothing shown unless an update is available;
     * silent=false (manual): also toasts «انت على أحدث نسخة ✓» / errors.
     */
    @JavascriptInterface
    public String checkForUpdates(String owner, String repo, boolean silent) {
        return YoumyUpdater.checkForUpdates(activity, owner, repo, silent);
    }

    /** Two-arg form = manual check. */
    @JavascriptInterface
    public String checkForUpdates(String owner, String repo) {
        return YoumyUpdater.checkForUpdates(activity, owner, repo, false);
    }

    @JavascriptInterface
    public void toast(final String message) {
        if (message == null) return;
        activity.runOnUiThread(new Runnable() {
            @Override public void run() {
                Toast.makeText(ctx(), message, Toast.LENGTH_SHORT).show();
            }
        });
    }

    // ------------------------------------------------------------------
    // Google sign-in for Firebase (see GoogleAuth.java); result JSON
    // carries idToken for Firebase Auth signInWithCredential.
    // ------------------------------------------------------------------

    /** Opens the system browser to sign in with Gmail. Poll googleSignInResult(). */
    @JavascriptInterface
    public void googleSignInStart(String clientId, String clientSecret) {
        GoogleAuth.signInStart(ctx(), clientId, clientSecret);
    }

    @JavascriptInterface
    public String googleSignInResult() {
        return GoogleAuth.signInResult();
    }

    /** JSON {ok, accessToken, idToken, email}; refreshes if expired. */
    @JavascriptInterface
    public String googleAccessToken() {
        return GoogleAuth.accessToken(ctx());
    }

    @JavascriptInterface
    public String googleSignOut() {
        return GoogleAuth.signOut(ctx());
    }

    private void openSettings(final Intent intent) {
        activity.runOnUiThread(new Runnable() {
            @Override public void run() {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                activity.startActivity(intent);
            } catch (Exception e) {
                try {
                    activity.startActivity(new Intent(Settings.ACTION_SETTINGS)
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                } catch (Exception ignored) {}
            }
            }
        });
    }
}
