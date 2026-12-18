// ============================================================================
// يومي | Youmy — Electron preload bridge
// ----------------------------------------------------------------------------
// Exposes window.YoumyNative with the same shape the Android wrapper
// provides, so the shared web core can call one API everywhere and check
// `platform` / capability results for the differences:
//
//   YoumyNative.platform                  -> "windows"
//   YoumyNative.isNative                  -> true
//   YoumyNative.scheduleNotification({ id, title, body, at, actions })
//       -> Promise<{ ok, scheduledInMs? }>   (at: epoch ms or ISO string;
//          actions: [{ id, label }] e.g. done / snooze-hour / snooze-tomorrow)
//   YoumyNative.cancelNotification(id)    -> Promise<{ ok, cancelled }>
//   YoumyNative.notifyNow({ title, body, actions }) -> Promise<{ ok }>
//   YoumyNative.onNotificationAction(cb)  -> cb({ id, actionId }) on button tap
//   YoumyNative.openMaps({ url } | { query } | { lat, lng }) -> Promise<{ ok }>
//   YoumyNative.downloadFile({ filename, base64 } | { filename, text })
//       -> Promise<{ ok, path? , cancelled? }>  (native save dialog)
//   YoumyNative.getInstalledApps()        -> Promise<[]>  (Android-only feature)
//   YoumyNative.startFocus(options)       -> Promise<{ ok:false, supported:false,
//                                              message }> (Android-only)
//   YoumyNative.biometricUnlock()         -> Promise<false> (PIN is used here)
//   YoumyNative.getAppVersion()           -> Promise<string>  e.g. "1.1.0"
//   YoumyNative.checkForUpdates()         -> Promise<{ status, version?, message? }>
//        status: "not-configured" (placeholder GitHub owner / folder copy /
//                dev run — auto-update off), "available", "up-to-date",
//                "ready" (already downloaded), or "error" (never throws).
//                Extra args (owner, repo, silent — used by the Android
//                bridge) are accepted and ignored here: Windows reads its
//                config from package.json build.publish / app-update.yml.
//   YoumyNative.onUpdateEvent(cb)         -> cb({ type, version?, percent?,
//                                              message? }); type is one of
//        "available" | "downloading" | "downloaded" | "error" |
//        "not-available". Returns an unsubscribe function. The last event
//        is replayed once on subscribe so a late-registering page still
//        learns an update already downloaded.
//
// If the Android bridge shape differs in names, adapt HERE (and in main.js
// IPC) rather than in the web core — this file is the compatibility layer.
// ============================================================================

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("YoumyNative", {
  platform: "windows",
  isNative: true,

  scheduleNotification: (payload) =>
    ipcRenderer.invoke("youmy:schedule-notification", payload || {}),

  cancelNotification: (id) => ipcRenderer.invoke("youmy:cancel-notification", id),

  notifyNow: (payload) => ipcRenderer.invoke("youmy:notify-now", payload || {}),

  onNotificationAction: (callback) => {
    if (typeof callback !== "function") return () => {};
    const listener = (_event, data) => callback(data);
    ipcRenderer.on("youmy:notification-action", listener);
    return () => ipcRenderer.removeListener("youmy:notification-action", listener);
  },

  openMaps: (payload) => ipcRenderer.invoke("youmy:open-maps", payload || {}),

  downloadFile: (payload) => ipcRenderer.invoke("youmy:download-file", payload || {}),

  // --- Honest Android-only capabilities ------------------------------------
  // Listing/blocking other apps and fingerprint unlock are phone features.
  // Return empty/false with a clear message instead of pretending.
  getInstalledApps: () => ipcRenderer.invoke("youmy:get-installed-apps"),

  startFocus: (options) => ipcRenderer.invoke("youmy:start-focus", options || {}),

  biometricUnlock: () => ipcRenderer.invoke("youmy:biometric-unlock"),

  // --- Google sign-in for Firebase (system browser + loopback + PKCE) ---
  // googleSignIn resolves {ok, email, accessToken, idToken}; the web core
  // hands idToken to Firebase Auth (see app/js/cloud-sync.js).
  googleSignIn: (clientId, clientSecret) =>
    ipcRenderer.invoke("youmy:google-sign-in", { clientId, clientSecret }),
  googleAccessToken: () => ipcRenderer.invoke("youmy:google-access-token"),
  googleSignOut: () => ipcRenderer.invoke("youmy:google-sign-out"),

  // --- Auto-update (electron-updater + GitHub Releases, NSIS installs) ---
  getAppVersion: () => ipcRenderer.invoke("youmy:get-app-version"),

  checkForUpdates: () => ipcRenderer.invoke("youmy:check-for-updates"),

  onUpdateEvent: (callback) => {
    if (typeof callback !== "function") return () => {};
    let lastSignature = "";
    const deliver = (data) => {
      if (!data || typeof data !== "object") return;
      // Skip an exact repeat (live event racing the last-event replay).
      const signature = JSON.stringify(data);
      if (signature === lastSignature) return;
      lastSignature = signature;
      try { callback(data); } catch (e) { /* renderer callback errors stay there */ }
    };
    const listener = (_event, data) => deliver(data);
    ipcRenderer.on("youmy:update-event", listener);
    ipcRenderer
      .invoke("youmy:get-last-update-event")
      .then((last) => { if (last) deliver(last); })
      .catch(() => {});
    return () => ipcRenderer.removeListener("youmy:update-event", listener);
  },
});
