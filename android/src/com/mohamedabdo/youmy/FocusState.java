package com.mohamedabdo.youmy;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStats;
import android.app.usage.UsageStatsManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.AlarmClock;
import android.provider.MediaStore;
import android.provider.Settings;

import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Calendar;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Single source of truth for everything native that must survive process
 * death: the focus session, scheduled reminders, daily app limits and the
 * pending notification actions the web core polls. All state lives in
 * SharedPreferences; alarms are (re)armed from here and from BootReceiver.
 */
final class FocusState {

    static final String ACTION_SHOW = "com.mohamedabdo.youmy.SHOW_REMINDER";
    static final String ACTION_DONE = "com.mohamedabdo.youmy.ACTION_DONE";
    static final String ACTION_SNOOZE_HOUR = "com.mohamedabdo.youmy.ACTION_SNOOZE_HOUR";
    static final String ACTION_SNOOZE_TOMORROW = "com.mohamedabdo.youmy.ACTION_SNOOZE_TOMORROW";
    static final String ACTION_FOCUS_END = "com.mohamedabdo.youmy.FOCUS_END";
    static final String ACTION_LIMIT_CHECK = "com.mohamedabdo.youmy.LIMIT_CHECK";

    static final String EXTRA_ID = "id";
    static final String EXTRA_TITLE = "title";
    static final String EXTRA_BODY = "body";
    static final String EXTRA_LIMIT_PKG = "limit_pkg";

    static final String CHANNEL_REMINDERS = "youmy_reminders";
    static final String CHANNEL_FOCUS = "youmy_focus";
    private static final int FOCUS_FINISHED_NOTIF_ID = 0x796F01;

    private static final String PREFS = "youmy_native";
    private static final String K_ACTIVE = "focus_active";
    private static final String K_MODE = "focus_mode";           // "apps" | "phone"
    private static final String K_PACKAGES = "focus_packages";   // JSON array
    private static final String K_EXCEPTIONS = "focus_exceptions"; // JSON array
    private static final String K_START = "focus_start_ms";
    private static final String K_END = "focus_end_ms";
    private static final String K_STRICT = "focus_strict";
    private static final String K_PIN_HASH = "focus_pin_hash";
    private static final String K_LIMITS = "daily_limits";       // JSON {pkg: minutes}
    private static final String K_SCHEDULED = "scheduled";       // JSON {id:{title,body,epoch}}
    private static final String K_PENDING = "pending_actions";   // JSON array

    private FocusState() {}

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    // ------------------------------------------------------------------
    // Focus session
    // ------------------------------------------------------------------

