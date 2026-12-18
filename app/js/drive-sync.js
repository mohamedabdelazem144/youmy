/* ==========================================================================
   Youmy — Google Drive sync («زي الواتس»: sign in with Gmail, data syncs)
   --------------------------------------------------------------------------
   - One button: «سجّل دخولك بالجيميل». No keys, no setup screens.
   - State JSON lives in Drive's hidden appDataFolder (scope
     drive.appdata — Youmy can only see its own hidden folder, never the
     rest of Mohamed's Drive). File: youmy-state.json, with
     appProperties.updatedAt mirroring db.updatedAt for cheap comparison.
   - OAuth itself is done by the native wrapper (system browser + loopback
     redirect + PKCE; refresh token stored encrypted on-device):
       Windows: YoumyNative.googleSignIn / googleAccessToken / googleSignOut
                (Promises, see windows/main.js + preload.js)
       Android: YoumyNative.googleSignInStart + googleSignInResult (poll)
                + googleAccessToken / googleSignOut (JSON strings,
                see android GoogleAuth.java)
   - Merge: last-write-wins by db.updatedAt (same rule the old sync used).
   - Push: debounced after every save (store.js calls Y.syncAuto).
     Pull: on boot, on window focus / visibility, and on «زامن دلوقتي».
   - Offline: everything keeps working locally; sync retries on next
     save/focus when internet returns.
   ========================================================================== */
