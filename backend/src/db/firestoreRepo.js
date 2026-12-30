const { getDB } = require('../config/db');

const COLLECTIONS = {
  USERS: 'users',
  ADMINS: 'admins',
  MEMBERS: 'members',
  PACKAGES: 'membershipPackages',
  MEMBERSHIPS: 'membershipRecords',
  PAYMENTS: 'payments',
  ATTENDANCE: 'attendance',
  WORKOUT_PLANS: 'workoutPlans',
  DIET_PLANS: 'dietPlans',
  NOTIFICATIONS: 'notifications',
  WA_TEMPLATES: 'whatsAppTemplates',
  WA_LOGS: 'whatsAppLogs',
  RENEWAL_REQUESTS: 'renewalRequests',
  SETTINGS: 'gymSettings',
  AUDIT_LOGS: 'auditLogs',
  COUNTERS: 'counters',
  REVOKED_TOKENS: 'revokedTokens',
  RATE_LIMITS: 'rateLimits',
  QR_CREDENTIALS: 'qrCredentials',
  QR_SCAN_LOGS: 'qrScanLogs',
  AI_CONVERSATIONS: 'aiConversations',
};

function toDate(val) {
  if (!val) return null;
  if (val instanceof Date) return val;
  if (typeof val.toDate === 'function') return val.toDate();
  if (typeof val === 'string' || typeof val === 'number') {
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function serializeValue(val) {
  if (val === undefined || val === null) return val;
  if (val instanceof Date) return val.toISOString();
  if (typeof val.toDate === 'function') return val.toDate().toISOString();
  if (Array.isArray(val)) return val.map(serializeValue);
  if (typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = serializeValue(v);
    }
    return out;
  }
  return val;
}

function serializeDoc(docSnap) {
  if (!docSnap) return null;
  const exists = typeof docSnap.exists === 'function' ? docSnap.exists() : docSnap.exists;
  if (!exists) return null;
  const raw = typeof docSnap.data === 'function' ? docSnap.data() : docSnap;
  const serialized = serializeValue(raw);
  return {
    _id: docSnap.id,
    id: docSnap.id,
    ...serialized,
  };
}

function col(name) {
  return getDB().collection(name);
}

async function getById(collectionName, id) {
  if (!id) return null;
  const snap = await col(collectionName).doc(String(id)).get();
  return serializeDoc(snap);
}

async function getByIds(collectionName, ids) {
  const unique = [...new Set((ids || []).filter(Boolean).map(String))];
  if (unique.length === 0) return new Map();

  const db = getDB();
  const refs = unique.map((id) => db.collection(collectionName).doc(id));
  const snaps = await db.getAll(...refs);
  const map = new Map();
  for (const s of snaps) {
    const item = serializeDoc(s);
    if (item) map.set(item._id, item);
  }
  return map;
}

async function listAll(collectionName, filters = [], orderBy = null, limitCount = null) {
  let q = col(collectionName);
  for (const [field, op, value] of filters) {
    q = q.where(field, op, value);
  }
  if (orderBy) {
    const [field, dir = 'desc'] = orderBy;
    q = q.orderBy(field, dir);
  }
  if (limitCount) {
    q = q.limit(limitCount);
  }
  const snap = await q.get();
  return snap.docs.map(serializeDoc);
}

async function findOneBy(collectionName, field, value) {
  const snap = await col(collectionName).where(field, '==', value).limit(1).get();
  if (snap.empty) return null;
  return serializeDoc(snap.docs[0]);
}

async function createDoc(collectionName, data, customId = null) {
  const now = new Date();
  const payload = {
    ...data,
    createdAt: data.createdAt || now,
    updatedAt: now,
  };
  const ref = customId ? col(collectionName).doc(String(customId)) : col(collectionName).doc();
  await ref.set(payload);
  const snap = await ref.get();
  return serializeDoc(snap);
}

async function updateDoc(collectionName, id, updates) {
  const ref = col(collectionName).doc(String(id));
  const payload = {
    ...updates,
    updatedAt: new Date(),
  };
  await ref.update(payload);
  const snap = await ref.get();
  return serializeDoc(snap);
}

async function upsertDoc(collectionName, id, data) {
  const ref = col(collectionName).doc(String(id));
  const snap = await ref.get();
  const now = new Date();
  if (!snap.exists) {
    await ref.set({ ...data, createdAt: now, updatedAt: now });
  } else {
    await ref.set({ ...data, updatedAt: now }, { merge: true });
  }
  const updated = await ref.get();
  return serializeDoc(updated);
}

async function deleteDoc(collectionName, id) {
  const ref = col(collectionName).doc(String(id));
  const snap = await ref.get();
  if (!snap.exists) return false;
  await ref.delete();
  return true;
}

async function runTransaction(fn) {
  return getDB().runTransaction(fn);
}

async function batchDeleteByQuery(collectionName, field, value) {
  const snap = await col(collectionName).where(field, '==', value).get();
  if (snap.empty) return 0;
  const db = getDB();
  let count = 0;
  for (let i = 0; i < snap.docs.length; i += 400) {
    const batch = db.batch();
    snap.docs.slice(i, i + 400).forEach((d) => {
      batch.delete(d.ref);
      count += 1;
    });
    await batch.commit();
  }
  return count;
}

module.exports = {
  COLLECTIONS,
  toDate,
  serializeDoc,
  serializeValue,
  col,
  getById,
  getByIds,
  listAll,
  findOneBy,
  createDoc,
  updateDoc,
  upsertDoc,
  deleteDoc,
  runTransaction,
  batchDeleteByQuery,
};
