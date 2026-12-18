package com.mohamedabdo.youmy;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import java.util.Calendar;

/**
 * Handles every alarm Youmy sets: showing a reminder, its action buttons
 * («خلصت» / «أجّلني ساعة» / «أجّلني لبكره»), focus-session end, and the
 * periodic daily-limit check.
 */
public class NotificationReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        String action = intent.getAction();
        String id = intent.getStringExtra(FocusState.EXTRA_ID);
        String title = intent.getStringExtra(FocusState.EXTRA_TITLE);
        String body = intent.getStringExtra(FocusState.EXTRA_BODY);

        switch (action) {
            case FocusState.ACTION_SHOW:
                if (id != null) {
                    FocusState.postReminder(context, id, title, body);
                }
                break;

            case FocusState.ACTION_DONE:
                if (id != null) {
                    dismiss(context, id);
                    FocusState.cancelReminder(context, id);
                    FocusState.addPendingAction(context, id, "done", 0);
                }
                break;

            case FocusState.ACTION_SNOOZE_HOUR: {
                if (id != null) {
                    dismiss(context, id);
                    long when = System.currentTimeMillis() + 60 * 60_000L;
                    FocusState.scheduleReminder(context, id, title, body, when);
                    FocusState.addPendingAction(context, id, "snooze_hour", when);
                }
                break;
            }

            case FocusState.ACTION_SNOOZE_TOMORROW: {
                if (id != null) {
                    dismiss(context, id);
                    Calendar cal = Calendar.getInstance();
                    cal.add(Calendar.DAY_OF_YEAR, 1); // same time tomorrow
                    long when = cal.getTimeInMillis();
                    FocusState.scheduleReminder(context, id, title, body, when);
                    FocusState.addPendingAction(context, id, "snooze_tomorrow", when);
                }
                break;
            }

            case FocusState.ACTION_FOCUS_END:
                if (FocusState.isSessionActive(context)) {
                    // Alarm fired a hair early (inexact fallback): re-arm.
                    FocusState.scheduleFocusEndAlarm(
                            context, FocusState.sessionEndMs(context));
                } else {
                    FocusState.clearSession(context);
                    FocusState.postFocusFinished(context);
                }
                break;

            case FocusState.ACTION_LIMIT_CHECK: {
                FocusState.scheduleLimitCheckAlarm(context); // keep the chain
                String fg = FocusState.foregroundPackage(context);
                if (fg != null && FocusState.isLimitExceeded(context, fg)
                        && !FocusState.isSessionBlocked(context, fg)) {
                    FocusState.launchLock(context, fg);
                }
                break;
            }

            default:
                break;
        }
    }

    private void dismiss(Context context, String id) {
        NotificationManager nm = (NotificationManager)
                context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(FocusState.notificationId(id));
    }
}
