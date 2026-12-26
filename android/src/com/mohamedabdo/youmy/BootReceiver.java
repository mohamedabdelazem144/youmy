package com.mohamedabdo.youmy;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Alarms do not survive a reboot (or an app update / clock change), so
 * re-arm every stored future reminder. Also clears any focus-lock
 * state left over from a pre-1.3.0 build.
 */
public class BootReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        ReminderState.cleanupLegacyLockState(context);
        ReminderState.ensureChannels(context);
        ReminderState.rescheduleAllReminders(context);
    }
}
