package com.mohamedabdo.youmy;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Alarms do not survive a reboot (or an app update / clock change), so
 * re-arm everything from stored state: reminders, the focus-session end,
 * and the daily-limit check chain. An already-expired session is cleared.
 */
public class BootReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        FocusState.ensureChannels(context);
        FocusState.rescheduleAllReminders(context);
        if (FocusState.isSessionActive(context)) {
            FocusState.scheduleFocusEndAlarm(context, FocusState.sessionEndMs(context));
        } else {
            FocusState.clearSession(context);
        }
        FocusState.scheduleLimitCheckAlarm(context);
    }
}
