package com.mohamedabdo.youmy;

import android.accessibilityservice.AccessibilityService;
import android.view.accessibility.AccessibilityEvent;

/**
 * Focus enforcement. Watches only window-state changes (which app came to
 * the front) — canRetrieveWindowContent=false, so it never reads screen
 * content. If the foreground app is blocked by the running focus session
 * or by an exceeded daily limit Mohamed set, the lock screen is brought
 * to the front immediately. Camera, calls, alarms, the keyboard and
 * Youmy itself are always allowed (see FocusState.alwaysAllowed).
 */
public class FocusAccessibilityService extends AccessibilityService {

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event == null
                || event.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
            return;
        }
        CharSequence pkgCs = event.getPackageName();
        if (pkgCs == null) return;
        String pkg = pkgCs.toString();
        if (pkg.equals(getPackageName())) return;

        // Session expiry is checked on every event (isSessionActive clears
        // an expired session), so enforcement stops the moment time is up
        // even if the end alarm was delayed.
        if (FocusState.isSessionBlocked(this, pkg)) {
            FocusState.launchLock(this, null);
        } else if (FocusState.isLimitExceeded(this, pkg)) {
            FocusState.launchLock(this, pkg);
        }
    }

    @Override
    public void onInterrupt() {
        // Nothing to interrupt: we only react to window changes.
    }
}
