'use strict';
/**
 * Youmy Cloud Functions (Node 20, firebase-functions v2).
 * دوال «يومي» السحابية.
 *
 * HTTPS (AI access from anywhere, authenticated by an AI key):
 *   POST /ai/add    scopes: add | edit   — merge items into the user's DB
 *   GET  /ai/state  scope:  read         — return the user's DB (PIN stripped)
 *   Header: Authorization: Bearer yk_<keyId>_<secret>
 *
 * Callable (from the app, Firebase Auth required):
 *   createAiKey {label, scopes} -> {keyId, key (plaintext ONCE), ...}
 *   revokeAiKey {keyId}
 *   listAiKeys  {} -> [{keyId, label, scopes, createdAt, lastUsedAt, revoked}]
 *
 * Callable (admin custom claim only):
 *   adminListUsers {pageToken?, maxResults?}
 *   adminSetUserDisabled {uid, disabled}
 *
 * Env (functions/.env — see .env.example; never commit real values):
 *   ENFORCE_APP_CHECK=true       enforce App Check on callable functions
 *   ENFORCE_APP_CHECK_AI=true    also on /ai/* (breaks external AI clients
 *                                that cannot mint App Check tokens — leave
 *                                off unless every AI client is your own app)
 *   ALLOWED_ORIGINS=https://...  CORS allowlist for /ai/* (default: none,
 *                                i.e. browsers blocked, server-to-server OK)
 *   AI_RATE_PER_MIN / AI_RATE_PER_DAY / AUDIT_IP_SALT
 */
const { onRequest, onCall, HttpsError } = require('firebase-functions/v2/https');
const { setGlobalOptions } = require('firebase-functions/v2');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
const { getAppCheck } = require('firebase-admin/app-check');
const logger = require('firebase-functions/logger');

const keys = require('./lib/keys');
const merge = require('./lib/merge');
const rateLimit = require('./lib/rateLimit');
const audit = require('./lib/audit');

initializeApp();
const db = getFirestore();

// Region: europe-west1 is close to Egypt. Change to match your Firestore
// location if you created the database elsewhere (mismatch = extra latency
// on every state read/write). maxInstances caps runaway cost.
setGlobalOptions({ region: 'europe-west1', maxInstances: 50, memory: '256MiB', timeoutSeconds: 30 });

const ENFORCE_APP_CHECK = process.env.ENFORCE_APP_CHECK === 'true';
const ENFORCE_APP_CHECK_AI = process.env.ENFORCE_APP_CHECK_AI === 'true';
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '')
  .split(',').map((s) => s.trim()).filter(Boolean);
const MAX_BODY_BYTES = 256 * 1024;
const MAX_ACTIVE_KEYS_PER_USER = 10;

// ---------------------------------------------------------------------------
// HTTPS AI endpoints
// ---------------------------------------------------------------------------

function applyCors(req, res) {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    res.set('Access-Control-Allow-Origin', origin);
    res.set('Vary', 'Origin');
    res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Firebase-AppCheck');
    res.set('Access-Control-Max-Age', '3600');
    return true;
  }
  return false;
}

function sendError(res, status, message, retryAfterSec) {
  if (retryAfterSec) res.set('Retry-After', String(retryAfterSec));
  res.status(status).json({ ok: false, error: message });
}

async function verifyAppCheckIfEnabled(req) {
  if (!ENFORCE_APP_CHECK_AI) return true;
  const token = req.headers['x-firebase-appcheck'];
  if (!token) return false;
  try {
    await getAppCheck().verifyToken(token);
    return true;
  } catch {
    return false;
  }
}

/**
 * Shared AI-endpoint pipeline: CORS -> App Check (optional) -> key auth ->
 * scope check -> rate limit. Returns auth {uid, keyId, scopes} or null
 * (response already sent).
 */
async function authenticateAi(req, res, requiredScopes) {
  applyCors(req, res);
  if (req.method === 'OPTIONS') { res.status(204).send(''); return null; }
  res.set('Cache-Control', 'no-store');

  if (!(await verifyAppCheckIfEnabled(req))) {
    sendError(res, 401, 'App Check token required');
    return null;
  }
  const presented = keys.parseBearer(req.headers.authorization);
  const ip = audit.clientIp(req);
  if (!presented) {
    if (!rateLimit.checkFailedAuth(audit.hashIp(ip))) {
      sendError(res, 429, 'too many failed attempts', 60);
    } else {
      sendError(res, 401, 'missing or malformed AI key');
    }
    return null;
  }
  const auth = await keys.verifyKey(db, presented);
  if (!auth) {
    if (!rateLimit.checkFailedAuth(audit.hashIp(ip))) {
      sendError(res, 429, 'too many failed attempts', 60);
    } else {
      sendError(res, 401, 'invalid or revoked AI key');
    }
    return null;
  }
  if (!requiredScopes.some((s) => auth.scopes.includes(s))) {
    sendError(res, 403, `key scope does not allow this (needs ${requiredScopes.join(' or ')})`);
    return null;
  }
  try {
    await rateLimit.checkAndCount(db, auth.keyId);
  } catch (err) {
    if (err.status === 429) { sendError(res, 429, err.message, err.retryAfterSec); return null; }
    throw err;
  }
  return auth;
}

