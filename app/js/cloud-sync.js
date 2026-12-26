/* ==========================================================================
   Youmy — Firebase cloud sync («زي الواتس»: sign in with Gmail, data syncs)
   --------------------------------------------------------------------------
   - One button: «سجّل دخولك بالجيميل». No keys, no setup screens.
   - Config lives in ONE place: js/firebase-config.js (window.YOUMY_FIREBASE).
     While it is empty the app runs fully local/offline and this file is a
     no-op except for status reporting («لسه بتتجهز»).
   - Firebase compat SDK is loaded dynamically from the gstatic CDN ONLY
     when configured AND online — so first launch offline, or unconfigured,
     never blocks or breaks the local app. (Consequence: the very first
     sign-in needs internet, which sign-in needs anyway.)
   - Sign-in flow:
       Windows/Android (native bridge): the wrapper runs the Google OAuth
         loopback flow (system browser + PKCE, see windows/main.js and
         android GoogleAuth.java) and returns {ok, email, idToken,
         accessToken}. We hand that to Firebase:
         signInWithCredential(GoogleAuthProvider.credential(idToken, accessToken)).
       Plain browser (no native bridge): signInWithPopup(GoogleAuthProvider).
     Auth persistence is LOCAL, so he stays signed in across restarts.
   - Realtime sync: one Firestore doc per user —
       users/{uid}/state/main  { data: "<JSON of db minus cache>", updatedAt }
     An onSnapshot listener applies remote state when it is newer than the
     local db (last-write-wins by updatedAt). Device-local secrets/settings
     are NEVER overwritten by a remote pull: the local PIN hash/salt and
     the local theme/language survive every replaceDb.
     Push: store.js calls Y.syncAuto after every save; we debounce and
     setDoc(..., {merge:true}).
     First sign-in: remote empty -> push local; both exist -> newer wins
     (with a toast when the remote one replaces local data).
   - Offline: Firestore offline persistence is enabled where supported
     (multi-tab / unsupported errors are caught and ignored); writes queue
     and flush when connectivity returns. The local app never waits on us.
   - AI access keys: NO Cloud Functions, NO Blaze plan, NO bank card.
     Keys are created here in the app (only sha256(secret) is stored in
     users/{uid}/aiKeys/{keyId}); an external AI writes proof-carrying
     requests to users/{uid}/aiInbox via the Firestore REST API, the
     security rules verify the proof, and this app processes the inbox
     (merge add/edit, answer read via aiOutbox). See the AI section
     below and Y.aiInstructionsText().
   - Admin: if the ID token carries the custom claim {admin:true},
     Y.cloudStatus().isAdmin is true and Settings shows «انت الأدمن».
     The claim is set server-side only; nothing here can grant it.
   ========================================================================== */
