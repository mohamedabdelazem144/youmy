// ============================================================================
// يومي | Youmy — Electron main process (Windows wrapper) — hardened v2
// ----------------------------------------------------------------------------
// v2 fixes for "double-click, nothing happens" on Mohamed's Windows 10:
//   1. app.setName() must NOT contain "|" — it is an illegal character in
//      Windows folder names, and Electron builds the userData/profile path
//      from the app name (%APPDATA%\<name>). "يومي | Youmy" made profile
//      creation fail before any window could appear = silent death.
//      Internal name is now plain "Youmy"; the window title stays Arabic.
//   2. Single-instance lock removed (a stuck first run silently quit every
//      later launch).
//   3. Hardware acceleration disabled (GPU-driver crashes are a classic
//      silent Electron death on older laptops).
//   4. Startup is wrapped in try/catch with a log file (youmy-log.txt next
//      to the exe, else userData, else Desktop) + dialog.showErrorBox, so
//      any future failure is VISIBLE instead of nothing happening.
//   5. Lifecycle milestones are logged: start, ready, window created,
//      page loaded / failed.
// All IPC features from v1 are kept unchanged below.
// ============================================================================

const { app, BrowserWindow, Notification, ipcMain, shell, dialog } = require("electron");
const fs = require("fs");
const os = require("os");
const path = require("path");

const APP_TITLE = "يومي | Youmy"; // window title / notifications only
const APP_NAME = "Youmy"; // internal: folder-safe, no "|" or Arabic path issues

// --- Logging (best-effort, never throws) -----------------------------------
let logFile = null;
function logCandidates() {
  const dirs = [];
  try { dirs.push(path.dirname(process.execPath)); } catch (e) {}
  try { dirs.push(app.getPath("userData")); } catch (e) {}
  try { dirs.push(path.join(os.homedir(), "Desktop")); } catch (e) {}
  try { dirs.push(os.tmpdir()); } catch (e) {}
  return dirs.map((d) => path.join(d, "youmy-log.txt"));
}
function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  try { process.stdout.write(line); } catch (e) {}
  if (logFile) {
    try { fs.appendFileSync(logFile, line); return; } catch (e) { logFile = null; }
  }
  for (const candidate of logCandidates()) {
    try {
      fs.mkdirSync(path.dirname(candidate), { recursive: true });
      fs.appendFileSync(candidate, line);
      logFile = candidate;
      return;
    } catch (e) { /* try next candidate */ }
  }
}

let errorShown = false;
function fatal(context, err) {
  const detail = err && err.stack ? err.stack : String(err);
  log(`FATAL (${context}): ${detail}`);
  if (!errorShown) {
    errorShown = true;
    try {
      dialog.showErrorBox(
        APP_TITLE,
        "حصلت مشكلة والبرنامج مقدرش يفتح.\n\n" +
          context + ": " + (err && err.message ? err.message : String(err)) +
          "\n\nتفاصيل أكتر في ملف youmy-log.txt" +
          (logFile ? " (" + logFile + ")" : " جنب البرنامج أو على سطح المكتب") +
          "\nابعت صورة الرسالة دي أو ملف اللوج عشان نصلحها."
      );
    } catch (e) { /* dialog unavailable before ready on some builds */ }
  }
}
process.on("uncaughtException", (err) => fatal("uncaughtException", err));
process.on("unhandledRejection", (err) => fatal("unhandledRejection", err));

// --- App identity / paths (folder-safe!) ------------------------------------
try {
  app.setName(APP_NAME);
  // Explicit userData under %APPDATA%\Youmy — never derived from a title
  // containing characters Windows forbids in folder names.
  app.setPath("userData", path.join(app.getPath("appData"), APP_NAME));
} catch (e) {
  log("setName/setPath warning: " + (e && e.message));
}
if (process.platform === "win32") {
  try { app.setAppUserModelId("com.mohamedabdo.youmy"); } catch (e) {}
}

// --- GPU hardening -----------------------------------------------------------
try {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch("disable-gpu");
  app.commandLine.appendSwitch("disable-gpu-sandbox");
} catch (e) {
  log("GPU hardening warning: " + (e && e.message));
}

log(
  `start: electron=${process.versions.electron} chrome=${process.versions.chrome} ` +
  `node=${process.versions.node} platform=${process.platform} arch=${process.arch} ` +
  `execPath=${process.execPath} packaged=${app.isPackaged}`
);

