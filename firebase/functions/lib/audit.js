'use strict';
/**
 * Audit logging. سجل التدقيق.
 *
 * One entry per AI-key call and per key/admin management action, under
 * users/{uid}/auditLog (admin actions also/instead under adminAudit).
 * Entries contain ONLY: action, keyId, count, hashed IP, timestamp.
 * NEVER log the key secret, item content, or state content — the log is
 * readable by the account owner in the app and must stay safe to show.
 * ممنوع تسجيل السر أو محتوى البيانات في السجل نهائيًا.
 */
const crypto = require('crypto');

function hashIp(ip) {
  const salt = process.env.AUDIT_IP_SALT || 'youmy-audit';
  return crypto.createHash('sha256')
    .update(`${salt}:${ip || 'unknown'}`, 'utf8').digest('hex').slice(0, 32);
}

function clientIp(req) {
  // Behind Google's frontend, req.ip is set by Express from X-Forwarded-For.
  return (req && (req.ip || (req.headers && req.headers['x-forwarded-for']))) || 'unknown';
}

/** Build an audit entry object (caller writes it, often inside a tx/batch). */
function entry({ action, keyId = null, count = 0, ip = null, extra = {} }) {
  return {
    action,
    keyId,
    count,
    ipHash: ip ? hashIp(ip) : null,
    ts: Date.now(),
    ...extra,
  };
}

async function logUser(db, uid, e) {
  await db.collection('users').doc(uid).collection('auditLog').add(e);
}

async function logAdmin(db, e) {
  await db.collection('adminAudit').add(e);
}

module.exports = { entry, logUser, logAdmin, hashIp, clientIp };
