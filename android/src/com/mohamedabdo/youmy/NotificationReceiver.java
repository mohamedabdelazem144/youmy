package com.mohamedabdo.youmy;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import java.util.Calendar;

/**
 * Handles reminder alarms and their action buttons. Button types:
 * done (cancel + record), snooze60 (re-arm in an hour), snoozeTomorrow
 * (re-arm same time tomorrow). Custom buttons and plain taps open
 * MainActivity instead (see ReminderState.openAppPendingIntent).
 * Legacy pre-1.3.0 button actions are still understood so a
 * notification posted by the old build keeps working after update;
 * their pending-action names stay snooze_hour / snooze_tomorrow.
 */
public class NotificationReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        String action = intent.getAction();
        String id = intent.getStringExtra(ReminderState.EXTRA_ID);
        if (id == null) return;
        String page = intent.getStringExtra(ReminderState.EXTRA_OPEN_PAGE);
        boolean legacy = intent.getBooleanExtra(ReminderState.EXTRA_LEGACY, true);

        if (ReminderState.ACTION_SHOW.equals(action)) {
            ReminderState.postReminder(context, id, intent);
            return;
        }

        String type = null;
        String actionId = intent.getStringExtra(ReminderState.EXTRA_ACTION_ID);
        if (ReminderState.ACTION_BUTTON.equals(action)) {
            type = intent.getStringExtra(ReminderState.EXTRA_ACTION_TYPE);
        } else if (ReminderState.ACTION_DONE.equals(action)) {
            type = "done";
            legacy = true;
        } else if (ReminderState.ACTION_SNOOZE_HOUR.equals(action)) {
            type = "snooze60";
            legacy = true;
        } else if (ReminderState.ACTION_SNOOZE_TOMORROW.equals(action)) {
            type = "snoozeTomorrow";
            legacy = true;
        }
        if (type == null) return;

        dismiss(context, id);
        if ("done".equals(type)) {
            ReminderState.cancelReminder(context, id);
            ReminderState.addPendingAction(context, id, "done", actionId, page, 0);
        } else if ("snooze60".equals(type)) {
            long when = System.currentTimeMillis() + 60 * 60_000L;
            ReminderState.rescheduleReminder(context, id, when, intent);
            ReminderState.addPendingAction(context, id,
                    legacy ? "snooze_hour" : "snooze60", actionId, page, when);
        } else if ("snoozeTomorrow".equals(type)) {
            Calendar cal = Calendar.getInstance();
            cal.add(Calendar.DAY_OF_YEAR, 1); // same time tomorrow
            long when = cal.getTimeInMillis();
            ReminderState.rescheduleReminder(context, id, when, intent);
            ReminderState.addPendingAction(context, id,
                    legacy ? "snooze_tomorrow" : "snoozeTomorrow",
                    actionId, page, when);
        }
        // "custom" never arrives here: it opens MainActivity directly.
    }

    private void dismiss(Context context, String id) {
        NotificationManager nm = (NotificationManager)
                context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(ReminderState.notificationId(id));
    }
}
