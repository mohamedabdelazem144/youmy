package com.mohamedabdo.youmy;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.app.NotificationManager;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Environment;
import android.provider.MediaStore;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import java.util.ArrayList;
import java.util.List;

/**
 * Full-screen WebView hosting the Youmy web core from
 * file:///android_asset/www/index.html, with the YoumyNative bridge,
 * file/camera picker, mic/camera/location permission plumbing for
 * getUserMedia + geolocation, downloads, and back-button history.
 */
public class MainActivity extends Activity {

    private static final int REQ_FILE_CHOOSER = 1001;
    private static final int REQ_NOTIFICATION = 1002;
    private static final int REQ_WEB_MEDIA = 1003;
    private static final int REQ_WEB_LOCATION = 1004;

    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;
    private Uri cameraOutputUri;
    private PermissionRequest pendingPermissionRequest;
    private String pendingGeoOrigin;
    private GeolocationPermissions.Callback pendingGeoCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        ReminderState.cleanupLegacyLockState(this);
        ReminderState.ensureChannels(this);
        // Record a notification tap/custom button before the web core
        // loads, so its first getPendingActions() poll sees the page.
        handleNotificationIntent(getIntent());

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xFF0B1026);
        webView = new WebView(this);
        root.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);

        configureWebView(webView);
        webView.addJavascriptInterface(new YoumyNativeBridge(this), "YoumyNative");
        webView.setDownloadListener(downloadListener);

        if (savedInstanceState != null && webView.restoreState(savedInstanceState) != null) {
            // Restored after rotation/process death.
        } else {
            webView.loadUrl("file:///android_asset/www/index.html");
        }

        requestNotificationPermission();
        requestLegacyStorageIfNeeded();
    }

    private void configureWebView(WebView view) {
        WebSettings s = view.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        // The web core runs from file:// but must reach Firebase (Auth/
        // Firestore/Functions) and other HTTPS APIs.
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setTextZoom(100);
        if (Build.VERSION.SDK_INT >= 21) {
            s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        }
        CookieManager.getInstance().setAcceptCookie(true);
        if (Build.VERSION.SDK_INT >= 21) {
            CookieManager.getInstance().setAcceptThirdPartyCookies(view, true);
        }
        view.setWebViewClient(webViewClient);
        view.setWebChromeClient(webChromeClient);
        s.setSupportMultipleWindows(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
    }

    // ------------------------------------------------------------------
    // Navigation: web content stays inside; tel/geo/etc. go to their apps
    // ------------------------------------------------------------------

    private final WebViewClient webViewClient = new WebViewClient() {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return handleUrl(request.getUrl() != null ? request.getUrl().toString() : "");
        }

        @SuppressWarnings("deprecation")
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            return handleUrl(url);
        }

        private boolean handleUrl(String url) {
            if (url == null || url.isEmpty()) return false;
            String lower = url.toLowerCase();
            if (lower.startsWith("http://") || lower.startsWith("https://")
                    || lower.startsWith("file://") || lower.startsWith("data:")
                    || lower.startsWith("blob:") || lower.startsWith("about:")
                    || lower.startsWith("javascript:")) {
                return false; // load in the WebView (sync, auth, books…)
            }
            try {
                Intent intent;
                if (lower.startsWith("intent://")) {
                    intent = Intent.parseUri(url, Intent.URI_INTENT_SCHEME);
                } else {
                    intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                }
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(intent);
            } catch (Exception e) {
                // Try the intent:// fallback URL if present.
                try {
                    Intent parsed = Intent.parseUri(url, Intent.URI_INTENT_SCHEME);
                    String fallback = parsed.getStringExtra("browser_fallback_url");
                    if (fallback != null) webView.loadUrl(fallback);
                } catch (Exception ignored) {}
            }
            return true;
        }
    };

    // ------------------------------------------------------------------
    // Chrome client: file picker, media/location permissions, popups
    // ------------------------------------------------------------------

    private final WebChromeClient webChromeClient = new WebChromeClient() {

        @Override
        public boolean onShowFileChooser(WebView view,
                                         ValueCallback<Uri[]> callback,
                                         FileChooserParams params) {
            if (filePathCallback != null) {
                filePathCallback.onReceiveValue(null);
            }
            filePathCallback = callback;
            cameraOutputUri = null;

            String[] accept = params != null ? params.getAcceptTypes() : null;
            boolean acceptImage = accepts(accept, "image");
            boolean acceptVideo = accepts(accept, "video");
            boolean capture = params != null && params.isCaptureEnabled();
            boolean multiple = params != null
                    && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE;

            Intent content = new Intent(Intent.ACTION_GET_CONTENT);
            content.addCategory(Intent.CATEGORY_OPENABLE);
            content.setType("*/*");
            if (accept != null && accept.length > 0) {
                List<String> mimes = new ArrayList<>();
                for (String a : accept) {
                    if (a != null && a.contains("/")) mimes.add(a.trim());
                }
                if (mimes.size() == 1) content.setType(mimes.get(0));
                else if (mimes.size() > 1) {
                    content.putExtra(Intent.EXTRA_MIME_TYPES,
                            mimes.toArray(new String[0]));
                }
            }
            if (multiple) content.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);

            List<Intent> extras = new ArrayList<>();
            if (acceptImage || capture) {
                Intent camera = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                cameraOutputUri = createCameraOutputUri();
                if (cameraOutputUri != null) {
                    camera.putExtra(MediaStore.EXTRA_OUTPUT, cameraOutputUri);
                    camera.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                            | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                }
                if (camera.resolveActivity(getPackageManager()) != null) {
                    extras.add(camera);
                }
            }
            if (acceptVideo) {
                Intent video = new Intent(MediaStore.ACTION_VIDEO_CAPTURE);
                if (video.resolveActivity(getPackageManager()) != null) {
                    extras.add(video);
                }
            }

            Intent chooser = Intent.createChooser(content, "اختر ملف");
            if (!extras.isEmpty()) {
                chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS,
                        extras.toArray(new Intent[0]));
            }
            try {
                startActivityForResult(chooser, REQ_FILE_CHOOSER);
                return true;
            } catch (Exception e) {
                filePathCallback = null;
                return false;
            }
        }

        private boolean accepts(String[] accept, String kind) {
            if (accept == null || accept.length == 0) return true;
            for (String a : accept) {
                if (a == null) continue;
                String t = a.trim().toLowerCase();
                if (t.equals("*/*") || t.startsWith(kind + "/")
                        || t.equals("." + kind)) {
                    return true;
                }
            }
            return false;
        }

        @Override
        public void onPermissionRequest(final PermissionRequest request) {
            // getUserMedia: map web resources to Android runtime permissions.
            List<String> needed = new ArrayList<>();
            for (String resource : request.getResources()) {
                if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)
                        && checkSelfPermission(Manifest.permission.CAMERA)
                        != PackageManager.PERMISSION_GRANTED) {
                    needed.add(Manifest.permission.CAMERA);
                }
                if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)
                        && checkSelfPermission(Manifest.permission.RECORD_AUDIO)
                        != PackageManager.PERMISSION_GRANTED) {
                    needed.add(Manifest.permission.RECORD_AUDIO);
                }
            }
            if (needed.isEmpty()) {
                request.grant(request.getResources());
            } else {
                pendingPermissionRequest = request;
                requestPermissions(needed.toArray(new String[0]), REQ_WEB_MEDIA);
            }
        }

        @Override
        public void onPermissionRequestCanceled(PermissionRequest request) {
            if (pendingPermissionRequest == request) pendingPermissionRequest = null;
        }

        @Override
        public void onGeolocationPermissionsShowPrompt(
                String origin, GeolocationPermissions.Callback callback) {
            if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)
                    == PackageManager.PERMISSION_GRANTED
                    || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION)
                    == PackageManager.PERMISSION_GRANTED) {
                callback.invoke(origin, true, false);
            } else {
                pendingGeoOrigin = origin;
                pendingGeoCallback = callback;
                requestPermissions(new String[]{
                        Manifest.permission.ACCESS_FINE_LOCATION,
                        Manifest.permission.ACCESS_COARSE_LOCATION}, REQ_WEB_LOCATION);
            }
        }

        @Override
        public boolean onCreateWindow(WebView view, boolean isDialog,
                                      boolean isUserGesture,
                                      android.os.Message resultMsg) {
            // OAuth / target=_blank popups in a dialog WebView.
            final WebView popup = new WebView(MainActivity.this);
            configureWebView(popup);
            final AlertDialog dialog = new AlertDialog.Builder(MainActivity.this)
                    .setView(popup)
                    .setNegativeButton("إغلاق", new android.content.DialogInterface.OnClickListener() {
                        @Override public void onClick(android.content.DialogInterface d, int w) { d.dismiss(); }
                    })
                    .create();
            popup.setWebChromeClient(new WebChromeClient() {
                @Override
                public void onCloseWindow(WebView window) {
                    dialog.dismiss();
                }
            });
            dialog.setOnDismissListener(new android.content.DialogInterface.OnDismissListener() {
                @Override public void onDismiss(android.content.DialogInterface d) { popup.destroy(); }
            });
            dialog.show();
            WebView.WebViewTransport transport =
                    (WebView.WebViewTransport) resultMsg.obj;
            transport.setWebView(popup);
            resultMsg.sendToTarget();
            return true;
        }
    };

    private Uri createCameraOutputUri() {
        try {
            ContentValues values = new ContentValues();
            values.put(MediaStore.Images.Media.DISPLAY_NAME,
                    "youmy_" + System.currentTimeMillis() + ".jpg");
            values.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
            if (Build.VERSION.SDK_INT >= 29) {
                values.put(MediaStore.Images.Media.RELATIVE_PATH,
                        Environment.DIRECTORY_PICTURES + "/Youmy");
            }
            return getContentResolver().insert(
                    MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
        } catch (Exception e) {
            return null;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQ_FILE_CHOOSER || filePathCallback == null) return;
        Uri[] results = null;
        if (resultCode == RESULT_OK) {
            if (data != null && data.getClipData() != null) {
                int count = data.getClipData().getItemCount();
                results = new Uri[count];
                for (int i = 0; i < count; i++) {
                    results[i] = data.getClipData().getItemAt(i).getUri();
                }
            } else if (data != null && data.getData() != null) {
                results = new Uri[]{data.getData()};
            } else if (cameraOutputUri != null) {
                results = new Uri[]{cameraOutputUri}; // camera wrote to our Uri
            }
        }
        if (results == null && cameraOutputUri != null) {
            // Cancelled: remove the empty MediaStore placeholder.
            try {
                getContentResolver().delete(cameraOutputUri, null, null);
            } catch (Exception ignored) {}
        }
        cameraOutputUri = null;
        filePathCallback.onReceiveValue(results);
        filePathCallback = null;
    }

    // ------------------------------------------------------------------
    // Downloads
    // ------------------------------------------------------------------

    private final DownloadListener downloadListener = new DownloadListener() {
        @Override
        public void onDownloadStart(String url, String userAgent,
                String contentDisposition, String mimeType, long contentLength) {
        if (url == null) return;
        String fileName = URLUtil.guessFileName(url, contentDisposition, mimeType);
        if (url.startsWith("blob:") || url.startsWith("data:")) {
            // Read it in-page and hand base64 to the bridge.
            String js = "(function(){fetch(" + jsString(url) + ")"
                    + ".then(function(r){return r.blob();})"
                    + ".then(function(b){var fr=new FileReader();"
                    + "fr.onload=function(){YoumyNative.downloadFile("
                    + jsString(fileName) + ",fr.result,"
                    + jsString(mimeType == null ? "" : mimeType) + ");};"
                    + "fr.readAsDataURL(b);})"
                    + ".catch(function(){});})()";
            webView.evaluateJavascript(js, null);
            return;
        }
        try {
            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
            request.setMimeType(mimeType);
            String cookies = CookieManager.getInstance().getCookie(url);
            if (cookies != null) request.addRequestHeader("Cookie", cookies);
            if (userAgent != null) request.addRequestHeader("User-Agent", userAgent);
            request.setTitle(fileName);
            request.setNotificationVisibility(
                    DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            request.setDestinationInExternalPublicDir(
                    Environment.DIRECTORY_DOWNLOADS, fileName);
            DownloadManager dm = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
            if (dm != null) {
                dm.enqueue(request);
                Toast.makeText(MainActivity.this, "بدأ التنزيل: " + fileName,
                        Toast.LENGTH_SHORT).show();
            }
        } catch (Exception e) {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
            } catch (Exception ignored) {}
        }
        }
    };

    private static String jsString(String s) {
        if (s == null) return "''";
        return "'" + s.replace("\\", "\\\\").replace("'", "\\'")
                .replace("\n", "\\n").replace("\r", "") + "'";
    }

    // ------------------------------------------------------------------
    // Runtime permissions
    // ------------------------------------------------------------------

    /** Android 9 and older need this for camera captures + Downloads. */
    void requestLegacyStorageIfNeeded() {
        if (Build.VERSION.SDK_INT < 29
                && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE)
                != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE},
                    REQ_NOTIFICATION + 10);
        }
    }

    void requestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},
                    REQ_NOTIFICATION);
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions,
                                           int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        boolean allGranted = grantResults.length > 0;
        for (int r : grantResults) {
            if (r != PackageManager.PERMISSION_GRANTED) allGranted = false;
        }
        if (requestCode == REQ_WEB_MEDIA && pendingPermissionRequest != null) {
            if (allGranted) {
                pendingPermissionRequest.grant(pendingPermissionRequest.getResources());
            } else {
                pendingPermissionRequest.deny();
            }
            pendingPermissionRequest = null;
        } else if (requestCode == REQ_WEB_LOCATION && pendingGeoCallback != null) {
            pendingGeoCallback.invoke(pendingGeoOrigin, allGranted, false);
            pendingGeoCallback = null;
            pendingGeoOrigin = null;
        }
    }

    // ------------------------------------------------------------------
    // Biometric unlock (framework BiometricPrompt, no androidx)
    // ------------------------------------------------------------------

    void biometricUnlockNative(String mode) {
        if (Build.VERSION.SDK_INT < 28) {
            biometricResult(false); // web core falls back to PIN
            return;
        }
        boolean face = "face".equals(mode);
        try {
            /* BIOMETRIC_WEAK (class 2) is what face unlock reports as on
               most phones; fingerprint sensors also satisfy it. On
               Android 11+ we can restrict/allow authenticators; older
               versions let the system prompt pick the enrolled sensor. */
            int authenticators = 0x00FF; // BiometricManager.Authenticators.BIOMETRIC_WEAK (literal: class is API 30+)
            if (Build.VERSION.SDK_INT >= 30) {
                BiometricManager bm = getSystemService(BiometricManager.class);
                if (bm != null && bm.canAuthenticate(authenticators)
                        != BiometricManager.BIOMETRIC_SUCCESS) {
                    biometricResult(false);
                    return;
                }
            } else if (Build.VERSION.SDK_INT >= 29) {
                BiometricManager bm = getSystemService(BiometricManager.class);
                if (bm != null && bm.canAuthenticate()
                        != BiometricManager.BIOMETRIC_SUCCESS) {
                    biometricResult(false);
                    return;
                }
            }
            BiometricPrompt.Builder builder = new BiometricPrompt.Builder(this)
                    .setTitle(getString(R.string.biometric_title))
                    .setSubtitle(getString(face
                            ? R.string.biometric_subtitle_face
                            : R.string.biometric_subtitle));
            if (Build.VERSION.SDK_INT >= 30) {
                builder.setAllowedAuthenticators(authenticators);
            }
            BiometricPrompt prompt = builder
                    .setNegativeButton(getString(R.string.biometric_cancel),
                            getMainExecutor(),
                            new android.content.DialogInterface.OnClickListener() {
                                @Override public void onClick(
                                        android.content.DialogInterface dialog, int which) {
                                    biometricResult(false);
                                }
                            })
                    .build();
            prompt.authenticate(new CancellationSignal(), getMainExecutor(),
                    new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(
                                BiometricPrompt.AuthenticationResult result) {
                            biometricResult(true);
                        }

                        @Override
                        public void onAuthenticationError(int errorCode, CharSequence err) {
                            biometricResult(false);
                        }
                        // onAuthenticationFailed: single bad attempt, prompt
                        // stays open — do not report yet.
                    });
        } catch (Exception e) {
            biometricResult(false);
        }
    }

    private void biometricResult(boolean ok) {
        if (webView == null) return;
        webView.evaluateJavascript(
                "window.__youmyBiometricResult && window.__youmyBiometricResult("
                        + ok + ")", null);
    }

    // ------------------------------------------------------------------
    // Lifecycle / back
    // ------------------------------------------------------------------

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        // Notification tap/custom button while Youmy was already open:
        // record it; onResume's __youmyOnResume lets the web core poll.
        handleNotificationIntent(intent);
    }

    /**
     * A notification tap (action "open") or custom button (action
     * "custom") arrives here with the page to show. Store it as a
     * pending action for getPendingActions(), dismiss the
     * notification, and strip the extras so a rotation/restore does
     * not record it twice. A plain tap with no page records nothing
     * (legacy behaviour); a custom button always records.
     */
    private void handleNotificationIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getStringExtra(ReminderState.EXTRA_PENDING_ACTION);
        if (action == null) return;
        String taskId = intent.getStringExtra(ReminderState.EXTRA_TASK_ID);
        String page = intent.getStringExtra(ReminderState.EXTRA_OPEN_PAGE);
        String actionId = intent.getStringExtra(ReminderState.EXTRA_ACTION_ID);
        intent.removeExtra(ReminderState.EXTRA_PENDING_ACTION);
        intent.removeExtra(ReminderState.EXTRA_TASK_ID);
        intent.removeExtra(ReminderState.EXTRA_OPEN_PAGE);
        intent.removeExtra(ReminderState.EXTRA_ACTION_ID);
        if (taskId == null) return;
        NotificationManager nm = (NotificationManager)
                getSystemService(NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(ReminderState.notificationId(taskId));
        if ("custom".equals(action) || (page != null && !page.isEmpty())) {
            ReminderState.addPendingAction(this, taskId, action, actionId, page, 0);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            webView.onResume();
            // Let the web core refresh (e.g. poll getPendingActions()).
            webView.evaluateJavascript(
                    "window.__youmyOnResume && window.__youmyOnResume()", null);
        }
    }

    @Override
    protected void onPause() {
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) webView.saveState(outState);
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