function bodyTooLarge(req) {
  const len = parseInt(req.headers['content-length'] || '0', 10);
  if (len > MAX_BODY_BYTES) return true;
  // Chunked bodies have no content-length; the framework already parsed
  // JSON, so measure the parsed form as a backstop.
  try {
    return Buffer.byteLength(JSON.stringify(req.body || {}), 'utf8') > MAX_BODY_BYTES;
  } catch {
    return true;
  }
}

exports.aiAdd = onRequest(async (req, res) => {
  try {
    if (req.method !== 'POST' && req.method !== 'OPTIONS') {
      return sendError(res, 405, 'POST only');
    }
    const auth = await authenticateAi(req, res, ['add', 'edit']);
    if (!auth) return;
    if (bodyTooLarge(req)) return sendError(res, 413, 'payload too large');

    const payload = merge.normalizePayload(req.body);
    const stateRef = db.collection('users').doc(auth.uid).collection('state').doc('main');
    const metaRef = db.collection('users').doc(auth.uid).collection('aiKeys').doc(auth.keyId);
    const auditRef = db.collection('users').doc(auth.uid).collection('auditLog').doc();

    // Transaction: concurrent AI writes + device sync cannot lose items
    // silently — Firestore retries the transaction on contention.
    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(stateRef);
      const userDb = merge.parseStateDoc(snap);
      const counts = merge.applyMerge(userDb, payload, auth.scopes);
      const state = merge.serializeState(userDb);
      tx.set(stateRef, state);
      tx.set(metaRef, { lastUsedAt: Date.now() }, { merge: true });
      tx.set(auditRef, audit.entry({
        action: 'ai.add', keyId: auth.keyId,
        count: counts.added + counts.updated, ip: audit.clientIp(req),
      }));
      return { ...counts, updatedAt: state.updatedAt };
    });
    res.status(200).json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof merge.MergeError) return sendError(res, err.status, err.message);
    logger.error('aiAdd failed', { message: err.message });
    sendError(res, 500, 'internal error');
  }
});

exports.aiState = onRequest(async (req, res) => {
  try {
    if (req.method !== 'GET' && req.method !== 'OPTIONS') {
      return sendError(res, 405, 'GET only');
    }
    const auth = await authenticateAi(req, res, ['read']);
    if (!auth) return;

    const snap = await db.collection('users').doc(auth.uid)
      .collection('state').doc('main').get();
    const userDb = merge.parseStateDoc(snap);
    const batch = db.batch();
    batch.set(
      db.collection('users').doc(auth.uid).collection('aiKeys').doc(auth.keyId),
      { lastUsedAt: Date.now() }, { merge: true });
    batch.set(
      db.collection('users').doc(auth.uid).collection('auditLog').doc(),
      audit.entry({ action: 'ai.state', keyId: auth.keyId, count: 1, ip: audit.clientIp(req) }));
    await batch.commit();

    res.status(200).json({
      ok: true,
      updatedAt: userDb.updatedAt || null,
      data: merge.publicState(userDb),
    });
  } catch (err) {
    if (err instanceof merge.MergeError) return sendError(res, err.status, err.message);
    logger.error('aiState failed', { message: err.message });
    sendError(res, 500, 'internal error');
  }
});

// ---------------------------------------------------------------------------
// Callable: AI key management (signed-in user, own keys only)
// ---------------------------------------------------------------------------

const callableOpts = { enforceAppCheck: ENFORCE_APP_CHECK };

function requireAuth(request) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'sign-in required');
  return request.auth.uid;
}

function requireAdmin(request) {
  requireAuth(request);
  if (request.auth.token.admin !== true) {
    throw new HttpsError('permission-denied', 'admin only');
  }
  return request.auth.uid;
}

