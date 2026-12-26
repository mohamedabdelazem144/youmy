package com.mohamedabdo.youmy;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.net.Uri;
import android.util.Log;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Update check against GitHub Releases (no external dependencies).
 *
 * v1.3.0: Youmy no longer downloads or installs the APK itself (that
 * needed the sensitive REQUEST_INSTALL_PACKAGES permission). It only
 * checks whether a newer release exists and, if the user accepts,
 * opens the release's APK download (or the release page when there is
 * no .apk asset) in the browser. The user then opens the downloaded
 * file and installs it himself, like any APK.
 *
 * silent=true (startup check): no toast/dialog unless an update is
 * actually available. silent=false (manual, from settings): also
 * reports "up to date" and errors.
 */
final class YoumyUpdater {

    private static final String TAG = "YoumyUpdater";
    private static final String PLACEHOLDER_OWNER = "YOUR_GITHUB_USERNAME";

    private static final AtomicBoolean checking = new AtomicBoolean(false);

    private YoumyUpdater() {}

    // ------------------------------------------------------------------
    // Entry point (bridge thread)
    // ------------------------------------------------------------------

    /**
     * Returns a JSON string immediately: {"status":"checking"} or
     * {"status":"not-configured"}. Everything else happens async with
     * a native dialog/toast (the web core only sees this first status).
     */
    static String checkForUpdates(final Activity activity, String owner,
                                  String repo, final boolean silent) {
        final String o = owner == null ? "" : owner.trim();
        final String r = repo == null ? "" : repo.trim();
        if (o.isEmpty() || r.isEmpty() || PLACEHOLDER_OWNER.equalsIgnoreCase(o)
                || !o.matches("[A-Za-z0-9_.-]+") || !r.matches("[A-Za-z0-9_.-]+")) {
            if (!silent && !o.isEmpty() && !PLACEHOLDER_OWNER.equalsIgnoreCase(o)) {
                toast(activity, "إعدادات التحديث مش مظبوطة");
            }
            return "{\"status\":\"not-configured\"}";
        }
        if (!checking.compareAndSet(false, true)) {
            return "{\"status\":\"checking\"}"; // a check is already running
        }
        new Thread(new Runnable() {
            @Override public void run() {
                try {
                    doCheck(activity, o, r, silent);
                } catch (Exception e) {
                    Log.w(TAG, "update check failed", e);
                    if (!silent) {
                        toast(activity, "معرفتش أشيّك على تحديثات — اتأكد من النت");
                    }
                } finally {
                    checking.set(false);
                }
            }
        }, "youmy-update-check").start();
        return "{\"status\":\"checking\"}";
    }

    // ------------------------------------------------------------------
    // GitHub release lookup + version comparison
    // ------------------------------------------------------------------

    private static void doCheck(final Activity activity, String owner,
                                String repo, boolean silent) throws Exception {
        String current = currentVersion(activity);
        String api = "https://api.github.com/repos/" + owner + "/" + repo
                + "/releases/latest";
        HttpURLConnection conn = openFollowingRedirects(api, current);
        int code = conn.getResponseCode();
        if (code != 200) {
            Log.w(TAG, "GitHub releases/latest -> HTTP " + code);
            conn.disconnect();
            if (!silent) {
                toast(activity, code == 404
                        ? "لسه مفيش تحديثات منشورة"
                        : "معرفتش أشيّك على تحديثات — اتأكد من النت");
            }
            return;
        }
        String body = readAll(conn);
        conn.disconnect();

        JSONObject release = new JSONObject(body);
        String tag = release.optString("tag_name", "").trim();
        String latest = stripLeadingV(tag);
        if (latest.isEmpty()) {
            Log.w(TAG, "release without tag_name");
            if (!silent) toast(activity, "معرفتش أشيّك على تحديثات — اتأكد من النت");
            return;
        }
        if (compareVersions(latest, current) <= 0) {
            Log.i(TAG, "up to date: current=" + current + " latest=" + latest);
            if (!silent) toast(activity, "انت على أحدث نسخة ✓");
            return;
        }

        // Prefer the direct APK download; fall back to the release page
        // so the user can still get the update from the browser.
        String downloadUrl = findApkAssetUrl(release.optJSONArray("assets"));
        if (downloadUrl == null) {
            downloadUrl = release.optString("html_url", "").trim();
        }
        if (downloadUrl.isEmpty()) {
            downloadUrl = "https://github.com/" + owner + "/" + repo
                    + "/releases/latest";
        }
        final String notes = release.optString("body", "").trim();
        showUpdateDialog(activity, current, latest, notes, downloadUrl);
    }

    /** Prefers an asset named Youmy.apk, else the first *.apk asset. */
    private static String findApkAssetUrl(JSONArray assets) {
        if (assets == null) return null;
        String firstApk = null;
        for (int i = 0; i < assets.length(); i++) {
            JSONObject asset = assets.optJSONObject(i);
            if (asset == null) continue;
            String name = asset.optString("name", "");
            String url = asset.optString("browser_download_url", "");
            if (url.isEmpty() || !name.toLowerCase().endsWith(".apk")) continue;
            if (name.equalsIgnoreCase("Youmy.apk")) return url;
            if (firstApk == null) firstApk = url;
        }
        return firstApk;
    }

    static String currentVersion(Context ctx) {
        try {
            String v = ctx.getPackageManager()
                    .getPackageInfo(ctx.getPackageName(), 0).versionName;
            if (v != null && !v.trim().isEmpty()) return stripLeadingV(v.trim());
        } catch (Exception ignored) {}
        return "0.0.0";
    }

