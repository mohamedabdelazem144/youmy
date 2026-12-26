package com.mohamedabdo.youmy;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Iterator;

/**
 * Reminders/alarms only (v1.3.0: focus-lock, daily limits and usage
 * tracking were removed so the APK needs no sensitive permissions).
 * Scheduled reminders and pending notification actions live in
 * SharedPreferences so they survive process death; alarms are
 * (re)armed from here and from BootReceiver.
 *
 * Two scheduling forms share this storage:
 *  - legacy scheduleReminder(): the original three Arabic buttons
 *    (done / snooze_hour / snooze_tomorrow pending-action names).
 *  - scheduleReminderEx(): caller-supplied buttons
 *    [{id,label,action}] with action in
 *    done|snooze60|snoozeTomorrow|custom, an optional alarm style,
 *    and an openPage that tapping the notification (or a custom
 *    button) hands back to the web core via getPendingActions().
 */
final class ReminderState {

    static final String ACTION_SHOW = "com.mohamedabdo.youmy.SHOW_REMINDER";
    static final String ACTION_BUTTON = "com.mohamedabdo.youmy.NOTIFICATION_ACTION";
    // Legacy button actions from pre-1.3.0 notifications still on screen.
    static final String ACTION_DONE = "com.mohamedabdo.youmy.ACTION_DONE";
    static final String ACTION_SNOOZE_HOUR = "com.mohamedabdo.youmy.ACTION_SNOOZE_HOUR";
    static final String ACTION_SNOOZE_TOMORROW = "com.mohamedabdo.youmy.ACTION_SNOOZE_TOMORROW";

    static final String EXTRA_ID = "id";
    static final String EXTRA_TITLE = "title";
    static final String EXTRA_BODY = "body";
    static final String EXTRA_ACTIONS = "actions_json";
    static final String EXTRA_ALARM = "alarm";
    static final String EXTRA_OPEN_PAGE = "open_page";
    static final String EXTRA_LEGACY = "legacy";
    static final String EXTRA_ACTION_TYPE = "action_type";
    static final String EXTRA_ACTION_ID = "action_id";
    // Extras on the MainActivity intent a notification tap/custom button sends.
    static final String EXTRA_PENDING_ACTION = "youmy_pending_action";
    static final String EXTRA_TASK_ID = "youmy_task_id";

    static final String CHANNEL_REMINDERS = "youmy_reminders";
    static final String CHANNEL_ALARM = "youmy_alarm";
    private static final String OLD_CHANNEL_FOCUS = "youmy_focus";

    private static final String PREFS = "youmy_native";
    private static final String K_SCHEDULED = "scheduled";       // JSON {id:{...}}
    private static final String K_PENDING = "pending_actions";   // JSON array

    private ReminderState() {}

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /**
     * One-time cleanup after upgrading from a focus-lock build: drop the
     * stored session/limits, cancel their alarms, delete their channel.
     * Cheap and idempotent, so it runs on every start/boot.
     */
    static void cleanupLegacyLockState(Context ctx) {
        try {
            SharedPreferences p = prefs(ctx);
            if (p.contains("focus_active") || p.contains("daily_limits")) {
                p.edit()
                        .remove("focus_active").remove("focus_mode")
                        .remove("focus_packages").remove("focus_exceptions")
                        .remove("focus_start_ms").remove("focus_end_ms")
                        .remove("focus_strict").remove("focus_pin_hash")
                        .remove("daily_limits")
                        .apply();
            }
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            if (am != null) {
                am.cancel(legacyAlarmPendingIntent(ctx, "com.mohamedabdo.youmy.FOCUS_END"));
                am.cancel(legacyAlarmPendingIntent(ctx, "com.mohamedabdo.youmy.LIMIT_CHECK"));
            }
            NotificationManager nm = (NotificationManager)
                    ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.deleteNotificationChannel(OLD_CHANNEL_FOCUS);
        } catch (Exception ignored) {}
    }

