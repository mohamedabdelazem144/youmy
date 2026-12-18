package com.mohamedabdo.youmy;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.SecureRandom;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Google sign-in for Firebase («سجّل دخولك بالجيميل»).
 *
 * Same installed-app flow as Windows: system browser + loopback redirect
 * (http://127.0.0.1:<random port>, allowed for Google "Desktop app" OAuth
 * clients) + PKCE. One Desktop client ID therefore serves laptop AND phone.
 * Scope: openid email profile only — the returned id_token is handed to
 * Firebase Auth by the web core (signInWithCredential) and data then syncs
 * through Firestore. No Drive access is requested or needed.
 *
 * Tokens (incl. refresh token) are stored AES-GCM encrypted with a key in
 * AndroidKeyStore, in private SharedPreferences.
 *
 * JS contract (web core polls because the browser round-trip is async):
 *   googleSignInStart(clientId, clientSecret)  -> opens browser
 *   googleSignInResult() -> {"done":false} |
 *       {"done":true,"ok":true,"email":..,"idToken":..,"accessToken":..}
 *   googleAccessToken()  -> {"ok":true,"accessToken":..,"idToken":..,"email":..}
 *       (refreshes when expired)
 *   googleSignOut()      -> {"ok":true} (revokes + clears)
 */
public class GoogleAuth {

    private static final String PREFS = "youmy_google";
    private static final String KEY_ALIAS = "youmy_google_key";
    private static final String SCOPE = "openid email profile";

    private static volatile String pendingResult = null; // JSON, null = not started

    // ------------------------------------------------------------------ API