let mainWindow = null;
// id -> Timeout, for scheduled reminder notifications
const scheduled = new Map();

function resolveIndexHtml() {
  const bundled = path.join(__dirname, "www", "index.html");
  if (fs.existsSync(bundled)) return bundled;
  const dev = path.join(__dirname, "..", "app", "index.html");
  if (fs.existsSync(dev)) return dev;
  return bundled;
}

function createWindow() {
  log("createWindow: creating BrowserWindow");
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 560,
    title: APP_TITLE,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  log("createWindow: window created");

  // Show as soon as first paint is ready; hard fallback so the window can
  // never stay invisible if ready-to-show never fires.
  let shown = false;
  const showOnce = (why) => {
    if (shown || !mainWindow || mainWindow.isDestroyed()) return;
    shown = true;
    log("window shown (" + why + ")");
    mainWindow.show();
    mainWindow.focus();
  };
  mainWindow.once("ready-to-show", () => showOnce("ready-to-show"));
  setTimeout(() => showOnce("fallback-timeout"), 4000);

  const indexHtml = resolveIndexHtml();
  log("loading: " + indexHtml + " exists=" + fs.existsSync(indexHtml));
  mainWindow.loadFile(indexHtml).catch((err) => fatal("loadFile", err));

  mainWindow.webContents.on("did-finish-load", () => log("page loaded OK"));
  mainWindow.webContents.on("did-fail-load", (_e, code, desc, url) => {
    log(`page FAILED to load: code=${code} desc=${desc} url=${url}`);
    showOnce("did-fail-load");
  });
  mainWindow.webContents.on("render-process-gone", (_e, details) => {
    log("render-process-gone: " + JSON.stringify(details));
  });
  mainWindow.webContents.on("console-message", (_e, level, message) => {
    if (level >= 2) log("renderer console[" + level + "]: " + message);
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (/^https?:\/\//i.test(url)) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  mainWindow.on("closed", () => {
    log("window closed");
    mainWindow = null;
  });
}

try {
  app.whenReady().then(() => {
    log("app ready");
    try {
      createWindow();
    } catch (err) {
      fatal("createWindow", err);
    }
    // Auto-update setup must never take the app down with it.
    try {
      setupAutoUpdate();
    } catch (err) {
      log("update: setup threw (ignored): " + (err && err.message));
    }
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        try { createWindow(); } catch (err) { fatal("activate/createWindow", err); }
      }
    });
  }).catch((err) => fatal("whenReady", err));
} catch (err) {
  fatal("startup", err);
}

app.on("window-all-closed", () => {
  log("window-all-closed: quitting");
  app.quit();
});

// ---------------------------------------------------------------------------
// Auto-update (electron-updater + GitHub Releases)
// ----------------------------------------------------------------------------
// The GitHub owner/repo is edited in ONE place: windows/package.json
// "build.publish". From there electron-builder generates
// resources/app-update.yml (NSIS target only) and scripts/copy-app.js
// generates www/js/update-config.js for the web core.
//
// Why the owner is read from app-update.yml first: electron-builder strips
// the whole "build" key from the package.json inside the packaged app, so
// require("./package.json").build.publish is undefined once packaged.
// package.json is still read as the fallback (dev runs, where it is intact).
//
// Auto-update stays OFF (log only, checkForUpdates -> "not-configured") when:
//   - the app is not packaged (dev run), or
//   - the owner is still the YOUR_GITHUB_USERNAME placeholder / missing, or
//   - there is no app-update.yml — i.e. the folder (dir) copy Mohamed unzips
//     manually. Auto-update only works for the NSIS-installed copy; the
//     first GitHub release is installed once from its installer exe, after
//     that updates download + install automatically.
// Errors never crash the app and never show scary dialogs: they are logged
// to youmy-log.txt, forwarded to the renderer as { type: "error" }, and a
// manual check resolves { status: "error", message } instead of throwing.
// Renderer bridge (preload.js): getAppVersion / checkForUpdates /
// onUpdateEvent with events { type, version?, percent?, message? }.
// ---------------------------------------------------------------------------
const UPDATE_PLACEHOLDER_OWNER = "YOUR_GITHUB_USERNAME";
let autoUpdater = null;
let updateSetupDone = false;
let updateState = { configured: false, reason: "not-initialised", owner: "", repo: "" };
let lastUpdateEvent = null;
let downloadedVersion = "";
let downloadedDialogShownFor = "";
let updateCheckInFlight = null;
let lastLoggedProgressBucket = -1;

