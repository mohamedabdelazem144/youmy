'use strict';
/**
 * AI access keys — generation, hashing, verification.
 * مفاتيح وصول الذكاء الاصطناعي: إنشاء وتشفير وتحقق.
 *
 * Key format:  yk_<keyId>_<secret>
 *   keyId  = 16 hex chars (public lookup id, safe to log/show)
 *   secret = 43-char base64url (256 bits), shown to the user ONCE
 * Only sha256(salt + ':' + secret) is stored, in aiKeySecrets/{keyId},
 * a collection no client can read (see firestore.rules). The metadata
 * the app displays lives in users/{uid}/aiKeys/{keyId} with no hash.
 */
const crypto = require('crypto');

const KEY_RE = /^yk_([a-f0-9]{16})_([A-Za-z0-9_-]{32,128})$/;
const VALID_SCOPES = ['read', 'add', 'edit'];

function generateKey() {
  const keyId = crypto.randomBytes(8).toString('hex');
  const secret = crypto.randomBytes(32).toString('base64url');
  const salt = crypto.randomBytes(16).toString('hex');
  return {
    keyId,
    secret,
    salt,
    hash: hashSecret(salt, secret),
    plaintext: `yk_${keyId}_${secret}`,
  };
}

function hashSecret(salt, secret) {
  return crypto.createHash('sha256').update(`${salt}:${secret}`, 'utf8').digest('hex');
}

/** Parse an Authorization header. Returns {keyId, secret} or null. */
function parseBearer(header) {
  if (typeof header !== 'string') return null;
  const m = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!m) return null;
  const km = KEY_RE.exec(m[1].trim());
  if (!km) return null;
  return { keyId: km[1], secret: km[2] };
}

/**
 * Verify a presented key against Firestore.
 * Returns {uid, keyId, scopes} on success, null on any failure
 * (unknown id, wrong secret, revoked). A dummy comparison runs when the
 * keyId does not exist so response timing does not reveal which ids exist.
 */
async function verifyKey(db, presented) {
  const snap = await db.collection('aiKeySecrets').doc(presented.keyId).get();
  if (!snap.exists) {
    const dummy = Buffer.from(hashSecret('0'.repeat(32), presented.secret), 'hex');
    crypto.timingSafeEqual(dummy, Buffer.alloc(32));
    return null;
  }
  const doc = snap.data() || {};
  if (doc.revoked === true || typeof doc.hash !== 'string' ||
      typeof doc.salt !== 'string' || typeof doc.uid !== 'string') {
    return null;
  }
  const expected = Buffer.from(doc.hash, 'hex');
  const actual = Buffer.from(hashSecret(doc.salt, presented.secret), 'hex');
  if (expected.length !== actual.length ||
      !crypto.timingSafeEqual(expected, actual)) {
    return null;
  }
  const scopes = Array.isArray(doc.scopes)
    ? doc.scopes.filter((s) => VALID_SCOPES.includes(s))
    : [];
  return { uid: doc.uid, keyId: presented.keyId, scopes };
}

function validateScopes(scopes) {
  if (!Array.isArray(scopes) || scopes.length === 0) return null;
  const clean = [...new Set(scopes)];
  if (!clean.every((s) => VALID_SCOPES.includes(s))) return null;
  return clean;
}

module.exports = { generateKey, hashSecret, parseBearer, verifyKey, validateScopes, VALID_SCOPES };
