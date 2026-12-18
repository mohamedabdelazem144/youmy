'use strict';
/**
 * Merge AI-supplied items into the user's whole-DB state document.
 * دمج العناصر اللي الذكاء الاصطناعي بيبعتها في قاعدة بيانات المستخدم.
 *
 * State doc: users/{uid}/state/main {data: "<whole db JSON string>", updatedAt}
 * The DB shape mirrors app/js/store.js seed(). Only the array collections
 * below may be touched by an AI key — never settings (PIN hash, limits),
 * never files metadata (blobs live on-device / in Storage), never cache.
 *
 * Scope semantics:
 *   add  — append/merge NEW items only. An item whose id already exists
 *          is skipped (counted in `skipped`), never overwritten.
 *   edit — may also update existing items by id (shallow field merge,
 *          id preserved). Edit implies add for new items.
 *   Neither scope can delete anything. Deletion stays in the app.
 */
const crypto = require('crypto');

const ALLOWED_COLLECTIONS = [
  'tasks', 'expenses', 'debts', 'subs', 'habits', 'sleep', 'exercise',
  'occasions', 'shopping', 'notes', 'links', 'places', 'books',
  'studySessions', 'pages',
];

const MAX_ITEMS_PER_CALL = 100;
const MAX_ITEM_BYTES = 32 * 1024;
const MAX_STATE_BYTES = 900 * 1024; // stay under the rules cap + 1 MiB doc limit

class MergeError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function newId() {
  // Same flavour as the app's Y.uid(): time + random, url-safe.
  return Date.now().toString(36) + crypto.randomBytes(6).toString('hex');
}

/** Recursively drop prototype-pollution keys from untrusted JSON. */
function sanitize(value, depth) {
  if (depth > 12) throw new MergeError(400, 'payload nested too deeply');
  if (Array.isArray(value)) return value.map((v) => sanitize(v, depth + 1));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      out[k] = sanitize(v, depth + 1);
    }
    return out;
  }
  return value;
}

/**
 * Normalize the request body into {collectionName: [item, ...]}.
 * Accepted shapes:
 *   {"tasks": [{...}], "notes": [{...}]}          (multi-collection)
 *   {"collection": "tasks", "items": [{...}]}     (single collection)
 */
function normalizePayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new MergeError(400, 'body must be a JSON object');
  }
  let map;
  const TYPE_MAP = { task: 'tasks', expense: 'expenses', note: 'notes', habit: 'habits' };
  if (typeof body.type === 'string' && TYPE_MAP[body.type]) {
    const { type, ...item } = body;
    map = { [TYPE_MAP[type]]: [item] };
  } else if (typeof body.collection === 'string' && Array.isArray(body.items)) {
    map = { [body.collection]: body.items };
  } else {
    map = body;
  }
  const out = {};
  let total = 0;
  for (const [collection, items] of Object.entries(map)) {
    if (!ALLOWED_COLLECTIONS.includes(collection)) {
      throw new MergeError(400, `collection not allowed: ${collection}`);
    }
    if (!Array.isArray(items)) {
      throw new MergeError(400, `${collection} must be an array`);
    }
    total += items.length;
    if (total > MAX_ITEMS_PER_CALL) {
      throw new MergeError(400, `too many items (max ${MAX_ITEMS_PER_CALL} per call)`);
    }
    out[collection] = items.map((item) => validateItem(collection, item));
  }
  if (total === 0) throw new MergeError(400, 'no items supplied');
  return out;
}

function validateItem(collection, item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    throw new MergeError(400, `each ${collection} item must be an object`);
  }
  const clean = sanitize(item, 0);
  if (Buffer.byteLength(JSON.stringify(clean), 'utf8') > MAX_ITEM_BYTES) {
    throw new MergeError(413, `a ${collection} item exceeds ${MAX_ITEM_BYTES} bytes`);
  }
  if (clean.id !== undefined &&
      (typeof clean.id !== 'string' || clean.id.length === 0 || clean.id.length > 64)) {
    throw new MergeError(400, 'item id must be a string of 1-64 chars');
  }
  return clean;
}

/** Minimal skeleton if the user has never synced yet (mirrors seed()). */
function emptyDb() {
  const db = { version: 1, updatedAt: Date.now(), settings: {} };
  for (const c of ALLOWED_COLLECTIONS) db[c] = [];
  return db;
}

function parseStateDoc(snap) {
  if (!snap.exists) return emptyDb();
  const data = (snap.data() || {}).data;
  if (typeof data !== 'string') return emptyDb();
  try {
    const db = JSON.parse(data);
    if (!db || typeof db !== 'object' || Array.isArray(db)) return emptyDb();
    return db;
  } catch {
    // Corrupt state: refuse to overwrite it silently from the AI path.
    throw new MergeError(409, 'stored state is not valid JSON; open the app to re-sync');
  }
}

/**
 * Apply normalized payload to a parsed DB object (mutates db).
 * Returns {added, updated, skipped}.
 */
function applyMerge(db, payload, scopes) {
  const canEdit = scopes.includes('edit');
  let added = 0, updated = 0, skipped = 0;
  for (const [collection, items] of Object.entries(payload)) {
    if (!Array.isArray(db[collection])) db[collection] = [];
    const byId = new Map();
    db[collection].forEach((existing, idx) => {
      if (existing && typeof existing.id === 'string') byId.set(existing.id, idx);
    });
    for (const item of items) {
      if (!item.id) item.id = newId();
      const idx = byId.get(item.id);
      if (idx === undefined) {
        byId.set(item.id, db[collection].length);
        db[collection].push(item);
        added++;
      } else if (canEdit) {
        db[collection][idx] = { ...db[collection][idx], ...item, id: item.id };
        updated++;
      } else {
        skipped++; // add-only key tried to touch an existing item
      }
    }
  }
  return { added, updated, skipped };
}

/** Serialize + enforce the size cap before writing the state doc. */
function serializeState(db) {
  db.updatedAt = Date.now();
  const data = JSON.stringify(db);
  if (Buffer.byteLength(data, 'utf8') > MAX_STATE_BYTES) {
    throw new MergeError(413, 'state would exceed the 900KB sync limit');
  }
  return { data, updatedAt: db.updatedAt };
}

/** Strip secrets before returning state to a read-scoped AI key. */
function publicState(db) {
  const copy = JSON.parse(JSON.stringify(db));
  if (copy.settings && typeof copy.settings === 'object') {
    delete copy.settings.pinHash;
    delete copy.settings.pinSalt;
  }
  delete copy.cache; // weather/prayer/coords cache is noise for an AI
  return copy;
}

module.exports = {
  ALLOWED_COLLECTIONS, MAX_ITEMS_PER_CALL, MergeError,
  normalizePayload, parseStateDoc, applyMerge, serializeState, publicState,
};
