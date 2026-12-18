package com.mohamedabdo.youmy;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * In-app auto-update from GitHub Releases (no external dependencies).
 *
 * Flow: checkForUpdates() returns immediately with a JSON status string;
 * a background thread asks api.github.com for the latest release, compares
 * its tag with the installed versionName, and — if newer and the release
 * carries an .apk asset — offers «نزّل وثبّت» in an Arabic dialog. Accepting
 * downloads the APK to cacheDir/updates/Youmy.apk (via a .part file, with
 * progress + cancel) and hands it to the system installer through
 * YoumyFileProvider. If "install unknown apps" is not granted yet, the user
 * is sent to that Settings screen first; on return (MainActivity.onResume
 * -> onActivityResume) the download starts automatically.
 *
 * silent=true (startup check): no toast/dialog unless an update is
 * actually available. silent=false (manual, from settings): also reports
 * "up to date" and errors.
 */
final class YoumyUpdater {

    private static final String TAG = "YoumyUpdater";
    private static final String PLACEHOLDER_OWNER = "YOUR_GITHUB_USERNAME";
    private static final String APK_MIME = "application/vnd.android.package-archive";
    /** How long a "waiting for install permission" download stays armed. */
    private static final long PENDING_TTL_MS = 10 * 60 * 1000L;

    private static final AtomicBoolean checking = new AtomicBoolean(false);
    private static final AtomicBoolean downloading = new AtomicBoolean(false);

    // Download armed while the user is in the unknown-sources Settings.
    private static String pendingUrl;
    private static String pendingVersion;
    private static long pendingAtMs;

    private YoumyUpdater() {}

    // ------------------------------------------------------------------
    // Entry point (bridge thread)
    // ------------------------------------------------------------------

    /**
     * Returns a JSON string immediately: {"status":"checking"} or
     * {"status":"not-configured"}. Everything else happens async with
     * native dialog/toast (the web core only sees this first status).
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
        String body = readAll(conn.getInputStream());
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

        String apkUrl = findApkAssetUrl(release.optJSONArray("assets"));
        if (apkUrl == null) {
            Log.w(TAG, "release " + latest + " has no .apk asset");
            if (!silent) {
                toast(activity, "فيه تحديث جديد (" + latest
                        + ") بس ملف التثبيت مش موجود في الإصدار");
            }
            return;
        }

        final String notes = release.optString("body", "").trim();
        showUpdateDialog(activity, current, latest, notes, apkUrl);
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
    // Dialogs (UI thread)
    // ------------------------------------------------------------------

    private static void showUpdateDialog(final Activity activity,
                                         final String current,
                                         final String latest,
                                         final String notes,
                                         final String apkUrl) {
        activity.runOnUiThread(new Runnable() {
            @Override public void run() {
                if (!usable(activity)) return;
                String message = "نسخة " + latest + " متاحة (نسختك الحالية "
                        + current + "). تنزّلها وتثبّتها دلوقتي؟";
                if (!notes.isEmpty()) {
                    String shortNotes = notes.length() > 300
                            ? notes.substring(0, 300).trim() + "…" : notes;
                    message += "\n\n" + shortNotes;
                }
                new AlertDialog.Builder(activity)
                        .setTitle("فيه تحديث جديد")
                        .setMessage(message)
                        .setPositiveButton("نزّل وثبّت",
                                new DialogInterface.OnClickListener() {
                                    @Override public void onClick(
                                            DialogInterface d, int w) {
                                        startInstallFlow(activity, apkUrl, latest);
                                    }
                                })
                        .setNegativeButton("بعدين", null)
                        .show();
            }
        });
    }

    /** Permission first (Android 8+), then download, then installer. */
    private static void startInstallFlow(final Activity activity,
                                         final String apkUrl,
                                         final String version) {
        if (canInstall(activity)) {
            downloadAndInstall(activity, apkUrl, version);
            return;
        }
        // Arm the download; onActivityResume() fires it once permission
        // is granted and the user comes back from Settings.
        pendingUrl = apkUrl;
        pendingVersion = version;
        pendingAtMs = System.currentTimeMillis();
        new AlertDialog.Builder(activity)
                .setTitle("محتاج إذن التثبيت")
                .setMessage("عشان يومي يثبّت التحديث بنفسه، فعّل «السماح "
                        + "بتثبيت التطبيقات» ليومي في الشاشة اللي هتفتح، "
                        + "وبعدين ارجع هنا وهيبدأ التنزيل على طول.")
                .setPositiveButton("افتح الإعدادات",
                        new DialogInterface.OnClickListener() {
                            @Override public void onClick(
                                    DialogInterface d, int w) {
                                openUnknownSourcesSettings(activity);
                            }
                        })
                .setNegativeButton("إلغاء",
                        new DialogInterface.OnClickListener() {
                            @Override public void onClick(
                                    DialogInterface d, int w) {
                                pendingUrl = null;
                                pendingVersion = null;
                            }
                        })
                .show();
    }