(function () {
  'use strict';
  var META_KEY = 'youmy_drive_sync_v1';
  var FILE_NAME = 'youmy-state.json';
  var DRIVE = 'https://www.googleapis.com/drive/v3';
  var UPLOAD = 'https://www.googleapis.com/upload/drive/v3';

  function cfg() { return window.YOUMY_GOOGLE || {}; }
  Y.driveConfigured = function () { return !!(cfg().clientId && cfg().clientSecret); };

  function meta() {
    try { return JSON.parse(localStorage.getItem(META_KEY)) || {}; } catch (e) { return {}; }
  }
  function setMeta(patch) {
    var m = meta();
    Object.keys(patch).forEach(function (k) { m[k] = patch[k]; });
    try { localStorage.setItem(META_KEY, JSON.stringify(m)); } catch (e) {}
    return m;
  }
  /* {configured, connected, email, lastSyncAt} for the settings card */
  Y.driveStatus = function () {
    var m = meta();
    return {
      configured: Y.driveConfigured(),
      connected: !!m.email,
      email: m.email || '',
      lastSyncAt: m.lastSyncAt || 0
    };
  };

  /* ---------- native bridge normalisation (Windows Promise / Android JSON) ---------- */
  function native() { return window.YoumyNative || null; }
  function asPromise(v) {
    if (v && typeof v.then === 'function') return v;
    if (typeof v === 'string') { try { return Promise.resolve(JSON.parse(v)); } catch (e) { return Promise.resolve(null); } }
    return Promise.resolve(v || null);
  }
  function bridgeSignIn() {
    var n = native();
    if (!n) return Promise.reject(new Error('no-native'));
    if (n.googleSignIn) return asPromise(n.googleSignIn(cfg().clientId, cfg().clientSecret));
    if (n.googleSignInStart) { /* Android: browser opens, poll for result */
      n.googleSignInStart(cfg().clientId, cfg().clientSecret);
      return new Promise(function (resolve, reject) {
        var tries = 0;
        var iv = setInterval(function () {
          tries++;
          var r = null;
          try { r = JSON.parse(n.googleSignInResult() || 'null'); } catch (e) {}
          if (r && r.done) {
            clearInterval(iv);
            if (r.ok) resolve(r); else reject(new Error(r.error || 'sign-in-failed'));
          } else if (tries > 300) { /* 5 minutes */
            clearInterval(iv);
            reject(new Error('timeout'));
          }
        }, 1000);
      });
    }
    return Promise.reject(new Error('no-native'));
  }
  function bridgeAccessToken() {
    var n = native();
    if (!n || !n.googleAccessToken) return Promise.reject(new Error('no-native'));
    return asPromise(n.googleAccessToken()).then(function (r) {
      if (!r || !r.ok || !r.accessToken) throw new Error((r && r.error) || 'not-signed-in');
      if (r.email) setMeta({ email: r.email });
      return r.accessToken;
    });
  }

  /* ---------- Drive REST (appDataFolder only) ---------- */
  function api(token, url, opts) {
    opts = opts || {};
    opts.headers = Object.assign({ Authorization: 'Bearer ' + token }, opts.headers || {});
    return fetch(url, opts).then(function (res) {
      if (res.status === 401) throw new Error('auth-expired');
      if (!res.ok) throw new Error('drive-' + res.status);
      return res;
    });
  }
  function findFile(token) {
    var q = encodeURIComponent("name='" + FILE_NAME + "' and trashed=false");
    var url = DRIVE + '/files?spaces=appDataFolder&q=' + q +
      '&fields=' + encodeURIComponent('files(id,modifiedTime,appProperties)') + '&pageSize=1';
    return api(token, url).then(function (r) { return r.json(); }).then(function (j) {
      var f = j.files && j.files[0];
      if (!f) return null;
      return {
        id: f.id,
        updatedAt: Number((f.appProperties && f.appProperties.updatedAt) || 0) ||
          new Date(f.modifiedTime || 0).getTime() || 0
      };
    });
  }
  function downloadState(token, fileId) {
    return api(token, DRIVE + '/files/' + encodeURIComponent(fileId) + '?alt=media')
      .then(function (r) { return r.json(); });
  }
  function uploadState(token, fileId) {
    var body = JSON.stringify(Y.db);
    var props = { updatedAt: String(Y.db.updatedAt || Date.now()) };
    if (fileId) {
      /* media update, then stamp appProperties so other devices can compare */
      return api(token, UPLOAD + '/files/' + encodeURIComponent(fileId) + '?uploadType=media', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: body
      }).then(function () {
        return api(token, DRIVE + '/files/' + encodeURIComponent(fileId), {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ appProperties: props })
        });
      }).then(function () { return fileId; });
    }
    var boundary = 'youmy' + Date.now().toString(36);
    var multipart =
      '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' +
      JSON.stringify({ name: FILE_NAME, parents: ['appDataFolder'], appProperties: props }) +
      '\r\n--' + boundary + '\r\nContent-Type: application/json\r\n\r\n' + body +
      '\r\n--' + boundary + '--';
    return api(token, UPLOAD + '/files?uploadType=multipart', {
      method: 'POST',
      headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
      body: multipart
    }).then(function (r) { return r.json(); }).then(function (j) { return j.id; });
  }

  /* ---------- sync engine (last-write-wins by db.updatedAt) ---------- */
  var syncing = false, syncQueued = false;
  Y.syncNow = function () {
    if (!Y.driveConfigured() || !meta().email) return Promise.resolve('off');
    if (syncing) { syncQueued = true; return Promise.resolve('busy'); }
    syncing = true;
    return bridgeAccessToken().then(function (token) {
      return findFile(token).then(function (remote) {
        if (remote && remote.updatedAt > (Y.db.updatedAt || 0)) {
          return downloadState(token, remote.id).then(function (data) {
            if (!data || data.version !== 1 || !data.settings) throw new Error('bad-remote');
            Y.replaceDb(data);
            if (Y.applyTheme) Y.applyTheme();
            if (Y.scheduleAll) Y.scheduleAll();
            if (Y.rerender) Y.rerender();
            setMeta({ lastSyncAt: Date.now(), fileId: remote.id });
            return 'pulled';
          });
        }
        if (!remote || (Y.db.updatedAt || 0) > remote.updatedAt) {
          return uploadState(token, remote && remote.id).then(function (id) {
            setMeta({ lastSyncAt: Date.now(), fileId: id });
            return 'pushed';
          });
        }
        setMeta({ lastSyncAt: Date.now(), fileId: remote.id });
        return 'uptodate';
      });
    }).then(function (res) {
      syncing = false;
      if (syncQueued) { syncQueued = false; return Y.syncNow(); }
      return res;
    }).catch(function (e) {
      syncing = false;
      if (e && e.message === 'auth-expired') setMeta({ email: '' });
      throw e;
    });
  };

  var autoTimer = null;
  Y.syncAuto = function () { /* called by store.js after every save (debounced there) */
    if (!Y.driveConfigured() || !meta().email) return;
    clearTimeout(autoTimer);
    autoTimer = setTimeout(function () { Y.syncNow().catch(function () {}); }, 4000);
  };

  /* ---------- sign in / out ---------- */
  Y.driveSignIn = function () {
    if (!Y.driveConfigured()) return Promise.reject(new Error('not-configured'));
    return bridgeSignIn().then(function (r) {
      if (!r || !r.ok) throw new Error((r && r.error) || 'sign-in-failed');
      setMeta({ email: r.email || '' });
      return Y.syncNow().then(function (res) { return { email: r.email || '', result: res }; });
    });
  };
  Y.driveSignOut = function () {
    var n = native();
    var p = (n && n.googleSignOut) ? asPromise(n.googleSignOut()).catch(function () {}) : Promise.resolve();
    return p.then(function () {
      try { localStorage.removeItem(META_KEY); } catch (e) {}
      return true;
    });
  };

  /* ---------- boot / focus pull ---------- */
  var lastFocusPull = 0;
  function pullOnFocus() {
    if (Date.now() - lastFocusPull < 30000) return;
    lastFocusPull = Date.now();
    Y.syncNow().catch(function () {});
  }
  Y.driveBoot = function () {
    if (!Y.driveConfigured() || !meta().email) return;
    pullOnFocus();
    window.addEventListener('focus', pullOnFocus);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) pullOnFocus();
    });
  };
})();