function readPublishConfig() {
  // 1) Packaged NSIS build: resources/app-update.yml, generated by
  //    electron-builder from package.json build.publish.
  try {
    const ymlPath = path.join(process.resourcesPath || "", "app-update.yml");
    if (fs.existsSync(ymlPath)) {
      const yml = fs.readFileSync(ymlPath, "utf8");
      const ownerMatch = yml.match(/^owner:\s*['"]?([^'"\r\n]+)['"]?\s*$/m);
      const repoMatch = yml.match(/^repo:\s*['"]?([^'"\r\n]+)['"]?\s*$/m);
      return {
        owner: ownerMatch ? ownerMatch[1].trim() : "",
        repo: repoMatch ? repoMatch[1].trim() : "",
        source: "app-update.yml",
        hasAppUpdateYml: true,
      };
    }
  } catch (e) {
    log("update: reading app-update.yml failed: " + (e && e.message));
  }
  // 2) Dev fallback: package.json build.publish (stripped once packaged).
  try {
    const pkg = require("./package.json");
    const pub =
      pkg && pkg.build && Array.isArray(pkg.build.publish)
        ? pkg.build.publish[0]
        : null;
    if (pub) {
      return {
        owner: String(pub.owner || ""),
        repo: String(pub.repo || ""),
        source: "package.json",
        hasAppUpdateYml: false,
      };
    }
  } catch (e) { /* fall through to none */ }
  return { owner: "", repo: "", source: "none", hasAppUpdateYml: false };
}

function evaluateUpdateConfig() {
  const info = readPublishConfig();
  if (!app.isPackaged) {
    return { ...info, configured: false, reason: "dev run (not packaged)" };
  }
  if (!info.owner || info.owner === UPDATE_PLACEHOLDER_OWNER) {
    return {
      ...info,
      configured: false,
      reason:
        "GitHub owner not set yet (still " + UPDATE_PLACEHOLDER_OWNER +
        " in windows/package.json build.publish)",
    };
  }
  if (!info.hasAppUpdateYml) {
    return {
      ...info,
      configured: false,
      reason:
        "no app-update.yml (folder/portable copy — auto-update needs " +
        "the NSIS-installed copy)",
    };
  }
  return { ...info, configured: true, reason: "ok" };
}

function sendUpdateEvent(event) {
  lastUpdateEvent = event;
  if (event.type !== "downloading") {
    log("update: event " + JSON.stringify(event));
  }
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("youmy:update-event", event);
    }
  } catch (e) {
    log("update: forwarding event failed: " + (e && e.message));
  }
}

