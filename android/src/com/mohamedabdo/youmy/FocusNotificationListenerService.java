package com.mohamedabdo.youmy;

import android.app.Notification;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

/**
 * During a focus session, silences notifications from blocked apps by
 * cancelling them as they arrive. Calls, alarms, ongoing notifications
 * and always-allowed apps (camera/dialer/clock/Youmy…) are never touched,
 * and nothing is cancelled outside a session Mohamed started himself.
 */
public class FocusNotificationListenerService extends NotificationListenerService {

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        if (sbn == null) return;
        String pkg = sbn.getPackageName();
        if (pkg == null || pkg.equals(getPackageName())) return;
        if (!FocusState.isSessionActive(this)) return;
        if (!FocusState.isSessionBlocked(this, pkg)) return;

        Notification n = sbn.getNotification();
        if (n != null) {
            if (Notification.CATEGORY_CALL.equals(n.category)
                    || Notification.CATEGORY_ALARM.equals(n.category)) {
                return; // never silence calls or alarms
            }
            if ((n.flags & Notification.FLAG_ONGOING_EVENT) != 0) {
                return; // ongoing (call in progress, navigation, music…)
            }
        }
        try {
            cancelNotification(sbn.getKey());
        } catch (Exception ignored) {}
    }
}
