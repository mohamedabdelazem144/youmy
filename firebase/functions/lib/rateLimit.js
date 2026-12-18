'use strict';
/**
 * Per-key rate limiting: 60/min and 1000/day by default (env-tunable).
 * حد الاستخدام لكل مفتاح: 60 في الدقيقة و1000 في اليوم افتراضيًا.
 *
 * Two layers:
 *  1. In-memory sliding window per function instance — fast reject for
 *     bursts hitting the same instance. Not authoritative (instances
 *     scale out), which is why layer 2 exists.
 *  2. Firestore counter doc aiRateLimits/{keyId} updated in a transaction
 *     — authoritative across instances. Fixed windows (minute / UTC day).
 *     Cost: one transaction per authenticated AI call. At 1000/day/key
 *     that is bounded and cheap; do not remove it for "performance".
 *
 * Failed-auth attempts are limited in-memory per IP hash so key guessing
 * gets throttled even before a valid keyId is known.
 */
const PER_MIN = parseInt(process.env.AI_RATE_PER_MIN || '60', 10);
const PER_DAY = parseInt(process.env.AI_RATE_PER_DAY || '1000', 10);
const FAILED_PER_MIN = 30;

const memoryHits = new Map(); // keyId -> [timestamps]
const failedHits = new Map(); // ipHash -> [timestamps]

function slidingWindow(map, id, limit, now) {
  const cutoff = now - 60 * 1000;
  const hits = (map.get(id) || []).filter((t) => t > cutoff);
  if (hits.length >= limit) {
    map.set(id, hits);
    return false;
  }
  hits.push(now);
  map.set(id, hits);
  if (map.size > 10000) map.clear(); // crude memory guard
  return true;
}

/** Returns true if this failed-auth attempt may proceed, false to 429. */
function checkFailedAuth(ipHash) {
  return slidingWindow(failedHits, ipHash, FAILED_PER_MIN, Date.now());
}

/**
 * Authoritative check + increment. Throws {status:429, retryAfterSec}
 * when a limit is exceeded; resolves otherwise.
 */
async function checkAndCount(db, keyId) {
  const now = Date.now();
  if (!slidingWindow(memoryHits, keyId, PER_MIN, now)) {
    const err = new Error('rate limit exceeded (per minute)');
    err.status = 429; err.retryAfterSec = 60;
    throw err;
  }
  const minuteWindow = Math.floor(now / 60000);
  const dayWindow = Math.floor(now / 86400000); // UTC day
  const ref = db.collection('aiRateLimits').doc(keyId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const cur = snap.exists ? snap.data() : {};
    const minuteCount = cur.minuteWindow === minuteWindow ? (cur.minuteCount || 0) : 0;
    const dayCount = cur.dayWindow === dayWindow ? (cur.dayCount || 0) : 0;
    if (minuteCount >= PER_MIN) {
      const err = new Error('rate limit exceeded (per minute)');
      err.status = 429;
      err.retryAfterSec = 60 - Math.floor((now % 60000) / 1000);
      throw err;
    }
    if (dayCount >= PER_DAY) {
      const err = new Error('rate limit exceeded (per day)');
      err.status = 429;
      err.retryAfterSec = 86400 - Math.floor((now % 86400000) / 1000);
      throw err;
    }
    tx.set(ref, {
      minuteWindow, minuteCount: minuteCount + 1,
      dayWindow, dayCount: dayCount + 1,
      updatedAt: now,
    });
  });
}

module.exports = { checkAndCount, checkFailedAuth, PER_MIN, PER_DAY };