// Minimal semver compare: returns >0 when a is newer than b.
function compareVersions(a, b) {
  const pa = String(a).split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

async function promptInstallUpdate(version) {
  if (downloadedDialogShownFor === version) return;
  downloadedDialogShownFor = version;
  try {
    const options = {
      type: "info",
      title: APP_TITLE,
      message: "فيه تحديث جديد جاهز",
      detail:
        (version ? "الإصدار " + version + " اتنزّل وجاهز للتثبيت.\n" : "") +
        "لو اخترت «بعدين» التحديث هيتثبت لوحده لما تقفل البرنامج.",
      buttons: ["إعادة تشغيل وتثبيت التحديث", "بعدين"],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    };
    const result =
      mainWindow && !mainWindow.isDestroyed()
        ? await dialog.showMessageBox(mainWindow, options)
        : await dialog.showMessageBox(options);
    log("update: install dialog choice=" + result.response);
    if (result.response === 0 && autoUpdater) {
      log("update: quitAndInstall");
      try {
        autoUpdater.quitAndInstall(false, true);
      } catch (e) {
        log("update: quitAndInstall failed: " + (e && e.message));
      }
    }
  } catch (err) {
    log("update: install dialog failed: " + (err && err.message));
  }
}

function setupAutoUpdate() {
  if (updateSetupDone) return;
  updateSetupDone = true;
  try {
    updateState = evaluateUpdateConfig();
    log(
      `update: version=${app.getVersion()} packaged=${app.isPackaged} ` +
      `owner=${updateState.owner || "(none)"} repo=${updateState.repo || "(none)"} ` +
      `source=${updateState.source} configured=${updateState.configured} ` +
      `(${updateState.reason})`
    );
    if (!updateState.configured) {
      log("update: auto-update OFF — " + updateState.reason);
      return;
    }

    autoUpdater = require("electron-updater").autoUpdater;
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.logger = {
      info: (m) => log("update[updater]: " + m),
      warn: (m) => log("update[updater] warn: " + m),
      error: (m) => log("update[updater] error: " + m),
      debug: (m) => log("update[updater] debug: " + m),
    };

    autoUpdater.on("checking-for-update", () => log("update: checking…"));
    autoUpdater.on("update-available", (info) => {
      sendUpdateEvent({ type: "available", version: info && info.version });
    });
    autoUpdater.on("update-not-available", (info) => {
      sendUpdateEvent({
        type: "not-available",
        version: (info && info.version) || app.getVersion(),
      });
    });
    autoUpdater.on("download-progress", (progress) => {
      const percent = Math.max(
        0,
        Math.min(100, Math.round((progress && progress.percent) || 0))
      );
      const bucket = Math.floor(percent / 25);
      if (bucket !== lastLoggedProgressBucket) {
        lastLoggedProgressBucket = bucket;
        log("update: downloading " + percent + "%");
      }
      sendUpdateEvent({ type: "downloading", percent });
    });
    autoUpdater.on("update-downloaded", (info) => {
      downloadedVersion = (info && info.version) || "";
      sendUpdateEvent({ type: "downloaded", version: downloadedVersion });
      promptInstallUpdate(downloadedVersion).catch(() => {});
    });
    // Having this listener also keeps updater errors from ever surfacing
    // as uncaught exceptions / the fatal-error dialog.
    autoUpdater.on("error", (err) => {
      log("update: error: " + (err && err.stack ? err.stack : String(err)));
      sendUpdateEvent({
        type: "error",
        message: String((err && err.message) || err),
      });
    });

    // First check a few seconds after launch, once the window is up.
    setTimeout(() => {
      runUpdateCheck("startup").catch(() => {});
    }, 5000);
  } catch (err) {
    // A broken updater must never break the app itself.
    log(
      "update: setup failed, app continues without auto-update: " +
        (err && err.stack ? err.stack : String(err))
    );
    autoUpdater = null;
    updateState = { configured: false, reason: "setup-error", owner: "", repo: "" };
  }
}

async function runUpdateCheck(source) {
  if (!updateSetupDone) {
    try { setupAutoUpdate(); } catch (e) { /* logged inside */ }
  }
  if (downloadedVersion) {
    return { status: "ready", version: downloadedVersion };
  }
  if (!autoUpdater || !updateState.configured) {
    log("update: check skipped (" + source + ") — " + updateState.reason);
    return {
      status: "not-configured",
      version: app.getVersion(),
      message: updateState.reason,
    };
  }
  if (updateCheckInFlight) return updateCheckInFlight;

  updateCheckInFlight = (async () => {
    try {
      log("update: check started (" + source + ")");
      const result = await autoUpdater.checkForUpdates();
      const version =
        result && result.updateInfo && result.updateInfo.version;
      if (version && compareVersions(version, app.getVersion()) > 0) {
        log("update: newer version available: " + version);
        return { status: "available", version };
      }
      log("update: already on the latest version (" + app.getVersion() + ")");
      return { status: "up-to-date", version: app.getVersion() };
    } catch (err) {
      log(
        "update: check failed (" + source + "): " +
          (err && err.stack ? err.stack : String(err))
      );
      return {
        status: "error",
        version: app.getVersion(),
        message: String((err && err.message) || err),
      };
    } finally {
      updateCheckInFlight = null;
    }
  })();
  return updateCheckInFlight;
}

ipcMain.handle("youmy:get-app-version", () => String(app.getVersion() || ""));

ipcMain.handle("youmy:check-for-updates", async () => {
  try {
    return await runUpdateCheck("manual");
  } catch (err) {
    return {
      status: "error",
      version: app.getVersion(),
      message: String((err && err.message) || err),
    };
  }
});

// Lets a page that subscribes late (onUpdateEvent in preload) still learn
// about an update that already downloaded before it registered.
ipcMain.handle("youmy:get-last-update-event", () => lastUpdateEvent);

// ---------------------------------------------------------------------------
// Reminder notifications (scheduled from the web core via preload bridge)
// payload: { id, title, body, at (epoch ms or ISO string),
//            actions?: [{ id, label }] }  e.g. خلصت / أجّلني ساعة / أجّلني لبكره
// Action clicks are sent back to the renderer as 'youmy:notification-action'
// with { id, actionId } so the web core can mark done / snooze.
// NOTE: Electron Notification actions are supported on macOS fully and on
// Windows as toast buttons in recent Electron/Windows versions; where the
// OS ignores them, clicking the notification body still focuses the app.
// ---------------------------------------------------------------------------
function showNotification(payload) {
  if (!Notification.isSupported()) return false;
  const actions = Array.isArray(payload.actions)
    ? payload.actions
        .filter((a) => a && a.id && a.label)
        .slice(0, 3)
        .map((a) => ({ type: "button", text: String(a.label) }))
    : [];

  const notification = new Notification({
    title: String(payload.title || APP_TITLE),
    body: String(payload.body || ""),
    icon: path.join(__dirname, "www", "icon-512.png"),
    actions,
  });

  notification.on("action", (_event, index) => {
    const action = (payload.actions || [])[index];
    if (mainWindow && action) {
      mainWindow.webContents.send("youmy:notification-action", {
        id: payload.id,
        actionId: action.id,
      });
    }
  });
  notification.on("click", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
  notification.show();
  return true;
}

ipcMain.handle("youmy:schedule-notification", (_event, payload) => {
  const id = String(payload?.id ?? "");
  if (!id) return { ok: false, error: "id is required" };

  const at =
    typeof payload.at === "number" ? payload.at : Date.parse(String(payload.at ?? ""));
  const delay = Number.isFinite(at) ? at - Date.now() : 0;

  if (scheduled.has(id)) clearTimeout(scheduled.get(id));

  if (delay <= 0) {
    return { ok: showNotification(payload), firedImmediately: true };
  }
  // setTimeout overflows above ~24.8 days; reminders are near-term, but
  // clamp and re-arm in chunks so a far-future reminder still fires.
  const arm = (remaining) => {
    const chunk = Math.min(remaining, 2_000_000_000);
    const timer = setTimeout(() => {
      if (remaining > chunk) {
        arm(remaining - chunk);
      } else {
        scheduled.delete(id);
        showNotification(payload);
      }
    }, chunk);
    scheduled.set(id, timer);
  };
  arm(delay);
  return { ok: true, scheduledInMs: delay };
});

ipcMain.handle("youmy:cancel-notification", (_event, id) => {
  const key = String(id ?? "");
  if (scheduled.has(key)) {
    clearTimeout(scheduled.get(key));
    scheduled.delete(key);
    return { ok: true, cancelled: true };
  }
  return { ok: true, cancelled: false };
});

ipcMain.handle("youmy:notify-now", (_event, payload) => ({
  ok: showNotification(payload || {}),
}));

// ---------------------------------------------------------------------------
// Open a saved place in the default browser's maps.
// Accepts { url } or { query } / { lat, lng }.
// ---------------------------------------------------------------------------
ipcMain.handle("youmy:open-maps", async (_event, payload) => {
  let url = "";
  if (payload?.url && /^https?:\/\//i.test(payload.url)) {
    url = payload.url;
  } else if (Number.isFinite(payload?.lat) && Number.isFinite(payload?.lng)) {
    url = `https://www.google.com/maps/search/?api=1&query=${payload.lat},${payload.lng}`;
  } else if (payload?.query) {
    url = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
      String(payload.query),
    )}`;
  }
  if (!url) return { ok: false, error: "Provide url, query, or lat/lng" };
  await shell.openExternal(url);
  return { ok: true, url };
});

// ---------------------------------------------------------------------------
// Save a file (book PDF download, backup/export) via the native save dialog.
// payload: { filename, base64 } or { filename, text }
// ---------------------------------------------------------------------------
ipcMain.handle("youmy:download-file", async (_event, payload) => {
  const filename = String(payload?.filename || "youmy-file");
  const result = await dialog.showSaveDialog(mainWindow, {
    title: "حفظ الملف",
    defaultPath: path.join(app.getPath("downloads"), filename),
  });
  if (result.canceled || !result.filePath) return { ok: false, cancelled: true };

  const buffer =
    typeof payload?.base64 === "string"
      ? Buffer.from(payload.base64, "base64")
      : Buffer.from(String(payload?.text ?? ""), "utf8");
  await fs.promises.writeFile(result.filePath, buffer);
  return { ok: true, path: result.filePath };
});

// Honest platform capabilities (mirrored in preload.js):
// installed-app listing / app blocking / fingerprint are Android features.
ipcMain.handle("youmy:get-installed-apps", () => []);
ipcMain.handle("youmy:start-focus", () => ({
  ok: false,
  supported: false,
  message:
    "وضع التركيز وقفل التطبيقات متاح على التليفون (Android) بس، مش على اللاب.",
}));
ipcMain.handle("youmy:biometric-unlock", () => false);

// ---------------------------------------------------------------------------
// Google sign-in for Firebase («سجّل دخولك بالجيميل» — like WhatsApp)
// OAuth 2.0 installed-app flow: system browser + loopback redirect
// (http://127.0.0.1:<random port>, allowed for Desktop clients) + PKCE.
// Scope is only openid/email/profile: the returned id_token is handed to
// Firebase Auth by the web core (signInWithCredential) and data then syncs
// through Firestore — no Drive access is requested or needed.
// Refresh token is stored encrypted with Electron safeStorage (DPAPI on
// Windows) in userData/google-tokens.bin; plain JSON fallback only if
// safeStorage is unavailable (logged). Client ID/secret come from the web
// core config (js/google-config.js) at sign-in time and are kept with the
// tokens so refresh works without the renderer re-sending them.
// ---------------------------------------------------------------------------
const crypto = require("crypto");
const http = require("http");
const https = require("https");
let safeStorage = null;
try { safeStorage = require("electron").safeStorage; } catch (e) {}

const GOOGLE_SCOPE = "openid email profile";
function googleTokenFile() { return path.join(app.getPath("userData"), "google-tokens.bin"); }
function saveGoogleTokens(tokens) {
  const json = JSON.stringify(tokens);
  try {
    if (safeStorage && safeStorage.isEncryptionAvailable()) {
      fs.writeFileSync(googleTokenFile(), safeStorage.encryptString(json));
    } else {
      log("google: safeStorage unavailable, storing tokens unencrypted");
      fs.writeFileSync(googleTokenFile(), json, "utf8");
    }
  } catch (e) { log("google: save tokens failed: " + (e && e.message)); }
}
function loadGoogleTokens() {
  try {
    const raw = fs.readFileSync(googleTokenFile());
    const json = (safeStorage && safeStorage.isEncryptionAvailable() && raw[0] !== 0x7b)
      ? safeStorage.decryptString(raw)
      : raw.toString("utf8");
    return JSON.parse(json);
  } catch (e) { return null; }
}
function clearGoogleTokens() {
  try { fs.unlinkSync(googleTokenFile()); } catch (e) {}
}
function httpsForm(url, params) {
  return new Promise((resolve, reject) => {
    const body = new URLSearchParams(params).toString();
    const req = https.request(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": Buffer.byteLength(body) },
    }, (res) => {
      let data = "";
      res.on("data", (c) => { data += c; });
      res.on("end", () => {
        try { resolve({ status: res.statusCode, json: JSON.parse(data || "{}") }); }
        catch (e) { resolve({ status: res.statusCode, json: {} }); }
      });
    });
    req.on("error", reject);
    req.end(body);
  });
}
function httpsGetJson(url, accessToken) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { Authorization: "Bearer " + accessToken } }, (res) => {
      let data = "";
      res.on("data", (c) => { data += c; });
      res.on("end", () => {
        try { resolve(JSON.parse(data || "{}")); } catch (e) { resolve({}); }
      });
    }).on("error", reject);
  });
}
function b64url(buf) {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

ipcMain.handle("youmy:google-sign-in", async (_event, payload) => {
  const clientId = String((payload && payload.clientId) || "");
  const clientSecret = String((payload && payload.clientSecret) || "");
  if (!clientId || !clientSecret) return { ok: false, error: "not-configured" };
  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());
  const state = b64url(crypto.randomBytes(16));
  try {
    const code = await new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        try {
          const u = new URL(req.url, "http://127.0.0.1");
          const gotCode = u.searchParams.get("code");
          const gotState = u.searchParams.get("state");
          const err = u.searchParams.get("error");
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end("<html dir='rtl'><body style='font-family:sans-serif;text-align:center;padding:40px'>" +
            "<h2>" + (gotCode ? "تمام، سجلت دخولك ✓" : "تسجيل الدخول ما كملش") + "</h2>" +
            "<p>ارجع لبرنامج يومي، وتقدر تقفل الصفحة دي.</p></body></html>");
          server.close();
          if (err) reject(new Error(err));
          else if (!gotCode || gotState !== state) reject(new Error("bad-redirect"));
          else resolve(gotCode);
        } catch (e) { server.close(); reject(e); }
      });
      server.on("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const port = server.address().port;
        const redirectUri = "http://127.0.0.1:" + port;
        googleSignInRedirectUri = redirectUri;
        const authUrl = "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({
          client_id: clientId,
          redirect_uri: redirectUri,
          response_type: "code",
          scope: GOOGLE_SCOPE,
          access_type: "offline",
          prompt: "consent",
          code_challenge: challenge,
          code_challenge_method: "S256",
          state: state,
        }).toString();
        log("google: opening system browser for sign-in");
        shell.openExternal(authUrl);
      });
      setTimeout(() => { try { server.close(); } catch (e) {} reject(new Error("timeout")); }, 5 * 60 * 1000);
    });
    const redirectUri = googleSignInRedirectUri; // set when the loopback server listened
    const tok = await httpsForm("https://oauth2.googleapis.com/token", {
      code: code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
      code_verifier: verifier,
    });
    if (!tok.json.access_token) {
      log("google: token exchange failed status=" + tok.status + " " + JSON.stringify(tok.json));
      return { ok: false, error: "token-exchange-failed:" + (tok.json.error || tok.status) };
    }
    // Log the id_token audience (never the token itself): if Firebase
    // rejects the credential, aud tells us which OAuth client issued it.
    try {
      const payload = JSON.parse(Buffer.from(String(tok.json.id_token || "").split(".")[1] || "", "base64").toString("utf8"));
      log("google: id_token aud=" + (payload.aud || "?") + " iss=" + (payload.iss || "?"));
    } catch (e) { log("google: id_token payload unreadable"); }
    const info = await httpsGetJson("https://openidconnect.googleapis.com/v1/userinfo", tok.json.access_token);
    const tokens = {
      clientId: clientId,
      clientSecret: clientSecret,
      accessToken: tok.json.access_token,
      idToken: tok.json.id_token || "",
      refreshToken: tok.json.refresh_token || "",
      expiresAt: Date.now() + (Number(tok.json.expires_in || 3600) * 1000),
      email: info.email || "",
    };
    saveGoogleTokens(tokens);
    log("google: signed in as " + tokens.email);
    return { ok: true, email: tokens.email, accessToken: tokens.accessToken, idToken: tokens.idToken };
  } catch (e) {
    log("google: sign-in failed: " + (e && e.message));
    return { ok: false, error: String((e && e.message) || e) };
  }
});
let googleSignInRedirectUri = "";

ipcMain.handle("youmy:google-access-token", async () => {
  const t = loadGoogleTokens();
  if (!t || !t.refreshToken) return { ok: false, error: "not-signed-in" };
  if (t.accessToken && t.expiresAt > Date.now() + 60000) {
    return { ok: true, accessToken: t.accessToken, idToken: t.idToken || "", email: t.email || "" };
  }
  try {
    const tok = await httpsForm("https://oauth2.googleapis.com/token", {
      client_id: t.clientId,
      client_secret: t.clientSecret,
      refresh_token: t.refreshToken,
      grant_type: "refresh_token",
    });
    if (!tok.json.access_token) {
      log("google: refresh failed status=" + tok.status);
      return { ok: false, error: "auth-expired" };
    }
    t.accessToken = tok.json.access_token;
    if (tok.json.id_token) t.idToken = tok.json.id_token;
    t.expiresAt = Date.now() + (Number(tok.json.expires_in || 3600) * 1000);
    saveGoogleTokens(t);
    return { ok: true, accessToken: t.accessToken, idToken: t.idToken || "", email: t.email || "" };
  } catch (e) {
    return { ok: false, error: "network" };
  }
});

ipcMain.handle("youmy:google-sign-out", async () => {
  const t = loadGoogleTokens();
  clearGoogleTokens();
  if (t && t.refreshToken) {
    try {
      await httpsForm("https://oauth2.googleapis.com/revoke", { token: t.refreshToken });
    } catch (e) { /* best effort */ }
  }
  log("google: signed out");
  return { ok: true };
});