    private static boolean canInstall(Context ctx) {
        return Build.VERSION.SDK_INT < 26
                || ctx.getPackageManager().canRequestPackageInstalls();
    }

    private static void openUnknownSourcesSettings(Activity activity) {
        try {
            Intent intent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + activity.getPackageName()));
            activity.startActivity(intent);
        } catch (Exception e) {
            try {
                activity.startActivity(new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES));
            } catch (Exception e2) {
                try {
                    activity.startActivity(
                            new Intent(Settings.ACTION_SETTINGS));
                } catch (Exception ignored) {}
            }
        }
    }

    /**
     * Called from MainActivity.onResume(): if a download was armed while
     * the user granted the install permission, start it now.
     */
    static void onActivityResume(final Activity activity) {
        if (pendingUrl == null) return;
        if (System.currentTimeMillis() - pendingAtMs > PENDING_TTL_MS) {
            pendingUrl = null;
            pendingVersion = null;
            return;
        }
        if (!canInstall(activity)) return; // still not granted; stay armed
        final String url = pendingUrl;
        final String version = pendingVersion;
        pendingUrl = null;
        pendingVersion = null;
        // Small delay so the WebView/activity is fully in front first.
        activity.getWindow().getDecorView().postDelayed(new Runnable() {
            @Override public void run() {
                if (usable(activity)) downloadAndInstall(activity, url, version);
            }
        }, 400);
    }

    // ------------------------------------------------------------------
    // Download + install
    // ------------------------------------------------------------------

    private static void downloadAndInstall(final Activity activity,
                                           final String apkUrl,
                                           final String version) {
        if (!downloading.compareAndSet(false, true)) {
            toast(activity, "التحديث بينزّل بالفعل…");
            return;
        }
        final boolean[] cancelled = new boolean[]{false};
        final HttpURLConnection[] activeConn = new HttpURLConnection[1];

        final ProgressBar bar = new ProgressBar(
                activity, null, android.R.attr.progressBarStyleHorizontal);
        bar.setMax(100);
        bar.setIndeterminate(true);
        final TextView label = new TextView(activity);
        label.setText("بينزّل نسخة " + version + "…");
        LinearLayout layout = new LinearLayout(activity);
        layout.setOrientation(LinearLayout.VERTICAL);
        int pad = (int) (20 * activity.getResources()
                .getDisplayMetrics().density);
        layout.setPadding(pad, pad / 2, pad, 0);
        layout.addView(label, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT));
        layout.addView(bar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT));

        final AlertDialog dialog = new AlertDialog.Builder(activity)
                .setTitle("تحديث يومي")
                .setView(layout)
                .setCancelable(false)
                .setNegativeButton("إلغاء", new DialogInterface.OnClickListener() {
                    @Override public void onClick(DialogInterface d, int w) {
                        cancelled[0] = true;
                        HttpURLConnection c = activeConn[0];
                        if (c != null) c.disconnect();
                    }
                })
                .create();
        dialog.show();

        new Thread(new Runnable() {
            @Override public void run() {
                File apk = null;
                try {
                    apk = downloadApk(activity, apkUrl, cancelled,
                            activeConn, bar, label);
                } catch (Exception e) {
                    Log.w(TAG, "update download failed", e);
                } finally {
                    downloading.set(false);
                    dismiss(activity, dialog);
                }
                if (cancelled[0]) {
                    toast(activity, "اتلغى تنزيل التحديث");
                } else if (apk == null) {
                    toast(activity, "معرفتش أنزّل التحديث — اتأكد من النت وحاول تاني");
                } else {
                    installApk(activity, apk);
                }
            }
        }, "youmy-update-download").start();
    }

    /** Downloads to cacheDir/updates/Youmy.apk (via .part); null on failure. */
    private static File downloadApk(Activity activity, String apkUrl,
                                    boolean[] cancelled,
                                    HttpURLConnection[] activeConn,
                                    final ProgressBar bar,
                                    final TextView label) throws Exception {
        File dir = new File(activity.getCacheDir(), "updates");
        if (!dir.exists() && !dir.mkdirs()) return null;
        File part = new File(dir, "Youmy.apk.part");
        File apk = new File(dir, "Youmy.apk");

        HttpURLConnection conn = openFollowingRedirects(
                apkUrl, currentVersion(activity));
        activeConn[0] = conn;
        try {
            if (conn.getResponseCode() != 200) {
                Log.w(TAG, "APK download -> HTTP " + conn.getResponseCode());
                return null;
            }
            long total = conn.getContentLengthLong();
            long done = 0;
            int lastPercent = -1;
            byte[] buffer = new byte[64 * 1024];
            try (InputStream in = conn.getInputStream();
                 FileOutputStream out = new FileOutputStream(part)) {
                int n;
                while ((n = in.read(buffer)) != -1) {
                    if (cancelled[0]) {
                        out.close();
                        part.delete();
                        return null;
                    }
                    out.write(buffer, 0, n);
                    done += n;
                    if (total > 0) {
                        int percent = (int) (done * 100 / total);
                        if (percent != lastPercent) {
                            lastPercent = percent;
                            updateProgress(activity, bar, label, percent);
                        }
                    }
                }
            }
            if (cancelled[0] || done == 0) {
                part.delete();
                return null;
            }
            // Sanity: must be a real APK of this same app before installing.
            PackageInfo info = activity.getPackageManager()
                    .getPackageArchiveInfo(part.getAbsolutePath(), 0);
            if (info == null
                    || !activity.getPackageName().equals(info.packageName)) {
                Log.w(TAG, "downloaded file is not a Youmy APK: "
                        + (info == null ? "unparseable" : info.packageName));
                part.delete();
                return null;
            }
            if (apk.exists() && !apk.delete()) {
                Log.w(TAG, "could not replace previous update APK");
            }
            if (!part.renameTo(apk)) {
                part.delete();
                return null;
            }
            Log.i(TAG, "update APK ready: " + apk.length() + " bytes, version "
                    + info.versionName);
            return apk;
        } finally {
            activeConn[0] = null;
            conn.disconnect();
        }
    }

    private static void installApk(final Activity activity, File apk) {
        activity.runOnUiThread(new Runnable() {
            @Override public void run() {
                if (!usable(activity)) return;
                try {
                    Uri uri = YoumyFileProvider.uriForUpdateApk();
                    Intent intent = new Intent(Intent.ACTION_VIEW);
                    intent.setDataAndType(uri, APK_MIME);
                    intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    // ClipData carries the grant to the installer on OEMs
                    // that ignore the flag alone.
                    intent.setClipData(ClipData.newRawUri("", uri));
                    activity.startActivity(intent);
                } catch (Exception e) {
                    Log.w(TAG, "could not open installer", e);
                    toast(activity, "الملف نزّل بس معرفتش أفتح المثبّت");
                }
            }
        });
    }

    // ------------------------------------------------------------------
    // HTTP + UI helpers
    // ------------------------------------------------------------------

    /** GET connection, manually following up to 5 redirects (GitHub asset
     *  URLs redirect to S3). Caller reads the body / disconnects. */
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

    private static String readAll(InputStream in) throws Exception {
        StringBuilder sb = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(in, StandardCharsets.UTF_8))) {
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

    private static void updateProgress(final Activity activity,
                                       final ProgressBar bar,
                                       final TextView label,
                                       final int percent) {
        activity.runOnUiThread(new Runnable() {
            @Override public void run() {
                bar.setIndeterminate(false);
                bar.setProgress(percent);
                label.setText("بينزّل التحديث… " + percent + "٪");
            }
        });
    }

    private static void dismiss(final Activity activity,
                                final AlertDialog dialog) {
        activity.runOnUiThread(new Runnable() {
            @Override public void run() {
                try {
                    dialog.dismiss();
                } catch (Exception ignored) {}
            }
        });
    }
}
