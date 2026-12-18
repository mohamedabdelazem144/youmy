package com.mohamedabdo.youmy;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.util.Calendar;
import java.util.Locale;
import java.util.Set;

/**
 * The native lock screen shown over blocked apps. Two flavours:
 *  - focus session: countdown to session end; strict = no exit at all,
 *    PIN mode = PIN pad to end early; camera + calls (+ chosen
 *    exceptions) stay reachable from here.
 *  - daily limit: explains the app is done for today, countdown to
 *    midnight, button back to the home screen.
 * Built programmatically (no layout XML) to keep the manual build simple.
 */
public class FocusLockActivity extends Activity {

    private static final int BG = Color.rgb(11, 16, 38);
    private static final int CARD = Color.rgb(19, 26, 56);
    private static final int NEON = Color.rgb(34, 230, 200);
    private static final int VIOLET = Color.rgb(124, 92, 255);
    private static final int TEXT = Color.rgb(240, 244, 255);
    private static final int MUTED = Color.rgb(160, 170, 205);

    private final Handler handler = new Handler(Looper.getMainLooper());
    private TextView countdownView;
    private String limitPkg; // non-null => daily-limit screen
    private boolean finishedByExpiry;

    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            if (updateCountdown()) {
                handler.postDelayed(this, 250);
            }
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        }
        limitPkg = getIntent() != null
                ? getIntent().getStringExtra(FocusState.EXTRA_LIMIT_PKG) : null;
        buildUi();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String newLimit = intent != null
                ? intent.getStringExtra(FocusState.EXTRA_LIMIT_PKG) : null;
        // A running session always wins over the daily-limit screen.
        if (FocusState.isSessionActive(this)) newLimit = null;
        if ((newLimit == null) != (limitPkg == null)
                || (newLimit != null && !newLimit.equals(limitPkg))) {
            limitPkg = newLimit;
            buildUi();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        handler.removeCallbacks(tick);
        handler.post(tick);
    }

    @Override
    protected void onPause() {
        handler.removeCallbacks(tick);
        super.onPause();
    }

    @Override
    public void onBackPressed() {
        // No back-door out of the lock screen. Home still works; opening a
        // blocked app brings this screen straight back (accessibility).
    }

    /** @return true to keep ticking. */
    private boolean updateCountdown() {
        if (limitPkg != null && !FocusState.isSessionActive(this)) {
            if (!FocusState.isLimitExceeded(this, limitPkg)) {
                finish(); // past midnight / limit removed
                return false;
            }
            Calendar cal = Calendar.getInstance();
            cal.add(Calendar.DAY_OF_YEAR, 1);
            cal.set(Calendar.HOUR_OF_DAY, 0);
            cal.set(Calendar.MINUTE, 0);
            cal.set(Calendar.SECOND, 0);
            cal.set(Calendar.MILLISECOND, 0);
            setCountdown(cal.getTimeInMillis() - System.currentTimeMillis());
            return true;
        }
        if (!FocusState.isSessionActive(this)) {
            if (!finishedByExpiry) {
                finishedByExpiry = true;
                Toast.makeText(this, R.string.focus_finished, Toast.LENGTH_LONG).show();
            }
            finish();
            return false;
        }
        setCountdown(FocusState.sessionEndMs(this) - System.currentTimeMillis());
        return true;
    }

    private void setCountdown(long remainingMs) {
        if (countdownView == null) return;
        long s = Math.max(0, remainingMs / 1000);
        long h = s / 3600, m = (s % 3600) / 60, sec = s % 60;
        countdownView.setText(h > 0
                ? String.format(Locale.US, "%d:%02d:%02d", h, m, sec)
                : String.format(Locale.US, "%02d:%02d", m, sec));
    }

    // ------------------------------------------------------------------
    // UI
    // ------------------------------------------------------------------

    private void buildUi() {
        boolean session = FocusState.isSessionActive(this);
        if (session) limitPkg = null;

        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(BG);
        scroll.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER_HORIZONTAL);
        int pad = dp(28);
        root.setPadding(pad, dp(56), pad, dp(40));
        scroll.addView(root, new ScrollView.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT));

        root.addView(text("🌙", 54, NEON, true));
        root.addView(text(getString(limitPkg != null
                        ? R.string.limit_title : R.string.focus_title),
                30, TEXT, true));

        countdownView = text("--:--", 64, NEON, true);
        countdownView.setTypeface(Typeface.MONOSPACE, Typeface.BOLD);
        root.addView(countdownView);
        root.addView(text(getString(R.string.focus_remaining), 15, MUTED, false));

        if (limitPkg != null) {
            root.addView(text(getString(R.string.limit_body,
                    FocusState.appLabel(this, limitPkg)), 17, TEXT, false));
            Button home = button(getString(R.string.limit_home), true);
            home.setOnClickListener(new View.OnClickListener() {
                @Override public void onClick(View v) { goHome(); }
            });
            root.addView(home);
        } else {
            root.addView(text(getString(R.string.focus_allowed_note), 15, MUTED, false));

            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setGravity(Gravity.CENTER);
            Button camera = button(getString(R.string.focus_open_camera), false);
            camera.setOnClickListener(new View.OnClickListener() {
                @Override public void onClick(View v) { openCamera(); }
            });
            Button dialer = button(getString(R.string.focus_open_dialer), false);
            dialer.setOnClickListener(new View.OnClickListener() {
                @Override public void onClick(View v) { openDialer(); }
            });
            row.addView(camera);
            row.addView(dialer);
            root.addView(row);

            // Per-session exceptions Mohamed picked before locking.
            Set<String> exceptions = FocusState.sessionExceptions(this);
            for (String pkg : exceptions) {
                if (pkg.equals(getPackageName())) continue;
                Button b = button(FocusState.appLabel(this, pkg), false);
                final String target = pkg;
                b.setOnClickListener(new View.OnClickListener() {
                    @Override public void onClick(View v) { openApp(target); }
                });
                root.addView(b);
            }

            if (FocusState.isStrict(this)) {
                root.addView(text(getString(R.string.focus_strict), 17, TEXT, false));
            } else if (FocusState.hasPin(this)) {
                root.addView(pinPad());
            }
        }

        setContentView(scroll);
        updateCountdown();
    }

    private View pinPad() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER_HORIZONTAL);
        box.setPadding(dp(16), dp(16), dp(16), dp(16));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(CARD);
        bg.setCornerRadius(dp(20));
        bg.setStroke(dp(1), VIOLET);
        box.setBackground(bg);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(24);
        box.setLayoutParams(lp);

        final EditText pin = new EditText(this);
        pin.setHint(getString(R.string.focus_pin_hint));
        pin.setHintTextColor(MUTED);
        pin.setTextColor(TEXT);
        pin.setTextSize(22);
        pin.setGravity(Gravity.CENTER);
        pin.setInputType(InputType.TYPE_CLASS_NUMBER
                | InputType.TYPE_NUMBER_VARIATION_PASSWORD);
        box.addView(pin, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT));

        final TextView error = text("", 14, Color.rgb(255, 110, 110), false);
        box.addView(error);

        Button unlock = button(getString(R.string.focus_pin_unlock), true);
        unlock.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
            if (FocusState.verifyPin(FocusLockActivity.this, pin.getText().toString().trim())) {
                FocusState.clearSession(FocusLockActivity.this);
                finish();
            } else {
                error.setText(getString(R.string.focus_pin_wrong));
                pin.setText("");
            }
            }
        });
        box.addView(unlock);
        return box;
    }

    private TextView text(String value, int sp, int color, boolean bold) {
        TextView tv = new TextView(this);
        tv.setText(value);
        tv.setTextSize(sp);
        tv.setTextColor(color);
        tv.setGravity(Gravity.CENTER);
        if (bold) tv.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(10);
        tv.setLayoutParams(lp);
        return tv;
    }

    private Button button(String label, boolean filled) {
        Button b = new Button(this);
        b.setText(label);
        b.setTextSize(17);
        b.setAllCaps(false);
        b.setTextColor(filled ? BG : TEXT);
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(16));
        if (filled) {
            bg.setColor(NEON);
        } else {
            bg.setColor(CARD);
            bg.setStroke(dp(1), NEON);
        }
        b.setBackground(bg);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.setMargins(dp(6), dp(14), dp(6), 0);
        b.setLayoutParams(lp);
        b.setPadding(dp(22), dp(12), dp(22), dp(12));
        return b;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    // ------------------------------------------------------------------
    // Allowed actions
    // ------------------------------------------------------------------

    private void goHome() {
        Intent home = new Intent(Intent.ACTION_MAIN);
        home.addCategory(Intent.CATEGORY_HOME);
        home.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            startActivity(home);
        } catch (Exception ignored) {}
        finish();
    }

    private void openCamera() {
        // Prefer launching the camera app itself (full camera UI, gallery
        // strip etc.) over a bare capture intent.
        try {
            ResolveInfo ri = getPackageManager().resolveActivity(
                    new Intent(MediaStore.ACTION_IMAGE_CAPTURE),
                    PackageManager.MATCH_DEFAULT_ONLY);
            if (ri != null && ri.activityInfo != null
                    && openApp(ri.activityInfo.packageName)) {
                return;
            }
        } catch (Exception ignored) {}
        try {
            startActivity(new Intent(MediaStore.ACTION_IMAGE_CAPTURE));
        } catch (Exception ignored) {}
    }

    private void openDialer() {
        try {
            startActivity(new Intent(Intent.ACTION_DIAL, Uri.parse("tel:")));
        } catch (Exception ignored) {}
    }

    private boolean openApp(String pkg) {
        try {
            Intent launch = getPackageManager().getLaunchIntentForPackage(pkg);
            if (launch == null) return false;
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(launch);
            return true;
        } catch (Exception e) {
            return false;
        }
    }
}