(function () {
  'use strict';

  var SDK_VERSION = '10.14.1';
  var SDK_BASE = 'https://www.gstatic.com/firebasejs/' + SDK_VERSION + '/';
  var META_KEY = 'youmy_cloud_sync_v1';

  function fbCfg() { return window.YOUMY_FIREBASE || {}; }
  function googleCfg() { return window.YOUMY_GOOGLE || {}; }
  Y.cloudConfigured = function () {
    var c = fbCfg();
    return !!(c.apiKey && c.authDomain && c.projectId && c.appId);
  };

  /* ---------- local meta (status display + last-sync stamp) ---------- */
  function meta() {
    try { return JSON.parse(localStorage.getItem(META_KEY)) || {}; } catch (e) { return {}; }
  }
  function setMeta(patch) {
    var m = meta();
    Object.keys(patch).forEach(function (k) { m[k] = patch[k]; });
    try { localStorage.setItem(META_KEY, JSON.stringify(m)); } catch (e) {}
    return m;
  }

  /* ---------- runtime state ---------- */
  var sdkPromise = null;      /* resolves once the compat SDK is loaded */
  var app = null, auth = null, firestore = null;
  var currentUser = null;     /* firebase User or null */
  var isAdmin = false;
  var unsubDoc = null;        /* onSnapshot unsubscribe */
  var applyingRemote = false; /* true while replaceDb from a remote pull */
  var firstSnapshotFor = '';  /* uid whose first snapshot we already handled */
  var statusListeners = [];
  /* Real connectivity: navigator.onLine only says a network interface is
     up (Wi-Fi with no internet still reads "online"). Probe an actual
     endpoint; Y.onlineState is the honest answer the UI shows. */
  Y.onlineState = navigator.onLine !== false;
  var pendingSync = false; /* local changes waiting for internet */
  Y.probeOnline = function () {
    if (navigator.onLine === false) { setOnline(false); return Promise.resolve(false); }
    var ctrl = ('AbortController' in window) ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 5000) : null;
    return fetch('https://www.gstatic.com/generate_204', {
      method: 'GET', mode: 'no-cors', cache: 'no-store',
      signal: ctrl ? ctrl.signal : undefined
    }).then(function () { clearTimeout(timer); setOnline(true); return true; })
      .catch(function () { clearTimeout(timer); setOnline(false); return false; });
  };
  function setOnline(on) {
    var was = Y.onlineState;
    Y.onlineState = !!on;
    if (was === Y.onlineState) return;
    notifyStatus();
    if (Y.onlineState) {
      /* Internet is back: flush anything changed while offline. */
      if (!app && Y.cloudConfigured()) {
        initFirebase().then(function () { if (currentUser) return pushNow(); }).catch(function () {});
      } else if (currentUser) {
        pushNow().then(function () { pendingSync = false; notifyStatus(); }).catch(function () {});
      }
      if (Y.rerender && Y.route && Y.route.page === 'home') Y.rerender();
    }
  }

  function notifyStatus() {
    var st = Y.cloudStatus();
    statusListeners.slice().forEach(function (fn) { try { fn(st); } catch (e) {} });
  }
  /* Settings subscribes so the card updates live (sign-in/out, sync time). */
  Y.onCloudStatus = function (fn) {
    statusListeners.push(fn);
    return function () {
      var i = statusListeners.indexOf(fn);
      if (i >= 0) statusListeners.splice(i, 1);
    };
  };

  /* {configured, connected, email, uid, isAdmin, lastSyncAt, online} */
  Y.cloudStatus = function () {
    var m = meta();
    return {
      configured: Y.cloudConfigured(),
      connected: !!currentUser,
      email: (currentUser && currentUser.email) || m.email || '',
      uid: (currentUser && currentUser.uid) || '',
      isAdmin: !!isAdmin,
      lastSyncAt: m.lastSyncAt || 0,
      online: Y.onlineState !== false,
      pendingSync: pendingSync
    };
  };

  /* ---------- SDK loading (configured + online only) ---------- */
  function loadSdk() {
    if (window.firebase && window.firebase.auth && window.firebase.firestore) {
      return Promise.resolve(window.firebase);
    }
    if (sdkPromise) return sdkPromise;
    var files = [
      'firebase-app-compat.js',
      'firebase-auth-compat.js',
      'firebase-firestore-compat.js'
    ];
    sdkPromise = files.reduce(function (p, f) {
      return p.then(function () { return Y.loadScript(SDK_BASE + f); });
    }, Promise.resolve()).then(function () {
      if (!window.firebase) throw new Error('sdk-missing');
      return window.firebase;
    }).catch(function (e) {
      sdkPromise = null; /* allow a retry when back online */
      throw e;
    });
    return sdkPromise;
  }

  function initFirebase() {
    if (app) return Promise.resolve();
    if (!Y.cloudConfigured()) return Promise.reject(new Error('not-configured'));
    return loadSdk().then(function (firebase) {
      if (app) return;
      var c = fbCfg();
      app = firebase.apps.length ? firebase.app() : firebase.initializeApp({
        apiKey: c.apiKey,
        authDomain: c.authDomain,
        projectId: c.projectId,
        storageBucket: c.storageBucket || undefined,
        messagingSenderId: c.messagingSenderId || undefined,
        appId: c.appId
      });
      auth = firebase.auth();
      firestore = firebase.firestore();
      /* Stay signed in across restarts (like WhatsApp). */
      auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL).catch(function () {});
      /* Offline cache for Firestore where supported; multi-tab and
         unsupported-browser errors are expected sometimes — ignore them,
         sync still works online and the local db is the offline store. */
      try {
        firestore.enablePersistence({ synchronizeTabs: true }).catch(function () {});
      } catch (e) { /* older WebView without IndexedDB persistence */ }
      auth.onAuthStateChanged(onAuthChanged);
    });
  }

  /* ---------- state serialisation ---------- */
  /* db minus device-local bits:
     - cache (weather/prayer/coords are per-device and re-fetched; syncing
       them would fight between phone and laptop), and
     - settings.pinHash/pinSalt (the PIN never leaves the device, not even
       hashed — each device keeps its own lock). */
  function serialiseDb(dbObj, forCompare) {
    var src = dbObj || Y.db;
    var copy = {};
    Object.keys(src).forEach(function (k) { if (k !== 'cache') copy[k] = src[k]; });
    if (copy.settings) {
      var settings = {};
      Object.keys(copy.settings).forEach(function (k) {
        if (k !== 'pinHash' && k !== 'pinSalt') settings[k] = copy.settings[k];
      });
      copy.settings = settings;
    }
    if (forCompare) copy.updatedAt = 0; /* content equality, ignoring stamps */
    return JSON.stringify(copy);
  }
  /* An untouched fresh-install db (seed only). Its updatedAt is "now", so
     plain last-write-wins would let a brand-new phone overwrite real data
     from the laptop on first sign-in — empty-vs-real is checked first. */
  function dbIsEmpty(d) {
    if (!d) return true;
    var lists = ['tasks', 'expenses', 'debts', 'subs', 'habits', 'sleep',
      'exercise', 'occasions', 'shopping', 'notes', 'links', 'places',
      'books', 'files', 'studySessions'];
    for (var i = 0; i < lists.length; i++) {
      if (Array.isArray(d[lists[i]]) && d[lists[i]].length) return false;
    }
    var maps = ['water', 'prayerLog', 'fasting', 'top3', 'tasbeehLog', 'wirdLog'];
    for (var j = 0; j < maps.length; j++) {
      if (d[maps[j]] && Object.keys(d[maps[j]]).length) return false;
    }
    var pages = d.pages || [];
    for (var p = 0; p < pages.length; p++) {
      if (pages[p].body) return false;
      var items = pages[p].items;
      if (items && Object.keys(items).some(function (k) {
        return Array.isArray(items[k]) && items[k].length;
      })) return false;
    }
    return pages.length <= 4; /* the 4 seeded headings, nothing added */
  }
  function stateDocRef() {
    return firestore.collection('users').doc(currentUser.uid)
      .collection('state').doc('main');
  }

  /* Apply a remote db without ever clobbering device-local secrets/prefs:
     PIN hash/salt, theme and language stay exactly as this device has them. */
  function applyRemoteDb(remoteDb) {
    var local = Y.db;
    remoteDb.settings = remoteDb.settings || {};
    if (local.settings) {
      remoteDb.settings.pinHash = local.settings.pinHash || null;
      remoteDb.settings.pinSalt = local.settings.pinSalt || null;
      if (local.settings.theme) remoteDb.settings.theme = local.settings.theme;
    }
    var localCache = local.cache || { weather: null, prayer: null, coords: null };
    remoteDb.cache = localCache;
    applyingRemote = true;
    try {
      Y.replaceDb(remoteDb);
    } finally {
      applyingRemote = false;
    }
    lastSyncedCompare = serialiseDb(null, true);
    /* Language is device-local too (localStorage youmy_lang) — re-assert it
       rather than adopting whatever the other device last used. */
    if (Y.setLang) Y.setLang(localStorage.getItem('youmy_lang') || Y.lang || 'ar');
    if (Y.applyTheme) Y.applyTheme();
    if (Y.scheduleAll) Y.scheduleAll();
    if (Y.rerender) Y.rerender();
  }

  /* ---------- push / pull ---------- */
  var pushTimer = null;
  /* Content fingerprint of what the cloud already has (from our last push
     or the last remote pull). If nothing user-visible changed since —
     e.g. only the weather/prayer cache or the PIN changed locally — a
     push would just echo the same state back with a newer stamp and make
     the two devices ping-pong. Skip it. */
  var lastSyncedCompare = null;
  function pushNow() {
    if (!currentUser || !firestore) return Promise.resolve('off');
    var compare = serialiseDb(null, true);
    if (compare === lastSyncedCompare) return Promise.resolve('uptodate');
    var updatedAt = Y.db.updatedAt || Date.now();
    return stateDocRef().set({
      data: serialiseDb(),
      updatedAt: updatedAt
    }, { merge: true }).then(function () {
      lastSyncedCompare = compare;
      setMeta({ lastSyncAt: Date.now(), email: currentUser.email || '' });
      notifyStatus();
      return 'pushed';
    });
  }
  /* Called by store.js after every save (already debounced there). */
  Y.syncAuto = function () {
    if (applyingRemote) return;         /* remote pull must not echo back */
    if (!Y.cloudConfigured() || !currentUser) return;
    if (Y.onlineState === false) { pendingSync = true; notifyStatus(); return; }
    clearTimeout(pushTimer);
    pushTimer = setTimeout(function () {
      pushNow().then(function () { pendingSync = false; })
        .catch(function () { pendingSync = true; Y.probeOnline(); });
    }, 2500);
  };
  /* «زامن دلوقتي»: push local if it is newer, otherwise the live listener
     has already applied (or is about to apply) the newer remote state. */
  Y.syncNow = function () {
    if (!Y.cloudConfigured()) return Promise.reject(new Error('not-configured'));
    return initFirebase().then(function () {
      if (!currentUser) return 'off';
      return stateDocRef().get().then(function (snap) {
        var remote = snap.exists ? snap.data() : null;
        if (!remote || !remote.data || (Y.db.updatedAt || 0) >= (remote.updatedAt || 0)) {
          return pushNow();
        }
        return 'uptodate'; /* listener applies the newer remote copy */
      });
    });
  };

  function handleSnapshot(snap) {
    if (!currentUser) return;
    var isFirst = firstSnapshotFor !== currentUser.uid;
    if (isFirst) firstSnapshotFor = currentUser.uid;
    var remote = snap.exists ? snap.data() : null;

    if (!remote || !remote.data) {
      /* First sign-in on a fresh account: seed the cloud with local data. */
      if (isFirst) pushNow().catch(function () {});
      return;
    }
    var remoteUpdatedAt = remote.updatedAt || 0;
    var remoteDb = null;
    try { remoteDb = JSON.parse(remote.data); } catch (e) { remoteDb = null; }
    if (!remoteDb || remoteDb.version !== 1 || !remoteDb.settings) return;
    /* Newer wins — except a fresh untouched install (seed timestamp is
       "now") must never beat real data already in the cloud. */
    var remoteWins = remoteUpdatedAt > (Y.db.updatedAt || 0) ||
      (isFirst && dbIsEmpty(Y.db) && !dbIsEmpty(remoteDb));
    if (remoteWins) {
      applyRemoteDb(remoteDb);
      setMeta({ lastSyncAt: Date.now(), email: currentUser.email || '' });
      notifyStatus();
      if (Y.toast) {
        Y.toast(Y.L('وصلت بيانات أحدث من جهازك التاني ✓', 'Newer data arrived from your other device ✓'));
      }
    } else if (isFirst && (Y.db.updatedAt || 0) > remoteUpdatedAt) {
      /* Both exist, local is newer: local wins and goes up. */
      pushNow().catch(function () {});
    } else {
      setMeta({ lastSyncAt: Date.now(), email: currentUser.email || '' });
      notifyStatus();
    }
  }

  function onAuthChanged(user) {
    currentUser = user || null;
    isAdmin = false;
    if (unsubDoc) { unsubDoc(); unsubDoc = null; }
    if (!user) {
      stopAiInbox();
      firstSnapshotFor = '';
      lastSyncedCompare = null;
      setMeta({ email: '' });
      notifyStatus();
      return;
    }
    lastSyncedCompare = null;
    setMeta({ email: user.email || '' });
    user.getIdTokenResult().then(function (res) {
      isAdmin = !!(res && res.claims && res.claims.admin);
      notifyStatus();
    }).catch(function () {});
    startAiInbox();
    unsubDoc = stateDocRef().onSnapshot(handleSnapshot, function () {
      /* Listener errors (offline, permissions) must never break the app;
         Firestore retries on its own when connectivity returns. */
    });
    notifyStatus();
  }

  /* ---------- native bridge normalisation (Windows Promise / Android JSON) ---------- */
  function native() { return window.YoumyNative || null; }
  function asPromise(v) {
    if (v && typeof v.then === 'function') return v;
    if (typeof v === 'string') { try { return Promise.resolve(JSON.parse(v)); } catch (e) { return Promise.resolve(null); } }
    return Promise.resolve(v || null);
  }
  function bridgeSignIn() {
    var n = native();
    var g = googleCfg();
    if (!n) return Promise.reject(new Error('no-native'));
    if (!g.clientId || !g.clientSecret) return Promise.reject(new Error('not-configured'));
    if (n.googleSignIn) return asPromise(n.googleSignIn(g.clientId, g.clientSecret));
    if (n.googleSignInStart) { /* Android: browser opens, poll for result */
      n.googleSignInStart(g.clientId, g.clientSecret);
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
  function hasNativeSignIn() {
    var n = native();
    return !!(n && (n.googleSignIn || n.googleSignInStart));
  }

  /* ---------- sign in / out ---------- */
  Y.cloudSignIn = function () {
    if (!Y.cloudConfigured()) return Promise.reject(new Error('not-configured'));
    return initFirebase().then(function () {
      var firebase = window.firebase;
      if (hasNativeSignIn()) {
        return bridgeSignIn().then(function (r) {
          if (!r || !r.ok) throw new Error((r && r.error) || 'sign-in-failed');
          if (!r.idToken && !r.accessToken) throw new Error('no-id-token');
          /* The native flow uses a *Desktop* OAuth client, so the Google
             id_token's audience (aud) is that Desktop client ID — NOT the
             Web client Firebase Auth has registered for the Google
             provider. Firebase may therefore reject the id_token with
             auth/invalid-credential even though Google sign-in itself
             succeeded. An access-token-only credential has no audience
             to mismatch: Firebase validates it against Google's userinfo
             endpoint instead. So: try the id_token first (richest), and
             on ANY credential rejection retry with access token only. */
          var attempts = [];
          if (r.idToken) attempts.push([r.idToken, r.accessToken || null]);
          if (r.accessToken) attempts.push([null, r.accessToken]);
          var lastErr = null;
          return attempts.reduce(function (p, pair) {
            return p.catch(function (e) {
              lastErr = e;
              var cred = firebase.auth.GoogleAuthProvider.credential(pair[0], pair[1]);
              return auth.signInWithCredential(cred);
            });
          }, Promise.reject(new Error('start'))).catch(function (e) {
            /* Surface the real Firebase error code for diagnosis. */
            var err = (e && e.code) ? e : (lastErr && lastErr.code ? lastErr : e);
            if (window.console && console.error) {
              console.error('Youmy cloud sign-in failed:', err && (err.code || err.message));
            }
            throw err;
          });
        });
      }
      /* Plain browser: Firebase popup flow. */
      var provider = new firebase.auth.GoogleAuthProvider();
      return auth.signInWithPopup(provider);
    }).then(function (result) {
      var user = (result && result.user) || currentUser;
      return { email: (user && user.email) || '' };
    });
  };

  Y.cloudSignOut = function () {
    clearTimeout(pushTimer);
    stopAiInbox();
    var n = native();
    var nativeOut = (n && n.googleSignOut)
      ? asPromise(n.googleSignOut()).catch(function () {})
      : Promise.resolve();
    var fbOut = auth ? auth.signOut().catch(function () {}) : Promise.resolve();
    return Promise.all([nativeOut, fbOut]).then(function () {
      currentUser = null;
      isAdmin = false;
      firstSnapshotFor = '';
      lastSyncedCompare = null;
      setMeta({ email: '' });
      notifyStatus();
      return true;
    });
  };

  /* ======================================================================
     AI access WITHOUT Cloud Functions («صندوق وارد» في Firestore بس)
     ----------------------------------------------------------------------
     Cloud Functions need the Blaze plan (a bank card). This path needs
     NO server and NO card — it works on the free Spark plan:
       - Key creation happens HERE in the app: we generate the secret,
         store ONLY sha256(secret) in users/{uid}/aiKeys/{keyId}, and show
         the full key once:  youmy1.<uid>.<keyId>.<secret>
       - An external AI (holding the key) writes ONE create-only doc to
         users/{uid}/aiInbox/{requestId} through the Firestore REST API
         with proof = sha256hex(secretHash + ':' + requestId + ':' + kind
         + ':' + payloadJson). Firestore RULES recompute that proof from
         the stored secretHash (hashing.sha256) and reject anything else —
         the secret itself is never transmitted or stored anywhere.
       - This app (owner, signed in) listens to aiInbox, re-checks the
         key/scopes, merges 'add' payloads into Y.db (same semantics as
         firebase/functions/lib/merge.js: allowlisted collections, add =
         new ids only, edit = may update by id, NEVER delete), and for
         'read' writes the public state to
         users/{uid}/aiOutbox/{sha256hex(secretHash + ':out:' + requestId)}
         — an unguessable bearer id only the key holder can compute.
       - Honest limit: 'read' answers only while Youmy is open + signed in
         on some device; 'add' requests queue safely in the inbox and are
         applied the next time the app opens.
     المفتاح بيتصنع هنا في التطبيق، والسري ما بيتبعتش ولا بيتحفظ في أي
     مكان — اللي بيتحفظ الهاش بس، والقواعد بتتحقق من الإثبات بنفسها.
     ====================================================================== */

  var AI_SCOPES = ['read', 'add', 'edit'];
  var AI_MAX_ACTIVE_KEYS = 10;
  var AI_INBOX_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; /* stale requests dropped */
  var AI_OUTBOX_MAX_AGE_MS = 60 * 60 * 1000;        /* read answers: 1 hour */

  function aiKeysCol() {
    return firestore.collection('users').doc(currentUser.uid).collection('aiKeys');
  }
  function aiInboxCol() {
    return firestore.collection('users').doc(currentUser.uid).collection('aiInbox');
  }
  function aiOutboxCol() {
    return firestore.collection('users').doc(currentUser.uid).collection('aiOutbox');
  }
  function requireSignedIn() {
    return initFirebase().then(function () {
      if (!currentUser) throw new Error('not-signed-in');
    });
  }

  /* ---------- crypto helpers (WebCrypto; secure context required) ---------- */
  function requireCrypto() {
    var c = window.crypto;
    if (!c || !c.getRandomValues || !c.subtle || !c.subtle.digest) {
      /* Non-secure context (or very old WebView): refuse rather than
         generating a weak key. UI shows a clear Arabic message.
         من غير WebCrypto مش هنعمل مفتاح ضعيف — بنرفض برسالة واضحة. */
      if (window.console && console.error) {
        console.error('Youmy AI keys: WebCrypto unavailable (not a secure context?)');
      }
      throw new Error('crypto-unavailable');
    }
    return c;
  }
  function bytesToHex(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length; i++) {
      out += ('0' + bytes[i].toString(16)).slice(-2);
    }
    return out;
  }
  function randomHex(nBytes) {
    var buf = new Uint8Array(nBytes);
    requireCrypto().getRandomValues(buf);
    return bytesToHex(buf);
  }
  function utf8Bytes(str) {
    if (window.TextEncoder) return new TextEncoder().encode(str);
    var bin = unescape(encodeURIComponent(str)); /* pre-TextEncoder fallback */
    var buf = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    return buf;
  }
  function sha256Hex(str) {
    return requireCrypto().subtle.digest('SHA-256', utf8Bytes(str))
      .then(function (buf) { return bytesToHex(new Uint8Array(buf)); });
  }

  /* ---------- key management (direct Firestore, owner-only by rules) ---------- */
  function cleanScopes(scopes) {
    var out = [];
    (Array.isArray(scopes) ? scopes : []).forEach(function (s) {
      if (AI_SCOPES.indexOf(s) >= 0 && out.indexOf(s) < 0) out.push(s);
    });
    return out;
  }
  function fetchAllKeys() {
    return aiKeysCol().get().then(function (snap) {
      var keys = [];
      snap.forEach(function (doc) {
        var v = doc.data() || {};
        keys.push({
          id: doc.id, keyId: doc.id,
          label: v.label || '', scopes: Array.isArray(v.scopes) ? v.scopes : [],
          createdAt: v.createdAt || null, lastUsedAt: v.lastUsedAt || null,
          revoked: v.revoked === true
        });
      });
      keys.sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); });
      return keys;
    });
  }
  /* -> {id, keyId, key, label, scopes, createdAt} — key shown ONCE. */
  Y.aiCreateKey = function (label, scopes) {
    return requireSignedIn().then(function () {
      var clean = cleanScopes(scopes);
      if (!clean.length) throw new Error('no-scopes');
      requireCrypto(); /* fail fast with a clear error before any write */
      return fetchAllKeys().then(function (keys) {
        var active = keys.filter(function (k) { return !k.revoked; }).length;
        if (active >= AI_MAX_ACTIVE_KEYS) throw new Error('too-many-keys');
        var keyId = randomHex(8);        /* 16 hex chars */
        var secret = randomHex(32);      /* 256-bit secret, hex */
        var now = Date.now();
        var cleanLabel = String(label || '').trim().slice(0, 80);
        return sha256Hex(secret).then(function (secretHash) {
          return aiKeysCol().doc(keyId).set({
            label: cleanLabel,
            secretHash: secretHash,
            scopes: clean,
            createdAt: now,
            revoked: false,
            lastUsedAt: null
          }).then(function () {
            return {
              id: keyId, keyId: keyId,
              key: 'youmy1.' + currentUser.uid + '.' + keyId + '.' + secret,
              label: cleanLabel, scopes: clean, createdAt: now
            };
          });
        });
      });
    });
  };
  /* -> [{id, label, scopes, createdAt, lastUsedAt, revoked}] active only */
  Y.aiListKeys = function () {
    return requireSignedIn().then(fetchAllKeys).then(function (keys) {
      return keys.filter(function (k) { return !k.revoked; });
    });
  };
  Y.aiRevokeKey = function (id) {
    return requireSignedIn().then(function () {
      return aiKeysCol().doc(String(id)).update({ revoked: true });
    }).then(function () { return true; });
  };

  /* ---------- merge logic (browser port of functions/lib/merge.js) ----------
     Same contract: allowlisted collections only, add = new ids only
     (existing ids skipped), edit = may also update by id, NEVER delete,
     settings/PIN/cache untouchable. Keep the two in sync if either changes.
     نفس منطق الدمج بتاع السيرفر بالظبط، منقول للمتصفح. */
  var AI_ALLOWED_COLLECTIONS = [
    'tasks', 'expenses', 'debts', 'subs', 'habits', 'sleep', 'exercise',
    'occasions', 'shopping', 'notes', 'links', 'places', 'books',
    'studySessions', 'pages'
  ];
  var AI_MAX_ITEMS = 100;
  var AI_MAX_ITEM_BYTES = 32 * 1024;

  function mergeError(message) {
    var e = new Error(message);
    e.isMergeError = true; /* deterministic bad payload: drop, don't retry */
    return e;
  }
  function aiSanitize(value, depth) {
    if (depth > 12) throw mergeError('payload nested too deeply');
    if (Array.isArray(value)) {
      return value.map(function (v) { return aiSanitize(v, depth + 1); });
    }
    if (value && typeof value === 'object') {
      var out = {};
      Object.keys(value).forEach(function (k) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') return;
        out[k] = aiSanitize(value[k], depth + 1);
      });
      return out;
    }
    return value;
  }
  function aiValidateItem(collection, item) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw mergeError('each ' + collection + ' item must be an object');
    }
    var clean = aiSanitize(item, 0);
    if (utf8Bytes(JSON.stringify(clean)).length > AI_MAX_ITEM_BYTES) {
      throw mergeError('a ' + collection + ' item is too large');
    }
    if (clean.id !== undefined &&
        (typeof clean.id !== 'string' || !clean.id.length || clean.id.length > 64)) {
      throw mergeError('item id must be a string of 1-64 chars');
    }
    return clean;
  }
  /* Accepted shapes (same as merge.js):
       {"type":"task", ...item}                  single typed item
       {"collection":"tasks","items":[{...}]}    single collection
       {"tasks":[{...}], "notes":[{...}]}        multi-collection */
  function aiNormalizePayload(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw mergeError('payload must be a JSON object');
    }
    var TYPE_MAP = { task: 'tasks', expense: 'expenses', note: 'notes', habit: 'habits' };
    var map;
    if (typeof body.type === 'string' && TYPE_MAP[body.type]) {
      var item = {};
      Object.keys(body).forEach(function (k) { if (k !== 'type') item[k] = body[k]; });
      map = {};
      map[TYPE_MAP[body.type]] = [item];
    } else if (typeof body.collection === 'string' && Array.isArray(body.items)) {
      map = {};
      map[body.collection] = body.items;
    } else {
      map = body;
    }
    var out = {};
    var total = 0;
    Object.keys(map).forEach(function (collection) {
      if (AI_ALLOWED_COLLECTIONS.indexOf(collection) < 0) {
        throw mergeError('collection not allowed: ' + collection);
      }
      var items = map[collection];
      if (!Array.isArray(items)) throw mergeError(collection + ' must be an array');
      total += items.length;
      if (total > AI_MAX_ITEMS) throw mergeError('too many items (max ' + AI_MAX_ITEMS + ')');
      out[collection] = items.map(function (it) { return aiValidateItem(collection, it); });
    });
    if (!total) throw mergeError('no items supplied');
    return out;
  }
  /* Items without an id get a DETERMINISTIC id derived from the requestId,
     so if phone + laptop both process the same inbox doc they generate the
     SAME ids and add-skip dedupes instead of duplicating.
     آيدي ثابت من رقم الطلب، عشان الجهازين ما يكرروش نفس العنصر. */
  function aiAssignIds(payload, requestId) {
    return sha256Hex('youmy-ai:' + requestId).then(function (seed) {
      Object.keys(payload).forEach(function (collection) {
        payload[collection].forEach(function (item, i) {
          if (!item.id) item.id = 'ai' + seed.slice(0, 12) + '-' + collection + '-' + i;
        });
      });
      return payload;
    });
  }
  function aiApplyMerge(db, payload, scopes) {
    var canEdit = scopes.indexOf('edit') >= 0;
    var added = 0, updated = 0, skipped = 0;
    Object.keys(payload).forEach(function (collection) {
      if (!Array.isArray(db[collection])) db[collection] = [];
      var byId = {};
      db[collection].forEach(function (existing, idx) {
        if (existing && typeof existing.id === 'string') byId[existing.id] = idx;
      });
      payload[collection].forEach(function (item) {
        var idx = byId[item.id];
        if (idx === undefined) {
          byId[item.id] = db[collection].length;
          db[collection].push(item);
          added++;
        } else if (canEdit) {
          var merged = {};
          Object.keys(db[collection][idx]).forEach(function (k) {
            merged[k] = db[collection][idx][k];
          });
          Object.keys(item).forEach(function (k) { merged[k] = item[k]; });
          merged.id = item.id;
          db[collection][idx] = merged;
          updated++;
        } else {
          skipped++; /* add-only key tried to touch an existing item */
        }
      });
    });
    return { added: added, updated: updated, skipped: skipped };
  }
  /* Strip secrets before answering a read request (same as merge.js). */
  function aiPublicState(db) {
    var copy = JSON.parse(JSON.stringify(db));
    if (copy.settings && typeof copy.settings === 'object') {
      delete copy.settings.pinHash;
      delete copy.settings.pinSalt;
    }
    delete copy.cache;
    return copy;
  }

  /* ---------- inbox processing (owner listener) ---------- */
  var unsubInbox = null;
  var inboxInFlight = {}; /* requestId -> true, guards double-processing */

  function aiLog() {
    if (window.console && console.warn) {
      console.warn.apply(console, ['Youmy AI inbox:'].concat([].slice.call(arguments)));
    }
  }
  function deleteInboxDoc(docRef) {
    return docRef.delete().catch(function () {});
  }
  function touchKeyLastUsed(keyId) {
    return aiKeysCol().doc(keyId).update({ lastUsedAt: Date.now() })
      .catch(function () {}); /* cosmetic — never block processing on it */
  }

  function processInboxDoc(doc) {
    var requestId = doc.id;
    if (inboxInFlight[requestId]) return;
    inboxInFlight[requestId] = true;
    var uidAtStart = currentUser && currentUser.uid;
    var d = doc.data() || {};

    function done() { delete inboxInFlight[requestId]; }
    function drop(reason) {
      aiLog('dropping request', requestId, '-', reason);
      return deleteInboxDoc(doc.ref).then(done, done);
    }

    /* Shape + freshness re-checked here too (rules already enforced them
       at create time; this guards legacy/hand-made docs). */
    if (typeof d.keyId !== 'string' || !/^[a-f0-9]{16}$/.test(d.keyId) ||
        (d.kind !== 'add' && d.kind !== 'read') ||
        typeof d.payloadJson !== 'string' ||
        typeof d.createdAt !== 'number') {
      drop('invalid shape');
      return;
    }
    if (Date.now() - d.createdAt > AI_INBOX_MAX_AGE_MS) {
      drop('expired');
      return;
    }

    aiKeysCol().doc(d.keyId).get().then(function (keySnap) {
      if (!currentUser || currentUser.uid !== uidAtStart) { done(); return null; }
      if (!keySnap.exists) return drop('unknown key');
      var key = keySnap.data() || {};
      if (key.revoked === true) return drop('revoked key');
      var scopes = Array.isArray(key.scopes) ? key.scopes : [];
      var scopeOk = d.kind === 'read'
        ? scopes.indexOf('read') >= 0
        : (scopes.indexOf('add') >= 0 || scopes.indexOf('edit') >= 0);
      if (!scopeOk) return drop('scope does not allow ' + d.kind);
      if (typeof key.secretHash !== 'string') return drop('key has no secretHash');

      if (d.kind === 'read') {
        return sha256Hex(key.secretHash + ':out:' + requestId).then(function (outboxId) {
          var data = JSON.stringify(aiPublicState(Y.db));
          if (data.length > 900000) {
            data = JSON.stringify({ error: 'state-too-large' });
          }
          return aiOutboxCol().doc(outboxId).set({
            data: data, createdAt: Date.now()
          });
        }).then(function () {
          return touchKeyLastUsed(d.keyId);
        }).then(function () {
          return deleteInboxDoc(doc.ref);
        }).then(done, function (e) {
          /* Transient failure: keep the doc, retry on next app launch. */
          aiLog('read request failed, will retry later', requestId, e && e.message);
          done();
        });
      }

      /* kind === 'add' */
      var payload;
      try {
        payload = aiNormalizePayload(JSON.parse(d.payloadJson));
      } catch (e) {
        if (Y.toast) {
          Y.toast(Y.L('وصل طلب إضافة من الذكاء الاصطناعي بس ما اتنفذش (بيانات غير صالحة).',
                      'An AI add request arrived but was invalid and was not applied.'));
        }
        return drop('invalid payload: ' + (e && e.message));
      }
      return aiAssignIds(payload, requestId).then(function (withIds) {
        var res = aiApplyMerge(Y.db, withIds, scopes);
        if (res.added || res.updated) {
          Y.save(); /* persists + schedules sync to the other device */
          if (Y.rerender) Y.rerender();
        }
        if (Y.toast) {
          var parts = [];
          if (res.added) parts.push(Y.L('ضاف ' + res.added + ' عنصر', 'added ' + res.added + ' item(s)'));
          if (res.updated) parts.push(Y.L('عدّل ' + res.updated, 'updated ' + res.updated));
          if (res.skipped) parts.push(Y.L('و' + res.skipped + ' موجودة قبل كده فاتخطّاها',
                                          res.skipped + ' already existed, skipped'));
          Y.toast('🤖 ' + Y.L('الذكاء الاصطناعي ', 'AI ') +
            (parts.length ? parts.join(Y.L(' و', ', ')) : Y.L('ما ضافش حاجة جديدة', 'added nothing new')) +
            ' ✓');
        }
        return touchKeyLastUsed(d.keyId);
      }).then(function () {
        return deleteInboxDoc(doc.ref);
      }).then(done, function (e) {
        aiLog('add request failed, will retry later', requestId, e && e.message);
        done();
      });
    }).catch(function (e) {
      /* e.g. key lookup failed offline: keep doc, retry next launch. */
      aiLog('processing failed, will retry later', requestId, e && e.message);
      done();
    });
  }

  function cleanupOutbox() {
    var cutoff = Date.now() - AI_OUTBOX_MAX_AGE_MS;
    aiOutboxCol().get().then(function (snap) {
      snap.forEach(function (doc) {
        var v = doc.data() || {};
        if (typeof v.createdAt === 'number' && v.createdAt < cutoff) {
          doc.ref.delete().catch(function () {});
        }
      });
    }).catch(function () {});
  }

  function startAiInbox() {
    stopAiInbox();
    if (!currentUser || !firestore) return;
    cleanupOutbox();
    unsubInbox = aiInboxCol().onSnapshot(function (snap) {
      snap.docChanges().forEach(function (change) {
        if (change.type === 'added') processInboxDoc(change.doc);
      });
    }, function (e) {
      /* Listener errors (offline/permissions) must never break the app. */
      aiLog('listener error', e && e.message);
    });
  }
  function stopAiInbox() {
    if (unsubInbox) { unsubInbox(); unsubInbox = null; }
    inboxInFlight = {};
  }

  /* REST base for the external AI (Firestore REST, no server of ours). */
  Y.aiApiBase = function () {
    var c = fbCfg();
    if (!c.projectId) return '';
    return 'https://firestore.googleapis.com/v1/projects/' + c.projectId +
      '/databases/(default)/documents';
  };

  /* Arabic instructions Mohamed gives to any AI assistant so it can read /
     add to his Youmy data with his key. The key itself is NOT included —
     he gives it separately, only to an AI he trusts. projectId + apiKey
     are public config values read at runtime (never hardcoded here).
     تعليمات عربي دقيقة لأي AI: البروتوكول كله من غير سيرفر ولا كارت. */
  Y.aiInstructionsText = function () {
    var c = fbCfg();
    var projectId = c.projectId || '<projectId>';
    var apiKey = c.apiKey || '<apiKey>';
    var base = 'https://firestore.googleapis.com/v1/projects/' + projectId +
      '/databases/(default)/documents';
    return [
      'تعليمات الوصول لبياناتي في برنامج «يومي | Youmy» (من غير أي سيرفر):',
      '',
      'هاديك مفتاح وصول خاص لوحده، شكله:',
      'youmy1.<uid>.<keyId>.<secret>',
      'المفتاح سري: ما تشاركهوش مع حد ولا تحطه في أي مكان عام، وما تبعتش الـ secret نفسه في أي طلب أبدًا — الإثبات بيتحسب منه محليًا عندك بس (الخطوات تحت).',
      '',
      'ثوابت المشروع (قيم عامة مش سرية):',
      'projectId = ' + projectId,
      'apiKey = ' + apiKey,
      'قاعدة الروابط: ' + base,
      '',
      'الفكرة: انت بتكتب طلب واحد في «صندوق وارد» في Firestore، وبرنامج يومي (وهو مفتوح ومسجّل دخول على جهازي) بينفّذه. طلبات الإضافة بتستنى في الصندوق لو البرنامج مقفول وبتتنفذ أول ما يفتح. طلبات القراءة بتتجاوب بس والبرنامج مفتوح.',
      '',
      '=== خطوات أي طلب (إضافة أو قراءة) ===',
      '١) فك المفتاح لأجزائه: uid و keyId و secret.',
      '٢) احسب: secretHash = sha256hex(secret)  (هاش SHA-256 لنص الـ secret نفسه بترميز UTF-8، والناتج hex بحروف صغيرة).',
      '٣) ولّد requestId جديد كل مرة: 32 حرف hex صغير (16 بايت عشوائي). ما تعيدش استخدام requestId أبدًا.',
      '٤) حدد kind: يا "add" للإضافة/التعديل يا "read" للقراءة.',
      '٥) جهّز payloadJson: للإضافة هو نص JSON (string) فيه البيانات (أمثلة تحت)، وللقراءة هو نص فاضي "" بالظبط.',
      '٦) احسب الإثبات: proof = sha256hex(secretHash + ":" + requestId + ":" + kind + ":" + payloadJson)',
      '   مهم: احسبه على نص payloadJson بالحرف زي ما هتبعته، وما تغيّرش تنسيقه بعد الحساب.',
      '٧) ابعت الطلب (من غير أي هيدر Authorization):',
      'POST ' + base + '/users/<uid>/aiInbox?documentId=<requestId>&key=' + apiKey,
      'Content-Type: application/json',
      'Body:',
      '{"fields":{',
      '  "keyId":{"stringValue":"<keyId>"},',
      '  "proof":{"stringValue":"<proof>"},',
      '  "kind":{"stringValue":"add"},',
      '  "payloadJson":{"stringValue":"<نص الـ JSON كنص، مهرب صح>"},',
      '  "createdAt":{"integerValue":"<الوقت الحالي epoch بالميلي ثانية كنص>"}',
      '}}',
      'لو الرد 200 يبقى الطلب اتقبل واتحط في الصندوق. لو 403 يبقى الإثبات أو الصلاحية غلط — وقّف وقولي، ما تحاولش تاني. لو 409 يبقى الـ requestId ده اتستخدم قبل كده — ولّد واحد جديد بس لو متأكد إن الطلب الأول ما وصلش.',
      'خلي بالك: createdAt لازم يكون وقتك الحالي الصح (القواعد بترفض أي طلب وقته بعيد أكتر من 10 دقايق عن وقت السيرفر).',
      '',
      '=== الإضافة (kind = "add") ===',
      'payloadJson أمثلة (ده النص اللي بيتحط جوه stringValue):',
      'مهمة/معاد: {"type":"task","title":"مذاكرة OOP","date":"2026-12-20","time":"18:00","durationMin":60,"reminderMin":10,"kind":"appt","priority":"med","notes":"","done":false}',
      'مصروف: {"type":"expense","title":"مواصلات","amount":50,"category":"مواصلات","date":"2026-12-20"}',
      'ملاحظة: {"type":"note","title":"عنوان","body":"النص"}',
      'عادة: {"type":"habit","title":"أقرأ 10 صفحات","remindTime":"21:00","log":{}}',
      'أكتر من حاجة مرة واحدة: {"tasks":[{...},{...}],"expenses":[{...}],"notes":[{...}]}',
      'المجموعات المسموحة: tasks, expenses, debts, subs, habits, sleep, exercise, occasions, shopping, notes, links, places, books, studySessions, pages.',
      'حط لكل عنصر "id" نصي فريد وثابت من عندك لو تقدر (عشان لو الطلب اتكرر ما يتكررش العنصر). العنصر اللي الـ id بتاعه موجود قبل كده بيتم تخطيه، إلا لو صلاحية المفتاح فيها edit فبيتعدل. مفيش حذف أبدًا، وممنوع لمس settings.',
      'الحد الأقصى: 100 عنصر في الطلب، و payloadJson لحد 60000 حرف.',
      '',
      '=== القراءة (kind = "read") ===',
      'ابعت طلب kind="read" و payloadJson="" زي الخطوات اللي فوق، وبعدين احسب:',
      'outboxId = sha256hex(secretHash + ":out:" + requestId)',
      'واسأل كل 3 ثواني لحد دقيقتين:',
      'GET ' + base + '/users/<uid>/aiOutbox/<outboxId>?key=' + apiKey,
      '404 معناها لسه ما اتجاوبش (البرنامج ممكن يكون مقفول عندي — قولي وانتظر). لما يرجع 200 هتلاقي بياناتي JSON كنص في fields.data.stringValue. بعد ما تقراها امسحها:',
      'DELETE ' + base + '/users/<uid>/aiOutbox/<outboxId>?key=' + apiKey,
      '',
      'قواعد مهمة:',
      '- قبل ما تضيف أو تعدّل أي حاجة، أكّد معايا الأول.',
      '- ما تحذفش أي حاجة من بياناتي أبدًا، وما تبعتش الـ secret في أي طلب.',
      '- لو أي طلب اترفض 403 قولي على طول وما تحاولش تاني بنفس المفتاح.',
      '- ردودك ليا بالعربي المصري البسيط.'
    ].join('\n');
  };


  /* ---------- boot ---------- */
  /* Called from app.js. Configured + online -> load SDK and resume the
     persisted session silently. Otherwise do nothing: the app is fully
     local. If we come online later and were signed in before, retry once. */
  var bootTried = false;
  Y.cloudBoot = function () {
    if (!Y.cloudConfigured()) return;
    function tryInit() {
      if (bootTried && app) return;
      bootTried = true;
      initFirebase().catch(function () { bootTried = false; });
    }
    Y.probeOnline().then(function (on) { if (on) tryInit(); });
    window.addEventListener('online', function () { Y.probeOnline(); });
    window.addEventListener('offline', function () { setOnline(false); });
    /* Wi-Fi can drop internet without an offline event — re-probe gently. */
    setInterval(function () { Y.probeOnline(); }, 60000);
  };
})();
