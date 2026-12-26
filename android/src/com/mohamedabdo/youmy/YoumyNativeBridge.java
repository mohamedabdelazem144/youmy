package com.mohamedabdo.youmy;

import android.Manifest;
import android.app.AppOpsManager;
import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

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
        FocusState.scheduleReminder(ctx(), id, title, body, epochMs);
        return true;
    }

    @JavascriptInterface
    public void cancelNotification(String id) {
        if (id != null) FocusState.cancelReminder(ctx(), id);
    }

    /**
     * JSON array of notification-button actions since the last call, e.g.
     * [{"id":"task1","action":"done","at":1730000000000},
     *  {"id":"task2","action":"snooze_hour","at":...,"newEpochMs":...}]
     * Reading clears the list.
     */
    @JavascriptInterface
    public String getPendingActions() {
        return FocusState.getAndClearPendingActions(ctx());
    }

    @JavascriptInterface
    public boolean hasExactAlarmPermission() {
        return FocusState.canScheduleExact(ctx());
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
    // Focus mode
    // ------------------------------------------------------------------

    /**
     * json: {mode:'apps'|'phone', packages:[], exceptions:[], minutes,
     *        strict:boolean, pinHash:'<sha256 hex of PIN>'}
     * Phone mode shows the lock screen immediately; apps mode leaves Youmy
     * usable and only intercepts the chosen apps.
     */
    @JavascriptInterface
    public boolean startFocus(final String json) {
        boolean ok = FocusState.startSession(ctx(), json);
        if (ok && "phone".equals(FocusState.mode(ctx()))) {
            activity.runOnUiThread(new Runnable() {
                @Override public void run() { FocusState.launchLock(ctx(), null); }
            });
        }
        return ok;
    }

    /**
     * Ends the session only when that cannot bypass the lock Mohamed
     * chose: strict sessions and PIN sessions refuse here (PIN sessions
     * end via stopFocusWithPin or the lock screen's PIN pad).
     */
    @JavascriptInterface
    public boolean stopFocus() {
        if (!FocusState.isSessionActive(ctx())) return true;
        if (FocusState.isStrict(ctx()) || FocusState.hasPin(ctx())) return false;
        FocusState.clearSession(ctx());
        return true;
    }

    @JavascriptInterface
    public boolean stopFocusWithPin(String pin) {
        if (!FocusState.isSessionActive(ctx())) return true;
        if (FocusState.isStrict(ctx())) return false;
        if (!FocusState.verifyPin(ctx(), pin)) return false;
        FocusState.clearSession(ctx());
        return true;
    }

    /** {"active":bool,"mode":...,"endEpochMs":...,"remainingMs":...,...} */
    @JavascriptInterface
    public String getFocusState() {
        return FocusState.sessionStateJson(ctx());
    }

    /** JSON [{name,pkg,system}] of launchable apps (Youmy excluded). */
    @JavascriptInterface
    public String getInstalledApps() {
        try {
            PackageManager pm = ctx().getPackageManager();
            Intent main = new Intent(Intent.ACTION_MAIN);
            main.addCategory(Intent.CATEGORY_LAUNCHER);
            List<ResolveInfo> resolved = pm.queryIntentActivities(main, 0);
            Set<String> seen = new HashSet<>();
            List<JSONObject> apps = new ArrayList<>();
            for (ResolveInfo ri : resolved) {
                if (ri.activityInfo == null) continue;
                String pkg = ri.activityInfo.packageName;
                if (pkg.equals(ctx().getPackageName()) || !seen.add(pkg)) continue;
                JSONObject o = new JSONObject();
                o.put("name", ri.loadLabel(pm).toString());
                o.put("pkg", pkg);
                o.put("system", (ri.activityInfo.applicationInfo.flags
                        & ApplicationInfo.FLAG_SYSTEM) != 0);
                apps.add(o);
            }
            Collections.sort(apps, new java.util.Comparator<JSONObject>() {
                @Override public int compare(JSONObject a, JSONObject b) {
                    return a.optString("name").compareToIgnoreCase(b.optString("name"));
                }
            });
            JSONArray arr = new JSONArray();
            for (JSONObject o : apps) arr.put(o);
            return arr.toString();
        } catch (Exception e) {
            return "[]";
        }
    }

    // ------------------------------------------------------------------
    // Daily limits
    // ------------------------------------------------------------------

    /** [{package,minutes}] or {pkg:minutes}; empty clears. His choices only. */
    @JavascriptInterface
    public boolean setDailyLimits(String json) {
        return FocusState.setDailyLimits(ctx(), json);
    }

    @JavascriptInterface
    public String getDailyLimits() {
        return FocusState.dailyLimitsJson(ctx());
    }

    /** {pkg: minutesUsedToday} — needs usage access, else {}. */
    @JavascriptInterface
    public String getUsageToday() {
        return FocusState.usageTodayJson(ctx());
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
    // Permission guide (web UI explains, native opens the right screen)
    // ------------------------------------------------------------------

    /** Opens the first/most important guide step; prefer the specific
     *  open*Settings() methods below from each guide step. */
    @JavascriptInterface
    public void requestPermissionsGuide() {
        openAccessibilitySettings();
    }

    @JavascriptInterface
    public void openAccessibilitySettings() {
        openSettings(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS));
    }

    @JavascriptInterface
    public void openNotificationAccessSettings() {
        openSettings(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS));
    }

    @JavascriptInterface
    public void openUsageAccessSettings() {
        openSettings(new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS));
    }

    @JavascriptInterface
    public void openOverlaySettings() {
        if (Build.VERSION.SDK_INT >= 23) {
            openSettings(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:" + ctx().getPackageName())));
        }
    }

    @JavascriptInterface
    public void openBatterySettings() {
        final Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                Uri.parse("package:" + ctx().getPackageName()));
        activity.runOnUiThread(new Runnable() {
            @Override public void run() {
            try {
                activity.startActivity(i);
            } catch (Exception e) {
                openSettings(new Intent(
                        Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
            }
            }
        });
    }

    @JavascriptInterface
    public boolean isAccessibilityEnabled() {
        try {
            String enabled = Settings.Secure.getString(
                    ctx().getContentResolver(),
                    Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
            if (enabled == null) return false;
            ComponentName mine = new ComponentName(
                    ctx(), FocusAccessibilityService.class);
            for (String part : enabled.split(":")) {
                ComponentName cn = ComponentName.unflattenFromString(part);
                if (mine.equals(cn)) return true;
            }
            return false;
        } catch (Exception e) {
            return false;
        }
    }

    @JavascriptInterface
    public boolean isNotificationListenerEnabled() {
        try {
            String enabled = Settings.Secure.getString(
                    ctx().getContentResolver(), "enabled_notification_listeners");
            if (enabled == null) return false;
            ComponentName mine = new ComponentName(
                    ctx(), FocusNotificationListenerService.class);
            for (String part : enabled.split(":")) {
                ComponentName cn = ComponentName.unflattenFromString(part);
                if (mine.equals(cn)) return true;
            }
            return false;
        } catch (Exception e) {
            return false;
        }
    }

    @JavascriptInterface
    public boolean hasUsageAccess() {
        try {
            AppOpsManager appOps = (AppOpsManager)
                    ctx().getSystemService(Context.APP_OPS_SERVICE);
            if (appOps == null) return false;
            int mode = appOps.checkOpNoThrow(
                    AppOpsManager.OPSTR_GET_USAGE_STATS,
                    android.os.Process.myUid(), ctx().getPackageName());
            return mode == AppOpsManager.MODE_ALLOWED;
        } catch (Exception e) {
            return false;
        }
    }

    @JavascriptInterface
    public boolean hasOverlayPermission() {
        return Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(ctx());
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
     * async native UI: Arabic update dialog, download progress, installer.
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
