const bcrypt = require('bcryptjs');
const { COLLECTIONS, col, createDoc, runTransaction } = require('../db/firestoreRepo');

async function hashPassword(plainPassword) {
  const salt = await bcrypt.genSalt(12);
  return bcrypt.hash(plainPassword, salt);
}

async function comparePassword(plainPassword, passwordHash) {
  if (!passwordHash) return false;
  return bcrypt.compare(plainPassword, passwordHash);
}

function formatDateKey(date = new Date()) {
  const d = new Date(date);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addDays(date, days) {
  const result = new Date(date);
  result.setDate(result.getDate() + Number(days));
  return result;
}

function daysRemaining(expiryDate) {
  if (!expiryDate) return 0;
  const diffMs = new Date(expiryDate).getTime() - Date.now();
  return Math.ceil(diffMs / (1000 * 60 * 60 * 24));
}

function normalizePhoneForWhatsApp(rawPhone) {
  if (!rawPhone) return '';
  let cleaned = String(rawPhone).replace(/[^\d+]/g, '');
  if (cleaned.startsWith('00')) {
    cleaned = '+' + cleaned.slice(2);
  }
  if (cleaned.startsWith('+')) {
    return cleaned.slice(1);
  }
  if (cleaned.startsWith('0') && cleaned.length === 11) {
    return '92' + cleaned.slice(1);
  }
  return cleaned;
}

/**
 * Atomically allocate unique sequential Member IDs (GYM-1001, GYM-1002, ...) via Firestore transaction.
 */
async function generateUniqueMemberCode() {
  const counterRef = col(COLLECTIONS.COUNTERS).doc('memberCode');
  const codeNumber = await runTransaction(async (tx) => {
    const snap = await tx.get(counterRef);
    let nextNum = 1001;
    if (snap.exists) {
      const current = Number(snap.data()?.lastNumber || 1000);
      nextNum = current + 1;
    }
    tx.set(counterRef, { lastNumber: nextNum, updatedAt: new Date() }, { merge: true });
    return nextNum;
  });

  // Extra safety verification against existing members
  let candidate = codeNumber;
  while (true) {
    const code = `GYM-${candidate}`;
    const existing = await col(COLLECTIONS.MEMBERS).where('memberCode', '==', code).limit(1).get();
    if (existing.empty) return code;
    candidate += 1;
  }
}

function generateReceiptNumber() {
  const now = new Date();
  const y = now.getFullYear().toString().slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `RCP-${y}${m}${d}-${rand}`;
}

async function recordAudit({ req, actorUser, action, entityType, entityId = '', summary, metadata = {} }) {
  try {
    const user = actorUser || (req ? req.user : null);
    await createDoc(COLLECTIONS.AUDIT_LOGS, {
      actorUser: user ? String(user._id || user.id) : null,
      actorRole: user ? user.role : 'system',
      action,
      entityType,
      entityId: String(entityId || ''),
      summary,
      metadata,
      ipAddress: req ? req.ip || '' : '',
    });
  } catch (_err) {
    // Audit log failures must not interrupt business operations
  }
}

module.exports = {
  hashPassword,
  comparePassword,
  formatDateKey,
  addDays,
  daysRemaining,
  normalizePhoneForWhatsApp,
  generateUniqueMemberCode,
  generateReceiptNumber,
  recordAudit,
};