    /**
     * Starts a session from the web core's JSON:
     * {mode:'apps'|'phone', packages:[], exceptions:[], minutes,
     *  strict:boolean, pinHash:'<sha256 hex of PIN>'}
     * Also accepts durationMinutes / endEpochMs as aliases for minutes.
     */
    static boolean startSession(Context ctx, String json) {
        try {
            JSONObject o = new JSONObject(json);
            String mode = o.optString("mode", "apps");
            if (!"phone".equals(mode)) mode = "apps";
            long now = System.currentTimeMillis();
            long end;
            if (o.has("endEpochMs")) {
                end = o.optLong("endEpochMs", 0);
            } else {
                double minutes = o.has("minutes")
                        ? o.optDouble("minutes", 0)
                        : o.optDouble("durationMinutes", 0);
                end = now + (long) (minutes * 60_000d);
            }
            if (end <= now) return false;

            prefs(ctx).edit()
                    .putBoolean(K_ACTIVE, true)
                    .putString(K_MODE, mode)
                    .putString(K_PACKAGES, arrayOrEmpty(o.optJSONArray("packages")).toString())
                    .putString(K_EXCEPTIONS, arrayOrEmpty(o.optJSONArray("exceptions")).toString())
                    .putLong(K_START, now)
                    .putLong(K_END, end)
                    .putBoolean(K_STRICT, o.optBoolean("strict", false))
                    .putString(K_PIN_HASH, o.optString("pinHash", ""))
                    .apply();
            scheduleFocusEndAlarm(ctx, end);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    static void clearSession(Context ctx) {
        prefs(ctx).edit().putBoolean(K_ACTIVE, false).apply();
        cancelFocusEndAlarm(ctx);
    }

    /** True while a session is running; an expired session clears itself. */
    static boolean isSessionActive(Context ctx) {
        SharedPreferences p = prefs(ctx);
        if (!p.getBoolean(K_ACTIVE, false)) return false;
        if (System.currentTimeMillis() >= p.getLong(K_END, 0)) {
            clearSession(ctx);
            return false;
        }
        return true;
    }

    static String mode(Context ctx) {
        return prefs(ctx).getString(K_MODE, "apps");
    }

    static long sessionEndMs(Context ctx) {
        return prefs(ctx).getLong(K_END, 0);
    }

    static boolean isStrict(Context ctx) {
        return prefs(ctx).getBoolean(K_STRICT, false);
    }

    static boolean hasPin(Context ctx) {
        String h = prefs(ctx).getString(K_PIN_HASH, "");
        return h != null && !h.isEmpty();
    }

    static Set<String> sessionPackages(Context ctx) {
        return jsonArrayToSet(prefs(ctx).getString(K_PACKAGES, "[]"));
    }

    static Set<String> sessionExceptions(Context ctx) {
        return jsonArrayToSet(prefs(ctx).getString(K_EXCEPTIONS, "[]"));
    }

    static String sessionStateJson(Context ctx) {
        try {
            JSONObject o = new JSONObject();
            boolean active = isSessionActive(ctx);
            o.put("active", active);
            if (active) {
                o.put("mode", mode(ctx));
                o.put("endEpochMs", sessionEndMs(ctx));
                o.put("remainingMs", Math.max(0, sessionEndMs(ctx) - System.currentTimeMillis()));
                o.put("strict", isStrict(ctx));
                o.put("packages", new JSONArray(sessionPackages(ctx)));
                o.put("exceptions", new JSONArray(sessionExceptions(ctx)));
            }
            return o.toString();
        } catch (Exception e) {
            return "{\"active\":false}";
        }
    }

    /** pinHash is the lowercase SHA-256 hex of the PIN (UTF-8). A non-hex
     *  stored value is compared directly, for tolerance. */
    static boolean verifyPin(Context ctx, String pin) {
        String stored = prefs(ctx).getString(K_PIN_HASH, "");
        if (stored == null || stored.isEmpty() || pin == null) return false;
        if (stored.matches("[0-9a-fA-F]{64}")) {
            return stored.equalsIgnoreCase(sha256Hex(pin));
        }
        return stored.equals(pin);
    }

    static String sha256Hex(String s) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(s.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(digest.length * 2);
            for (byte b : digest) sb.append(String.format("%02x", b & 0xff));
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    // ------------------------------------------------------------------
    // What is blocked?
    // ------------------------------------------------------------------

    /**
     * Packages that must NEVER be blocked, in any mode: Youmy itself, the
     * system UI, the keyboard (needed for the PIN pad), permission dialogs,
     * and — the phone-mode promise — camera, dialer/telecom/in-call UI,
     * emergency and clock/alarm apps. Resolved dynamically per device plus
     * a known-package list for OEM variants.
     */
    private static Set<String> allowedCache;
    private static long allowedCacheAt;

    static synchronized Set<String> alwaysAllowed(Context ctx) {
        long now = System.currentTimeMillis();
        if (allowedCache != null && now - allowedCacheAt < 5 * 60_000L) {
            return allowedCache;
        }
        Set<String> allowed = new HashSet<>();
        allowed.add(ctx.getPackageName());
        allowed.add("android");
        allowed.add("com.android.systemui");
        allowed.add("com.android.permissioncontroller");
        allowed.add("com.google.android.permissioncontroller");
        allowed.add("com.android.packageinstaller");
        allowed.add("com.google.android.packageinstaller");
        // Dialer / telecom / in-call / emergency
        allowed.add("com.google.android.dialer");
        allowed.add("com.android.dialer");
        allowed.add("com.samsung.android.dialer");
        allowed.add("com.android.server.telecom");
        allowed.add("com.android.incallui");
        allowed.add("com.samsung.android.incallui");
        allowed.add("com.google.android.apps.emergency");
        allowed.add("com.android.emergency");
        allowed.add("com.samsung.android.emergency");
        // Camera
        allowed.add("com.android.camera");
        allowed.add("com.android.camera2");
        allowed.add("com.google.android.GoogleCamera");
        allowed.add("com.samsung.android.camera");
        allowed.add("com.sec.android.app.camera");
        allowed.add("com.miui.camera");
        allowed.add("com.oneplus.camera");
        allowed.add("com.oppo.camera");
        // Clock / alarms
        allowed.add("com.google.android.deskclock");
        allowed.add("com.android.deskclock");
        allowed.add("com.samsung.android.app.clockpackage");
        allowed.add("com.miui.clock");
        allowed.add("com.oneplus.deskclock");
        // Current keyboard
        try {
            String ime = Settings.Secure.getString(
                    ctx.getContentResolver(), Settings.Secure.DEFAULT_INPUT_METHOD);
            if (ime != null) {
                ComponentName cn = ComponentName.unflattenFromString(ime);
                if (cn != null) allowed.add(cn.getPackageName());
            }
        } catch (Exception ignored) {}
        // Whatever this device actually uses for dialling / camera / alarms
        addResolved(ctx, allowed, new Intent(Intent.ACTION_DIAL));
        addResolved(ctx, allowed, new Intent(Intent.ACTION_CALL_BUTTON));
        addResolved(ctx, allowed, new Intent(MediaStore.ACTION_IMAGE_CAPTURE));
        addResolved(ctx, allowed, new Intent(MediaStore.ACTION_VIDEO_CAPTURE));
        addResolved(ctx, allowed, new Intent(AlarmClock.ACTION_SHOW_ALARMS));
        addResolved(ctx, allowed, new Intent(AlarmClock.ACTION_SET_ALARM));
        allowedCache = allowed;
        allowedCacheAt = now;
        return allowed;
    }

    private static void addResolved(Context ctx, Set<String> out, Intent intent) {
        try {
            List<ResolveInfo> list = ctx.getPackageManager()
                    .queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY);
            for (ResolveInfo ri : list) {
                if (ri.activityInfo != null) out.add(ri.activityInfo.packageName);
            }
            ResolveInfo best = ctx.getPackageManager()
                    .resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY);
            if (best != null && best.activityInfo != null) {
                out.add(best.activityInfo.packageName);
            }
        } catch (Exception ignored) {}
    }

    /** Blocked by the running focus session (ignores daily limits). */
    static boolean isSessionBlocked(Context ctx, String pkg) {
        if (pkg == null || !isSessionActive(ctx)) return false;
        if (alwaysAllowed(ctx).contains(pkg)) return false;
        if (sessionExceptions(ctx).contains(pkg)) return false;
        if ("phone".equals(mode(ctx))) return true;
        return sessionPackages(ctx).contains(pkg);
    }

    /** Blocked by session OR by an exceeded daily limit. */
    static boolean isBlocked(Context ctx, String pkg) {
        return isSessionBlocked(ctx, pkg) || isLimitExceeded(ctx, pkg);
    }

    private static long lastLockLaunchAt;

    /** Brings the lock screen to the front (throttled against event storms). */
    static synchronized void launchLock(Context ctx, String limitPkg) {
        long now = System.currentTimeMillis();
        if (now - lastLockLaunchAt < 700) return;
        lastLockLaunchAt = now;
        Intent i = new Intent(ctx, FocusLockActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
                | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (limitPkg != null) i.putExtra(EXTRA_LIMIT_PKG, limitPkg);
        try {
            ctx.startActivity(i);
        } catch (Exception ignored) {}
    }

    // ------------------------------------------------------------------
    // Daily app limits (only ones Mohamed set himself)
    // ------------------------------------------------------------------

    /**
     * Accepts either [{"package":"com.x","minutes":60}, ...] (also "pkg" /
     * "limitMinutes") or {"com.x":60, ...}. Stored normalized as {pkg:min}.
     * An empty array/object clears all limits.
     */
    static boolean setDailyLimits(Context ctx, String json) {
        try {
            JSONObject normalized = new JSONObject();
            String trimmed = json == null ? "" : json.trim();
            if (trimmed.startsWith("[")) {
                JSONArray arr = new JSONArray(trimmed);
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject o = arr.optJSONObject(i);
                    if (o == null) continue;
                    String pkg = o.has("package") ? o.optString("package") : o.optString("pkg");
                    double minutes = o.has("minutes")
                            ? o.optDouble("minutes", 0)
                            : o.optDouble("limitMinutes", 0);
                    if (pkg != null && !pkg.isEmpty() && minutes > 0) {
                        normalized.put(pkg, minutes);
                    }
                }
            } else if (trimmed.startsWith("{")) {
                JSONObject o = new JSONObject(trimmed);
                Iterator<String> keys = o.keys();
                while (keys.hasNext()) {
                    String pkg = keys.next();
                    double minutes = o.optDouble(pkg, 0);
                    if (minutes > 0) normalized.put(pkg, minutes);
                }
            } else {
                return false;
            }
            prefs(ctx).edit().putString(K_LIMITS, normalized.toString()).apply();
            usageCacheAt = 0; // force fresh usage read
            scheduleLimitCheckAlarm(ctx);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    static Map<String, Double> dailyLimits(Context ctx) {
        Map<String, Double> out = new HashMap<>();
        try {
            JSONObject o = new JSONObject(prefs(ctx).getString(K_LIMITS, "{}"));
            Iterator<String> keys = o.keys();
            while (keys.hasNext()) {
                String pkg = keys.next();
                out.put(pkg, o.optDouble(pkg, 0));
            }
        } catch (Exception ignored) {}
        return out;
    }

    static String dailyLimitsJson(Context ctx) {
        return prefs(ctx).getString(K_LIMITS, "{}");
    }

    private static Map<String, Long> usageCache;
    private static long usageCacheAt;

    /** Today's foreground milliseconds per package (cached 30s). */
    static synchronized Map<String, Long> usageTodayMs(Context ctx) {
        long now = System.currentTimeMillis();
        if (usageCache != null && now - usageCacheAt < 30_000L) return usageCache;
        Map<String, Long> out = new HashMap<>();
        try {
            UsageStatsManager usm = (UsageStatsManager)
                    ctx.getSystemService(Context.USAGE_STATS_SERVICE);
            if (usm != null) {
                Calendar cal = Calendar.getInstance();
                cal.set(Calendar.HOUR_OF_DAY, 0);
                cal.set(Calendar.MINUTE, 0);
                cal.set(Calendar.SECOND, 0);
                cal.set(Calendar.MILLISECOND, 0);
                List<UsageStats> stats = usm.queryUsageStats(
                        UsageStatsManager.INTERVAL_DAILY, cal.getTimeInMillis(), now);
                if (stats != null) {
                    for (UsageStats s : stats) {
                        long fg = s.getTotalTimeInForeground();
                        if (fg <= 0) continue;
                        Long prev = out.get(s.getPackageName());
                        out.put(s.getPackageName(), (prev == null ? 0 : prev) + fg);
                    }
                }
            }
        } catch (Exception ignored) {}
        usageCache = out;
        usageCacheAt = now;
        return out;
    }

    static boolean isLimitExceeded(Context ctx, String pkg) {
        if (pkg == null) return false;
        if (alwaysAllowed(ctx).contains(pkg)) return false;
        Double limit = dailyLimits(ctx).get(pkg);
        if (limit == null || limit <= 0) return false;
        Long used = usageTodayMs(ctx).get(pkg);
        return used != null && used >= limit * 60_000d;
    }

    /** Best-effort current foreground package from usage events. */
    static String foregroundPackage(Context ctx) {
        try {
            UsageStatsManager usm = (UsageStatsManager)
                    ctx.getSystemService(Context.USAGE_STATS_SERVICE);
            if (usm == null) return null;
            long now = System.currentTimeMillis();
            UsageEvents events = usm.queryEvents(now - 3 * 60 * 60_000L, now);
            UsageEvents.Event e = new UsageEvents.Event();
            String fg = null;
            while (events.hasNextEvent()) {
                events.getNextEvent(e);
                // 1 == MOVE_TO_FOREGROUND (pre-29) / ACTIVITY_RESUMED (29+)
                if (e.getEventType() == 1) fg = e.getPackageName();
            }
            return fg;
        } catch (Exception ex) {
            return null;
        }
    }

    static String usageTodayJson(Context ctx) {
        try {
            JSONObject o = new JSONObject();
            for (Map.Entry<String, Long> e : usageTodayMs(ctx).entrySet()) {
                o.put(e.getKey(), Math.round(e.getValue() / 60_000d));
            }
            return o.toString();
        } catch (Exception e) {
            return "{}";
        }
    }

    // ------------------------------------------------------------------
    // Reminders: storage + alarms + notifications
    // ------------------------------------------------------------------

    static boolean canScheduleExact(Context ctx) {
        if (Build.VERSION.SDK_INT < 31) return true;
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        return am != null && am.canScheduleExactAlarms();
    }

    private static void scheduleAlarmAt(Context ctx, long epochMs, PendingIntent pi) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        long when = Math.max(epochMs, System.currentTimeMillis() + 500);
        try {
            if (canScheduleExact(ctx)) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, when, pi);
            } else {
                // No exact-alarm permission: still fire, possibly a few
                // minutes late under Doze. The web guide asks for the
                // permission; we never silently drop a reminder.
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, when, pi);
            }
        } catch (SecurityException se) {
            try {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, when, pi);
            } catch (Exception ignored) {}
        }
    }

    private static PendingIntent reminderPendingIntent(
            Context ctx, String action, String id, String title, String body) {
        Intent i = new Intent(ctx, NotificationReceiver.class);
        i.setAction(action);
        // Unique data URI per (action,id) so PendingIntents never collide.
        i.setData(Uri.parse("youmy://reminder/" + Uri.encode(action) + "/" + Uri.encode(id)));
        i.putExtra(EXTRA_ID, id);
        i.putExtra(EXTRA_TITLE, title);
        i.putExtra(EXTRA_BODY, body);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getBroadcast(ctx, (action + id).hashCode(), i, flags);
    }

    static void scheduleReminder(Context ctx, String id, String title, String body, long epochMs) {
        try {
            JSONObject all = new JSONObject(prefs(ctx).getString(K_SCHEDULED, "{}"));
            JSONObject one = new JSONObject();
            one.put("title", title == null ? "" : title);
            one.put("body", body == null ? "" : body);
            one.put("epoch", epochMs);
            all.put(id, one);
            prefs(ctx).edit().putString(K_SCHEDULED, all.toString()).apply();
        } catch (Exception ignored) {}
        scheduleAlarmAt(ctx, epochMs,
                reminderPendingIntent(ctx, ACTION_SHOW, id, title, body));
    }

    static void cancelReminder(Context ctx, String id) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am != null) {
            am.cancel(reminderPendingIntent(ctx, ACTION_SHOW, id, "", ""));
        }
        try {
            JSONObject all = new JSONObject(prefs(ctx).getString(K_SCHEDULED, "{}"));
            all.remove(id);
            prefs(ctx).edit().putString(K_SCHEDULED, all.toString()).apply();
        } catch (Exception ignored) {}
        NotificationManager nm = (NotificationManager)
                ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(notificationId(id));
    }

    static int notificationId(String id) {
        return 0x10000 + (id == null ? 0 : (id.hashCode() & 0x3FFFFF));
    }

    /** Re-arms every stored future reminder (boot / time change / update). */
    static void rescheduleAllReminders(Context ctx) {
        try {
            JSONObject all = new JSONObject(prefs(ctx).getString(K_SCHEDULED, "{}"));
            long now = System.currentTimeMillis();
            Iterator<String> keys = all.keys();
            while (keys.hasNext()) {
                String id = keys.next();
                JSONObject one = all.optJSONObject(id);
                if (one == null) continue;
                long epoch = one.optLong("epoch", 0);
                if (epoch > now) {
                    scheduleAlarmAt(ctx, epoch, reminderPendingIntent(ctx, ACTION_SHOW, id,
                            one.optString("title"), one.optString("body")));
                }
            }
        } catch (Exception ignored) {}
    }

    private static PendingIntent simpleAlarmPendingIntent(Context ctx, String action) {
        Intent i = new Intent(ctx, NotificationReceiver.class);
        i.setAction(action);
        i.setData(Uri.parse("youmy://alarm/" + Uri.encode(action)));
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getBroadcast(ctx, action.hashCode(), i, flags);
    }

    static void scheduleFocusEndAlarm(Context ctx, long endMs) {
        scheduleAlarmAt(ctx, endMs, simpleAlarmPendingIntent(ctx, ACTION_FOCUS_END));
    }

    static void cancelFocusEndAlarm(Context ctx) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am != null) am.cancel(simpleAlarmPendingIntent(ctx, ACTION_FOCUS_END));
    }

    /** Periodic daily-limit check; re-arms itself from the receiver. */
    static void scheduleLimitCheckAlarm(Context ctx) {
        if (dailyLimits(ctx).isEmpty()) return;
        scheduleAlarmAt(ctx, System.currentTimeMillis() + 15 * 60_000L,
                simpleAlarmPendingIntent(ctx, ACTION_LIMIT_CHECK));
    }

    static void ensureChannels(Context ctx) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = (NotificationManager)
                ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel reminders = new NotificationChannel(
                CHANNEL_REMINDERS,
                ctx.getString(R.string.channel_reminders),
                NotificationManager.IMPORTANCE_HIGH);
        reminders.enableVibration(true);
        nm.createNotificationChannel(reminders);
        NotificationChannel focus = new NotificationChannel(
                CHANNEL_FOCUS,
                ctx.getString(R.string.channel_focus),
                NotificationManager.IMPORTANCE_DEFAULT);
        nm.createNotificationChannel(focus);
    }

    static void postReminder(Context ctx, String id, String title, String body) {
        ensureChannels(ctx);
        Intent open = new Intent(ctx, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) piFlags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent contentPi = PendingIntent.getActivity(
                ctx, notificationId(id), open, piFlags);

        Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(ctx, CHANNEL_REMINDERS)
                : new Notification.Builder(ctx);
        b.setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(title == null || title.isEmpty()
                        ? ctx.getString(R.string.app_name) : title)
                .setContentText(body == null ? "" : body)
                .setStyle(new Notification.BigTextStyle().bigText(body == null ? "" : body))
                .setContentIntent(contentPi)
                .setAutoCancel(true)
                .setCategory(Notification.CATEGORY_REMINDER)
                .setPriority(Notification.PRIORITY_HIGH)
                .setDefaults(Notification.DEFAULT_ALL)
                .addAction(0, ctx.getString(R.string.action_done),
                        reminderPendingIntent(ctx, ACTION_DONE, id, title, body))
                .addAction(0, ctx.getString(R.string.action_snooze_hour),
                        reminderPendingIntent(ctx, ACTION_SNOOZE_HOUR, id, title, body))
                .addAction(0, ctx.getString(R.string.action_snooze_tomorrow),
                        reminderPendingIntent(ctx, ACTION_SNOOZE_TOMORROW, id, title, body));

        NotificationManager nm = (NotificationManager)
                ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            try {
                nm.notify(notificationId(id), b.build());
            } catch (SecurityException ignored) {
                // POST_NOTIFICATIONS not granted (Android 13+): nothing to do
                // here; MainActivity requests it and the guide explains it.
            }
        }
    }

    static void postFocusFinished(Context ctx) {
        ensureChannels(ctx);
        Intent open = new Intent(ctx, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) piFlags |= PendingIntent.FLAG_IMMUTABLE;
        Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(ctx, CHANNEL_FOCUS)
                : new Notification.Builder(ctx);
        b.setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(ctx.getString(R.string.focus_finished))
                .setContentText(ctx.getString(R.string.focus_finished_body))
                .setContentIntent(PendingIntent.getActivity(
                        ctx, FOCUS_FINISHED_NOTIF_ID, open, piFlags))
                .setAutoCancel(true)
                .setDefaults(Notification.DEFAULT_ALL);
        NotificationManager nm = (NotificationManager)
                ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            try {
                nm.notify(FOCUS_FINISHED_NOTIF_ID, b.build());
            } catch (SecurityException ignored) {}
        }
    }

    // ------------------------------------------------------------------
    // Pending notification actions (web core polls getPendingActions)
    // ------------------------------------------------------------------

    static synchronized void addPendingAction(
            Context ctx, String id, String action, long newEpochMs) {
        try {
            JSONArray arr = new JSONArray(prefs(ctx).getString(K_PENDING, "[]"));
            JSONObject o = new JSONObject();
            o.put("id", id);
            o.put("action", action); // "done" | "snooze_hour" | "snooze_tomorrow"
            o.put("at", System.currentTimeMillis());
            if (newEpochMs > 0) o.put("newEpochMs", newEpochMs);
            arr.put(o);
            prefs(ctx).edit().putString(K_PENDING, arr.toString()).apply();
        } catch (Exception ignored) {}
    }

    static synchronized String getAndClearPendingActions(Context ctx) {
        String json = prefs(ctx).getString(K_PENDING, "[]");
        prefs(ctx).edit().putString(K_PENDING, "[]").apply();
        return json == null ? "[]" : json;
    }

    // ------------------------------------------------------------------
    // Small helpers
    // ------------------------------------------------------------------

    private static JSONArray arrayOrEmpty(JSONArray arr) {
        return arr == null ? new JSONArray() : arr;
    }

    private static Set<String> jsonArrayToSet(String json) {
        Set<String> out = new HashSet<>();
        try {
            JSONArray arr = new JSONArray(json == null ? "[]" : json);
            for (int i = 0; i < arr.length(); i++) {
                String s = arr.optString(i, "");
                if (!s.isEmpty()) out.add(s);
            }
        } catch (Exception ignored) {}
        return out;
    }

    static String appLabel(Context ctx, String pkg) {
        try {
            PackageManager pm = ctx.getPackageManager();
            return pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString();
        } catch (Exception e) {
            return pkg;
        }
    }
}