    public static void signInStart(final Context ctx, final String clientId, final String clientSecret) {
        pendingResult = "{\"done\":false}";
        new Thread(new Runnable() {
            @Override public void run() {
                try {
                    String verifier = b64url(randomBytes(48));
                    String challenge = b64url(sha256(verifier.getBytes(StandardCharsets.US_ASCII)));
                    String state = b64url(randomBytes(16));

                    ServerSocket server = new ServerSocket(0, 1, java.net.InetAddress.getByName("127.0.0.1"));
                    server.setSoTimeout(5 * 60 * 1000);
                    int port = server.getLocalPort();
                    String redirectUri = "http://127.0.0.1:" + port;

                    String authUrl = "https://accounts.google.com/o/oauth2/v2/auth"
                            + "?client_id=" + enc(clientId)
                            + "&redirect_uri=" + enc(redirectUri)
                            + "&response_type=code"
                            + "&scope=" + enc(SCOPE)
                            + "&access_type=offline"
                            + "&prompt=consent"
                            + "&code_challenge=" + enc(challenge)
                            + "&code_challenge_method=S256"
                            + "&state=" + enc(state);
                    Intent browser = new Intent(Intent.ACTION_VIEW, Uri.parse(authUrl));
                    browser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(browser);

                    String code = null, error = null;
                    // Accept until we get the OAuth redirect (ignore favicon etc.)
                    while (code == null && error == null) {
                        Socket socket = server.accept();
                        try {
                            BufferedReader reader = new BufferedReader(
                                    new InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8));
                            String requestLine = reader.readLine();
                            // drain headers
                            String line;
                            while ((line = reader.readLine()) != null && !line.isEmpty()) { /* skip */ }
                            Uri uri = null;
                            if (requestLine != null) {
                                String[] parts = requestLine.split(" ");
                                if (parts.length >= 2) uri = Uri.parse("http://127.0.0.1" + parts[1]);
                            }
                            boolean isRedirect = uri != null
                                    && (uri.getQueryParameter("code") != null
                                        || uri.getQueryParameter("error") != null);
                            String html = "<html dir='rtl'><head><meta charset='utf-8'></head>"
                                    + "<body style='font-family:sans-serif;text-align:center;padding:40px'>"
                                    + "<h2>" + (isRedirect && uri.getQueryParameter("code") != null
                                            ? "تمام، سجلت دخولك ✓" : "تسجيل الدخول ما كملش") + "</h2>"
                                    + "<p>ارجع لبرنامج يومي، وتقدر تقفل الصفحة دي.</p></body></html>";
                            byte[] body = html.getBytes(StandardCharsets.UTF_8);
                            OutputStream out = socket.getOutputStream();
                            out.write(("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\n"
                                    + "Content-Length: " + body.length + "\r\nConnection: close\r\n\r\n")
                                    .getBytes(StandardCharsets.US_ASCII));
                            out.write(body);
                            out.flush();
                            if (isRedirect) {
                                if (!state.equals(uri.getQueryParameter("state"))) error = "bad-state";
                                else if (uri.getQueryParameter("error") != null) error = uri.getQueryParameter("error");
                                else code = uri.getQueryParameter("code");
                            }
                        } finally {
                            try { socket.close(); } catch (Exception ignored) {}
                        }
                    }
                    try { server.close(); } catch (Exception ignored) {}
                    if (error != null) throw new Exception(error);

                    JSONObject tok = postForm("https://oauth2.googleapis.com/token",
                            "code=" + enc(code)
                            + "&client_id=" + enc(clientId)
                            + "&client_secret=" + enc(clientSecret)
                            + "&redirect_uri=" + enc(redirectUri)
                            + "&grant_type=authorization_code"
                            + "&code_verifier=" + enc(verifier));
                    if (!tok.has("access_token")) throw new Exception("token-exchange-failed");

                    JSONObject info = getJson("https://openidconnect.googleapis.com/v1/userinfo",
                            tok.getString("access_token"));
                    JSONObject tokens = new JSONObject();
                    tokens.put("clientId", clientId);
                    tokens.put("clientSecret", clientSecret);
                    tokens.put("accessToken", tok.getString("access_token"));
                    tokens.put("idToken", tok.optString("id_token", ""));
                    tokens.put("refreshToken", tok.optString("refresh_token", ""));
                    tokens.put("expiresAt", System.currentTimeMillis()
                            + tok.optLong("expires_in", 3600) * 1000L);
                    tokens.put("email", info.optString("email", ""));
                    saveTokens(ctx, tokens);

                    JSONObject res = new JSONObject();
                    res.put("done", true);
                    res.put("ok", true);
                    res.put("email", tokens.getString("email"));
                    res.put("idToken", tokens.optString("idToken", ""));
                    res.put("accessToken", tokens.optString("accessToken", ""));
                    pendingResult = res.toString();
                } catch (Exception e) {
                    try {
                        JSONObject res = new JSONObject();
                        res.put("done", true);
                        res.put("ok", false);
                        res.put("error", String.valueOf(e.getMessage()));
                        pendingResult = res.toString();
                    } catch (Exception ignored) {
                        pendingResult = "{\"done\":true,\"ok\":false,\"error\":\"failed\"}";
                    }
                }
            }
        }).start();
    }

    public static String signInResult() {
        return pendingResult != null ? pendingResult : "{\"done\":true,\"ok\":false,\"error\":\"not-started\"}";
    }

    /** Blocking (bridge thread): returns valid access token, refreshing if needed. */
    public static String accessToken(Context ctx) {
        try {
            JSONObject t = loadTokens(ctx);
            if (t == null || t.optString("refreshToken", "").isEmpty()) {
                return "{\"ok\":false,\"error\":\"not-signed-in\"}";
            }
            if (!t.optString("accessToken", "").isEmpty()
                    && t.optLong("expiresAt", 0) > System.currentTimeMillis() + 60000) {
                JSONObject res = new JSONObject();
                res.put("ok", true);
                res.put("accessToken", t.getString("accessToken"));
                res.put("idToken", t.optString("idToken", ""));
                res.put("email", t.optString("email", ""));
                return res.toString();
            }
            JSONObject tok = postForm("https://oauth2.googleapis.com/token",
                    "client_id=" + enc(t.getString("clientId"))
                    + "&client_secret=" + enc(t.getString("clientSecret"))
                    + "&refresh_token=" + enc(t.getString("refreshToken"))
                    + "&grant_type=refresh_token");
            if (!tok.has("access_token")) return "{\"ok\":false,\"error\":\"auth-expired\"}";
            t.put("accessToken", tok.getString("access_token"));
            if (tok.has("id_token")) t.put("idToken", tok.optString("id_token", ""));
            t.put("expiresAt", System.currentTimeMillis() + tok.optLong("expires_in", 3600) * 1000L);
            saveTokens(ctx, t);
            JSONObject res = new JSONObject();
            res.put("ok", true);
            res.put("accessToken", t.getString("accessToken"));
            res.put("idToken", t.optString("idToken", ""));
            res.put("email", t.optString("email", ""));
            return res.toString();
        } catch (Exception e) {
            return "{\"ok\":false,\"error\":\"network\"}";
        }
    }

    public static String signOut(final Context ctx) {
        final JSONObject t = loadTokens(ctx);
        clearTokens(ctx);
        if (t != null && !t.optString("refreshToken", "").isEmpty()) {
            new Thread(new Runnable() {
                @Override public void run() {
                    try {
                        postForm("https://oauth2.googleapis.com/revoke",
                                "token=" + enc(t.getString("refreshToken")));
                    } catch (Exception ignored) { /* best effort */ }
                }
            }).start();
        }
        return "{\"ok\":true}";
    }

    // ------------------------------------------------------------- storage

    private static void saveTokens(Context ctx, JSONObject tokens) throws Exception {
        SecretKey key = getOrCreateKey();
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key);
        byte[] iv = cipher.getIV();
        byte[] encrypted = cipher.doFinal(tokens.toString().getBytes(StandardCharsets.UTF_8));
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        prefs.edit()
                .putString("iv", Base64.encodeToString(iv, Base64.NO_WRAP))
                .putString("data", Base64.encodeToString(encrypted, Base64.NO_WRAP))
                .apply();
    }

    private static JSONObject loadTokens(Context ctx) {
        try {
            SharedPreferences prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            String ivB64 = prefs.getString("iv", null);
            String dataB64 = prefs.getString("data", null);
            if (ivB64 == null || dataB64 == null) return null;
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(),
                    new GCMParameterSpec(128, Base64.decode(ivB64, Base64.NO_WRAP)));
            byte[] plain = cipher.doFinal(Base64.decode(dataB64, Base64.NO_WRAP));
            return new JSONObject(new String(plain, StandardCharsets.UTF_8));
        } catch (Exception e) {
            return null;
        }
    }

    private static void clearTokens(Context ctx) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply();
    }

    private static SecretKey getOrCreateKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) {
            return ((KeyStore.SecretKeyEntry) ks.getEntry(KEY_ALIAS, null)).getSecretKey();
        }
        KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build());
        return gen.generateKey();
    }

    // ---------------------------------------------------------------- http

    private static JSONObject postForm(String url, String body) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setRequestMethod("POST");
        conn.setDoOutput(true);
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(15000);
        conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        conn.setRequestProperty("Content-Length", String.valueOf(bytes.length));
        OutputStream out = conn.getOutputStream();
        out.write(bytes);
        out.flush();
        out.close();
        return readJson(conn);
    }

    private static JSONObject getJson(String url, String accessToken) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(15000);
        conn.setRequestProperty("Authorization", "Bearer " + accessToken);
        return readJson(conn);
    }

    private static JSONObject readJson(HttpURLConnection conn) throws Exception {
        int status = conn.getResponseCode();
        InputStream in = status >= 200 && status < 300 ? conn.getInputStream() : conn.getErrorStream();
        if (in == null) return new JSONObject();
        BufferedReader reader = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8));
        StringBuilder sb = new StringBuilder();
        String line;
        while ((line = reader.readLine()) != null) sb.append(line);
        reader.close();
        try {
            return new JSONObject(sb.toString());
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    // -------------------------------------------------------------- helpers

    private static String enc(String s) throws Exception {
        return URLEncoder.encode(s, "UTF-8");
    }

    private static byte[] randomBytes(int n) {
        byte[] b = new byte[n];
        new SecureRandom().nextBytes(b);
        return b;
    }

    private static byte[] sha256(byte[] data) throws Exception {
        return MessageDigest.getInstance("SHA-256").digest(data);
    }

    private static String b64url(byte[] data) {
        return Base64.encodeToString(data, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
    }
}