    private static PendingIntent legacyAlarmPendingIntent(Context ctx, String action) {
        Intent i = new Intent(ctx, NotificationReceiver.class);
        i.setAction(action);
        i.setData(Uri.parse("youmy://alarm/" + Uri.encode(action)));
        return PendingIntent.getBroadcast(ctx, action.hashCode(), i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    // ------------------------------------------------------------------
    // Scheduling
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
                // minutes late under Doze. Never silently drop a reminder.
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, when, pi);
            }
        } catch (SecurityException se) {
            try {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, when, pi);
            } catch (Exception ignored) {}
        }
    }

    /** Legacy form: default buttons, normal reminder style, no page. */
    static void scheduleReminder(Context ctx, String id, String title,
                                 String body, long epochMs) {
        JSONObject one = baseConfig(title, body, epochMs);
        try {
            one.put("legacy", true);
            one.put("alarm", false);
            one.put("openPage", "");
            one.put("actions", new JSONArray());
        } catch (Exception ignored) {}
        storeAndArm(ctx, id, one);
    }

    /**
     * Extended form. actionsJson: [{id,label,action}, ...] with action
     * in done|snooze60|snoozeTomorrow|custom (max 3 buttons are shown,
     * an Android limit; an empty array means no buttons). Returns false
     * without scheduling if actionsJson is not a valid JSON array.
     */
    static boolean scheduleReminderEx(Context ctx, String id, String title,
                                      String body, long epochMs,
                                      String actionsJson, boolean alarm,
                                      String openPage) {
        JSONArray actions = normalizeActions(actionsJson);
        if (actions == null) return false;
        JSONObject one = baseConfig(title, body, epochMs);
        try {
            one.put("legacy", false);
            one.put("alarm", alarm);
            one.put("openPage", openPage == null ? "" : openPage);
            one.put("actions", actions);
        } catch (Exception ignored) {}
        storeAndArm(ctx, id, one);
        return true;
    }

    private static JSONObject baseConfig(String title, String body, long epochMs) {
        JSONObject one = new JSONObject();
        try {
            one.put("title", title == null ? "" : title);
            one.put("body", body == null ? "" : body);
            one.put("epoch", epochMs);
        } catch (Exception ignored) {}
        return one;
    }

    /** Normalized [{id,label,action}] or null if the JSON is invalid. */
    private static JSONArray normalizeActions(String actionsJson) {
        if (actionsJson == null || actionsJson.trim().isEmpty()) {
            return new JSONArray();
        }
        try {
            JSONArray in = new JSONArray(actionsJson);
            JSONArray out = new JSONArray();
            for (int i = 0; i < in.length() && out.length() < 3; i++) {
                JSONObject a = in.optJSONObject(i);
                if (a == null) continue;
                String type = a.optString("action", "").trim();
                if (!"done".equals(type) && !"snooze60".equals(type)
                        && !"snoozeTomorrow".equals(type)
                        && !"custom".equals(type)) {
                    continue;
                }
                String label = a.optString("label", "").trim();
                if (label.isEmpty()) label = defaultLabel(type);
                String actionId = a.optString("id", "").trim();
                if (actionId.isEmpty()) actionId = type + "_" + i;
                JSONObject o = new JSONObject();
                o.put("id", actionId);
                o.put("label", label);
                o.put("action", type);
                out.put(o);
            }
            return out;
        } catch (Exception e) {
            return null;
        }
    }

    private static String defaultLabel(String type) {
        if ("done".equals(type)) return "خلصت";
        if ("snooze60".equals(type)) return "أجّلني ساعة";
        if ("snoozeTomorrow".equals(type)) return "أجّلني لبكره";
        return "فتح";
    }

    private static synchronized void storeAndArm(Context ctx, String id, JSONObject one) {
        try {
            JSONObject all = new JSONObject(prefs(ctx).getString(K_SCHEDULED, "{}"));
            all.put(id, one);
            prefs(ctx).edit().putString(K_SCHEDULED, all.toString()).apply();
        } catch (Exception ignored) {}
        arm(ctx, id, one);
    }

    private static void arm(Context ctx, String id, JSONObject one) {
        scheduleAlarmAt(ctx, one.optLong("epoch", 0),
                reminderPendingIntent(ctx, ACTION_SHOW, id, one, null, null));
    }

    /**
     * Moves an existing reminder to a new time, keeping its buttons /
     * alarm style / page (snooze). Falls back to the notification's
     * extras if nothing is stored (e.g. posted by an older build).
     */
    static synchronized void rescheduleReminder(Context ctx, String id,
                                                long whenMs, Intent extras) {
        JSONObject one = storedConfig(ctx, id);
        if (one == null) {
            one = configFromExtras(extras);
        }
        try {
            one.put("epoch", whenMs);
        } catch (Exception ignored) {}
        storeAndArm(ctx, id, one);
    }

    private static JSONObject storedConfig(Context ctx, String id) {
        try {
            JSONObject all = new JSONObject(prefs(ctx).getString(K_SCHEDULED, "{}"));
            return all.optJSONObject(id);
        } catch (Exception e) {
            return null;
        }
    }

    private static JSONObject configFromExtras(Intent intent) {
        JSONObject one = baseConfig(
                intent == null ? "" : intent.getStringExtra(EXTRA_TITLE),
                intent == null ? "" : intent.getStringExtra(EXTRA_BODY), 0);
        try {
            boolean legacy = intent == null || intent.getBooleanExtra(EXTRA_LEGACY, true);
            one.put("legacy", legacy);
            one.put("alarm", intent != null && intent.getBooleanExtra(EXTRA_ALARM, false));
            String page = intent == null ? null : intent.getStringExtra(EXTRA_OPEN_PAGE);
            one.put("openPage", page == null ? "" : page);
            JSONArray actions = normalizeActions(
                    intent == null ? null : intent.getStringExtra(EXTRA_ACTIONS));
            one.put("actions", actions == null ? new JSONArray() : actions);
        } catch (Exception ignored) {}
        return one;
    }

    static synchronized void cancelReminder(Context ctx, String id) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am != null) {
            am.cancel(reminderPendingIntent(ctx, ACTION_SHOW, id, new JSONObject(), null, null));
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
                if (one != null && one.optLong("epoch", 0) > now) {
                    arm(ctx, id, one);
                }
            }
        } catch (Exception ignored) {}
    }

    // ------------------------------------------------------------------
    // Notification posting
    // ------------------------------------------------------------------

    static void ensureChannels(Context ctx) {
        NotificationManager nm = (NotificationManager)
                ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel reminders = new NotificationChannel(
                CHANNEL_REMINDERS,
                ctx.getString(R.string.channel_reminders),
                NotificationManager.IMPORTANCE_HIGH);
        reminders.enableVibration(true);
        nm.createNotificationChannel(reminders);

        // Alarm style: high importance + the system alarm sound on the
        // alarm audio stream + a long vibration pattern. Deliberately
        // NO full-screen intent: that needs the sensitive
        // USE_FULL_SCREEN_INTENT permission (restricted on Android 14+),
        // which v1.3.0 avoids. This is a loud heads-up notification,
        // not a ringing alarm-clock screen.
        NotificationChannel alarm = new NotificationChannel(
                CHANNEL_ALARM,
                ctx.getString(R.string.channel_alarm),
                NotificationManager.IMPORTANCE_HIGH);
        alarm.enableVibration(true);
        alarm.setVibrationPattern(new long[]{0, 600, 250, 600, 250, 900});
        Uri alarmSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
        if (alarmSound == null) {
            alarmSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        }
        if (alarmSound != null) {
            alarm.setSound(alarmSound, new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build());
        }
        nm.createNotificationChannel(alarm);
    }

    /** Posts the reminder for id; stored config wins over intent extras. */
    static void postReminder(Context ctx, String id, Intent extras) {
        ensureChannels(ctx);
        JSONObject one = storedConfig(ctx, id);
        if (one == null) one = configFromExtras(extras);
        String title = one.optString("title");
        String body = one.optString("body");
        boolean legacy = one.optBoolean("legacy", true);
        boolean alarm = one.optBoolean("alarm", false);
        String openPage = one.optString("openPage", "");

        Notification.Builder b = new Notification.Builder(
                ctx, alarm ? CHANNEL_ALARM : CHANNEL_REMINDERS);
        b.setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(title.isEmpty() ? ctx.getString(R.string.app_name) : title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setContentIntent(openAppPendingIntent(ctx, id, "open", null, openPage))
                .setAutoCancel(true)
                .setCategory(alarm ? Notification.CATEGORY_ALARM
                        : Notification.CATEGORY_REMINDER)
                .setPriority(alarm ? Notification.PRIORITY_MAX
                        : Notification.PRIORITY_HIGH)
                .setVisibility(Notification.VISIBILITY_PUBLIC);
        if (alarm) {
            Uri alarmSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
            if (alarmSound != null) {
                b.setSound(alarmSound, new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build());
            }
            b.setVibrate(new long[]{0, 600, 250, 600, 250, 900});
        } else {
            b.setDefaults(Notification.DEFAULT_ALL);
        }

        if (legacy) {
            b.addAction(0, ctx.getString(R.string.action_done),
                    buttonPendingIntent(ctx, id, one, "done", "done"));
            b.addAction(0, ctx.getString(R.string.action_snooze_hour),
                    buttonPendingIntent(ctx, id, one, "snooze60", "snooze_hour"));
            b.addAction(0, ctx.getString(R.string.action_snooze_tomorrow),
                    buttonPendingIntent(ctx, id, one, "snoozeTomorrow", "snooze_tomorrow"));
        } else {
            JSONArray actions = one.optJSONArray("actions");
            if (actions != null) {
                for (int i = 0; i < actions.length() && i < 3; i++) {
                    JSONObject a = actions.optJSONObject(i);
                    if (a == null) continue;
                    String type = a.optString("action");
                    String actionId = a.optString("id", type);
                    String label = a.optString("label", defaultLabel(type));
                    if ("custom".equals(type)) {
                        // Custom buttons open the app (with the page) so
                        // the web core can act on them immediately; the
                        // tap is recorded as a pending action by
                        // MainActivity. A broadcast could not reliably
                        // start the activity from the background.
                        b.addAction(0, label, openAppPendingIntent(
                                ctx, id, "custom", actionId, openPage));
                    } else {
                        b.addAction(0, label,
                                buttonPendingIntent(ctx, id, one, type, actionId));
                    }
                }
            }
        }

        NotificationManager nm = (NotificationManager)
                ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            try {
                nm.notify(notificationId(id), b.build());
            } catch (SecurityException ignored) {
                // POST_NOTIFICATIONS not granted (Android 13+): nothing to
                // do here; MainActivity requests it.
            }
        }
    }

    private static PendingIntent buttonPendingIntent(
            Context ctx, String id, JSONObject one, String type, String actionId) {
        return reminderPendingIntent(ctx, ACTION_BUTTON, id, one, type, actionId);
    }

    private static PendingIntent reminderPendingIntent(
            Context ctx, String action, String id, JSONObject one,
            String actionType, String actionId) {
        Intent i = new Intent(ctx, NotificationReceiver.class);
        i.setAction(action);
        // Unique data URI per (action,id,button) so PendingIntents
        // never collide with each other.
        i.setData(Uri.parse("youmy://reminder/" + Uri.encode(action) + "/"
                + Uri.encode(id) + "/"
                + Uri.encode(actionId == null ? "" : actionId)));
        i.putExtra(EXTRA_ID, id);
        i.putExtra(EXTRA_TITLE, one.optString("title"));
        i.putExtra(EXTRA_BODY, one.optString("body"));
        i.putExtra(EXTRA_LEGACY, one.optBoolean("legacy", true));
        i.putExtra(EXTRA_ALARM, one.optBoolean("alarm", false));
        i.putExtra(EXTRA_OPEN_PAGE, one.optString("openPage", ""));
        JSONArray actions = one.optJSONArray("actions");
        i.putExtra(EXTRA_ACTIONS, actions == null ? "[]" : actions.toString());
        if (actionType != null) i.putExtra(EXTRA_ACTION_TYPE, actionType);
        if (actionId != null) i.putExtra(EXTRA_ACTION_ID, actionId);
        return PendingIntent.getBroadcast(ctx,
                (action + id + (actionId == null ? "" : actionId)).hashCode(), i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /**
     * Opens MainActivity carrying the page to show. MainActivity turns
     * this into a pending action for the web core (action "open" for a
     * plain tap, "custom" for a custom button).
     */
    private static PendingIntent openAppPendingIntent(
            Context ctx, String id, String pendingAction,
            String actionId, String openPage) {
        Intent open = new Intent(ctx, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
                | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        open.setData(Uri.parse("youmy://open/" + Uri.encode(id) + "/"
                + Uri.encode(pendingAction) + "/"
                + Uri.encode(actionId == null ? "" : actionId)));
        open.putExtra(EXTRA_PENDING_ACTION, pendingAction);
        open.putExtra(EXTRA_TASK_ID, id);
        open.putExtra(EXTRA_OPEN_PAGE, openPage == null ? "" : openPage);
        if (actionId != null) open.putExtra(EXTRA_ACTION_ID, actionId);
        return PendingIntent.getActivity(ctx,
                ("open" + id + pendingAction
                        + (actionId == null ? "" : actionId)).hashCode(), open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    // ------------------------------------------------------------------
    // Pending notification actions (web core polls getPendingActions)
    // ------------------------------------------------------------------

    /**
     * Records one action for the web core. JSON fields: id + taskId
     * (same value; id is the legacy name), action, at, and when known
     * actionId (the button's id), page + openPage (same value), and
     * newEpochMs for snoozes.
     */
    static synchronized void addPendingAction(
            Context ctx, String id, String action, String actionId,
            String page, long newEpochMs) {
        try {
            JSONArray arr = new JSONArray(prefs(ctx).getString(K_PENDING, "[]"));
            JSONObject o = new JSONObject();
            o.put("id", id);
            o.put("taskId", id);
            o.put("action", action);
            o.put("at", System.currentTimeMillis());
            if (actionId != null && !actionId.isEmpty()) o.put("actionId", actionId);
            if (page != null && !page.isEmpty()) {
                o.put("page", page);
                o.put("openPage", page);
            }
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
}