    private static String stripLeadingV(String v) {
        if (v.length() > 1 && (v.charAt(0) == 'v' || v.charAt(0) == 'V')
                && Character.isDigit(v.charAt(1))) {
            return v.substring(1);
        }
        return v;
    }

    /**
     * Semver-ish compare: numeric dot parts (missing = 0, non-numeric
     * suffixes ignored), build metadata after '+' ignored, and a
     * pre-release ("1.2.0-beta") sorts before the plain release.
     */
    static int compareVersions(String a, String b) {
        String[] pa = splitVersion(a);
        String[] pb = splitVersion(b);
        int n = Math.max(pa.length, pb.length);
        for (int i = 0; i < n; i++) {
            int va = i < pa.length ? leadingInt(pa[i]) : 0;
            int vb = i < pb.length ? leadingInt(pb[i]) : 0;
            if (va != vb) return va < vb ? -1 : 1;
        }
        boolean aPre = isPrerelease(a);
        boolean bPre = isPrerelease(b);
        if (aPre == bPre) return 0;
        return aPre ? -1 : 1;
    }

    private static String[] splitVersion(String v) {
        String core = v;
        int plus = core.indexOf('+');
        if (plus >= 0) core = core.substring(0, plus);
        int dash = core.indexOf('-');
        if (dash >= 0) core = core.substring(0, dash);
        return core.split("\\.");
    }

    private static boolean isPrerelease(String v) {
        int plus = v.indexOf('+');
        String core = plus >= 0 ? v.substring(0, plus) : v;
        return core.indexOf('-') >= 0;
    }

    private static int leadingInt(String part) {
        int i = 0;
        while (i < part.length() && Character.isDigit(part.charAt(i))) i++;
        if (i == 0) return 0;
        try {
            return Integer.parseInt(part.substring(0, i));
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    // ------------------------------------------------------------------
    // Dialog + browser hand-off (UI thread)
    // ------------------------------------------------------------------

    private static void showUpdateDialog(final Activity activity,
                                         final String current,
                                         final String latest,
                                         final String notes,
                                         final String downloadUrl) {
        activity.runOnUiThread(new Runnable() {
            @Override public void run() {
                if (!usable(activity)) return;
                String message = "نسخة " + latest + " متاحة (نسختك الحالية "
                        + current + "). هيفتح المتصفح لتنزيل ملف التثبيت "
                        + "من GitHub، وبعد ما ينزّل افتحه وثبّته بنفسك.";
                if (!notes.isEmpty()) {
                    String shortNotes = notes.length() > 300
                            ? notes.substring(0, 300).trim() + "…" : notes;
                    message += "\n\n" + shortNotes;
                }
                new AlertDialog.Builder(activity)
                        .setTitle("فيه تحديث جديد")
                        .setMessage(message)
                        .setPositiveButton("افتح صفحة التنزيل",
                                new DialogInterface.OnClickListener() {
                                    @Override public void onClick(
                                            DialogInterface d, int w) {
                                        openInBrowser(activity, downloadUrl);
                                    }
                                })
                        .setNegativeButton("بعدين", null)
                        .show();
            }
        });
    }

    private static void openInBrowser(Activity activity, String url) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addCategory(Intent.CATEGORY_BROWSABLE);
            activity.startActivity(intent);
        } catch (Exception e) {
            Log.w(TAG, "could not open update download in browser", e);
            toast(activity, "معرفتش أفتح المتصفح — نزّل التحديث من GitHub بنفسك");
        }
    }

    // ------------------------------------------------------------------
    // HTTP + UI helpers
    // ------------------------------------------------------------------

    /** GET connection, manually following up to 5 redirects. Caller
     *  reads the body / disconnects. */
    private static HttpURLConnection openFollowingRedirects(
            String url, String version) throws Exception {
        String current = url;
        for (int hop = 0; hop <= 5; hop++) {
            HttpURLConnection conn = (HttpURLConnection)
                    new URL(current).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setRequestProperty("User-Agent", "Youmy-Android/" + version);
            conn.setRequestProperty("Accept", "application/vnd.github+json");
            int code = conn.getResponseCode();
            if (code == 301 || code == 302 || code == 303
                    || code == 307 || code == 308) {
                String location = conn.getHeaderField("Location");
                conn.disconnect();
                if (location == null || location.isEmpty()) {
                    throw new IllegalStateException(
                            "redirect without Location from " + current);
                }
                current = new URL(new URL(current), location).toString();
                continue;
            }
            return conn;
        }
        throw new IllegalStateException("too many redirects for " + url);
    }

    private static String readAll(HttpURLConnection conn) throws Exception {
        StringBuilder sb = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(conn.getInputStream(),
                        StandardCharsets.UTF_8))) {
            char[] buffer = new char[8192];
            int n;
            while ((n = reader.read(buffer)) != -1) sb.append(buffer, 0, n);
        }
        return sb.toString();
    }

    private static boolean usable(Activity activity) {
        return activity != null && !activity.isFinishing()
                && !activity.isDestroyed();
    }

    private static void toast(final Activity activity, final String message) {
        if (activity == null) return;
        activity.runOnUiThread(new Runnable() {
            @Override public void run() {
                Toast.makeText(activity, message, Toast.LENGTH_LONG).show();
            }
        });
    }
}