exports.createAiKey = onCall(callableOpts, async (request) => {
  const uid = requireAuth(request);
  const label = typeof request.data?.label === 'string'
    ? request.data.label.trim().slice(0, 60) : '';
  if (!label) throw new HttpsError('invalid-argument', 'label is required (1-60 chars)');
  const scopes = keys.validateScopes(request.data?.scopes);
  if (!scopes) {
    throw new HttpsError('invalid-argument', 'scopes must be a non-empty subset of read/add/edit');
  }

  const metaCol = db.collection('users').doc(uid).collection('aiKeys');
  const existing = await metaCol.where('revoked', '==', false).get();
  if (existing.size >= MAX_ACTIVE_KEYS_PER_USER) {
    throw new HttpsError('resource-exhausted',
      `max ${MAX_ACTIVE_KEYS_PER_USER} active keys; revoke one first`);
  }

  const gen = keys.generateKey();
  const now = Date.now();
  const batch = db.batch();
  batch.set(metaCol.doc(gen.keyId), {
    label, scopes, createdAt: now, lastUsedAt: null, revoked: false,
  });
  batch.set(db.collection('aiKeySecrets').doc(gen.keyId), {
    uid, hash: gen.hash, salt: gen.salt, scopes, revoked: false, createdAt: now,
  });
  batch.set(db.collection('users').doc(uid).collection('auditLog').doc(),
    audit.entry({ action: 'aiKey.create', keyId: gen.keyId, count: 1 }));
  await batch.commit();

  // Plaintext is returned exactly once and never stored. If the user
  // loses it, they revoke and create a new key — there is no recovery.
  return { keyId: gen.keyId, key: gen.plaintext, label, scopes, createdAt: now };
});

exports.revokeAiKey = onCall(callableOpts, async (request) => {
  const uid = requireAuth(request);
  const keyId = request.data?.keyId || request.data?.id; // app sends {id}
  if (typeof keyId !== 'string' || !/^[a-f0-9]{16}$/.test(keyId)) {
    throw new HttpsError('invalid-argument', 'keyId required');
  }
  const metaRef = db.collection('users').doc(uid).collection('aiKeys').doc(keyId);
  const meta = await metaRef.get();
  if (!meta.exists) throw new HttpsError('not-found', 'key not found');
  if (meta.data().revoked === true) return { keyId, revoked: true }; // idempotent

  const batch = db.batch();
  batch.update(metaRef, { revoked: true, revokedAt: Date.now() });
  batch.update(db.collection('aiKeySecrets').doc(keyId), { revoked: true });
  batch.set(db.collection('users').doc(uid).collection('auditLog').doc(),
    audit.entry({ action: 'aiKey.revoke', keyId, count: 1 }));
  await batch.commit();
  return { keyId, revoked: true };
});

exports.listAiKeys = onCall(callableOpts, async (request) => {
  const uid = requireAuth(request);
  const snap = await db.collection('users').doc(uid).collection('aiKeys')
    .orderBy('createdAt', 'desc').limit(50).get();
  return {
    keys: snap.docs.map((d) => {
      const v = d.data();
      return {
        id: d.id, keyId: d.id, label: v.label || '', scopes: v.scopes || [],
        createdAt: v.createdAt || null, lastUsedAt: v.lastUsedAt || null,
        revoked: v.revoked === true,
      };
    }),
  };
});

// ---------------------------------------------------------------------------
// Callable: admin (custom claim admin == true only)
// ---------------------------------------------------------------------------

exports.adminListUsers = onCall(callableOpts, async (request) => {
  requireAdmin(request);
  const maxResults = Math.min(1000, Math.max(1,
    parseInt(request.data?.maxResults, 10) || 100));
  const pageToken = typeof request.data?.pageToken === 'string'
    ? request.data.pageToken : undefined;
  const result = await getAuth().listUsers(maxResults, pageToken);
  return {
    users: result.users.map((u) => ({
      uid: u.uid,
      email: u.email || null,
      displayName: u.displayName || null,
      disabled: u.disabled === true,
      admin: u.customClaims?.admin === true,
      createdAt: u.metadata.creationTime || null,
      lastSignInAt: u.metadata.lastSignInTime || null,
    })),
    pageToken: result.pageToken || null,
  };
});

exports.adminSetUserDisabled = onCall(callableOpts, async (request) => {
  const adminUid = requireAdmin(request);
  const targetUid = request.data?.uid;
  const disabled = request.data?.disabled;
  if (typeof targetUid !== 'string' || !targetUid || typeof disabled !== 'boolean') {
    throw new HttpsError('invalid-argument', 'uid (string) and disabled (boolean) required');
  }
  if (targetUid === adminUid && disabled) {
    throw new HttpsError('failed-precondition', 'you cannot disable your own admin account');
  }
  await getAuth().updateUser(targetUid, { disabled });
  if (disabled) {
    // Kill existing sessions immediately, not just future sign-ins.
    await getAuth().revokeRefreshTokens(targetUid);
  }
  await audit.logAdmin(db, audit.entry({
    action: disabled ? 'admin.disableUser' : 'admin.enableUser',
    count: 1, extra: { adminUid, targetUid },
  }));
  return { uid: targetUid, disabled };
});
