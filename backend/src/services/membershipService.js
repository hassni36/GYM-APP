const {
  COLLECTIONS,
  col,
  getById,
  runTransaction,
  toDate,
  serializeDoc,
} = require('../db/firestoreRepo');
const { AppError } = require('../middleware/errorHandler');
const { addDays, generateReceiptNumber } = require('../utils/helpers');

const DAY_MS = 1000 * 60 * 60 * 24;

function computeMembershipRemainingDays(record, referenceDate = new Date()) {
  if (!record) return 0;
  if (record.status === 'frozen') {
    if (record.frozenRemainingMs !== undefined && record.frozenRemainingMs !== null) {
      return Math.max(0, Math.ceil(Number(record.frozenRemainingMs) / DAY_MS));
    }
    return Math.max(0, Number(record.frozenRemainingDays || 0));
  }
  if (record.status !== 'active') return 0;
  const exp = toDate(record.expiryDate);
  if (!exp) return 0;
  const diffMs = exp.getTime() - referenceDate.getTime();
  return diffMs <= 0 ? 0 : Math.ceil(diffMs / DAY_MS);
}

function getEffectiveMembershipStatus(record, referenceDate = new Date()) {
  if (!record) return 'none';
  if (record.status === 'frozen') return 'frozen';
  if (record.status === 'cancelled') return 'cancelled';
  if (record.status === 'expired') return 'expired';
  const exp = toDate(record.expiryDate);
  if (exp && exp < referenceDate) return 'expired';
  return record.status || 'active';
}

const SYNC_COOLDOWN_MS = 5 * 60 * 1000;
let lastMemorySyncAt = 0;

function resetSyncThrottleForTesting() {
  lastMemorySyncAt = 0;
}

/**
 * Automatically synchronize expired memberships and overdue unpaid payments in Firestore.
 * Throttled in non-test environments via in-memory + Firestore maintenance timestamp to avoid
 * scanning collections on every request; can be forced via `{ force: true }` (e.g. cron).
 */
async function syncExpiredMemberships({ force = false } = {}) {
  const now = new Date();
  const isTest = process.env.NODE_ENV === 'test';

  if (!force && !isTest) {
    if (Date.now() - lastMemorySyncAt < SYNC_COOLDOWN_MS) {
      return { skipped: true };
    }
    try {
      const maintSnap = await col(COLLECTIONS.COUNTERS).doc('maintenance').get();
      const lastSync = toDate(maintSnap.exists ? maintSnap.data()?.lastExpirySyncAt : null);
      if (lastSync && now.getTime() - lastSync.getTime() < SYNC_COOLDOWN_MS) {
        lastMemorySyncAt = lastSync.getTime();
        return { skipped: true };
      }
    } catch {
      // Proceed if maintenance doc read fails
    }
  }

  // Uses composite index (status ASC, expiryDate ASC) when available
  let activeExpiredSnap;
  try {
    activeExpiredSnap = await col(COLLECTIONS.MEMBERSHIPS)
      .where('status', '==', 'active')
      .where('expiryDate', '<', now)
      .limit(400)
      .get();
  } catch {
    activeExpiredSnap = await col(COLLECTIONS.MEMBERSHIPS).where('status', '==', 'active').limit(400).get();
  }

  const expiredRefs = [];
  for (const doc of activeExpiredSnap.docs) {
    const exp = toDate(doc.data().expiryDate);
    if (exp && exp < now) {
      expiredRefs.push(doc.ref);
    }
  }

  if (expiredRefs.length > 0) {
    const db = require('../config/db').getDB();
    for (let i = 0; i < expiredRefs.length; i += 400) {
      const batch = db.batch();
      expiredRefs.slice(i, i + 400).forEach((ref) => {
        batch.update(ref, { status: 'expired', updatedAt: now });
      });
      await batch.commit();
    }
  }

  const settings = await getById(COLLECTIONS.SETTINGS, 'primary');
  const overdueDays = settings?.autoMarkOverdueDays || 7;
  const overdueCutoff = addDays(now, -overdueDays);

  const unpaidSnap = await col(COLLECTIONS.PAYMENTS).where('status', '==', 'unpaid').limit(400).get();
  const overdueRefs = [];
  for (const doc of unpaidSnap.docs) {
    const d = doc.data();
    if ((d.remainingAmount || 0) <= 0) continue;
    const due = toDate(d.dueDate);
    const created = toDate(d.createdAt);
    if ((due && due < now) || (!due && created && created < overdueCutoff)) {
      overdueRefs.push(doc.ref);
    }
  }

  if (overdueRefs.length > 0) {
    const db = require('../config/db').getDB();
    for (let i = 0; i < overdueRefs.length; i += 400) {
      const batch = db.batch();
      overdueRefs.slice(i, i + 400).forEach((ref) => {
        batch.update(ref, { status: 'overdue', updatedAt: now });
      });
      await batch.commit();
    }
  }

  lastMemorySyncAt = now.getTime();
  if (!isTest) {
    await col(COLLECTIONS.COUNTERS)
      .doc('maintenance')
      .set({ lastExpirySyncAt: now, updatedAt: now }, { merge: true })
      .catch(() => {});
  }

  return { skipped: false, expiredUpdated: expiredRefs.length, overdueUpdated: overdueRefs.length };
}

/**
 * Atomically assign or renew a membership and create the linked Payment ledger document inside a Firestore transaction.
 */
async function assignOrRenewMembership({
  memberId,
  packageId,
  startDate,
  expiryDate,
  paidAmount = 0,
  paymentMethod = 'cash',
  notes = '',
  adminUserId = null,
  isRenewal = false,
}) {
  return runTransaction(async (tx) => {
    const memberRef = col(COLLECTIONS.MEMBERS).doc(String(memberId));
    const pkgRef = col(COLLECTIONS.PACKAGES).doc(String(packageId));

    const [memberSnap, pkgSnap] = await Promise.all([tx.get(memberRef), tx.get(pkgRef)]);
    if (!memberSnap.exists) throw new AppError('Member not found', 404);
    if (!pkgSnap.exists) throw new AppError('Membership package not found', 404);

    const memberData = memberSnap.data();
    const pkgData = pkgSnap.data();

    let prevSnap = null;
    const prevId = memberData.currentMembership || null;
    if (prevId) {
      prevSnap = await tx.get(col(COLLECTIONS.MEMBERSHIPS).doc(String(prevId)));
    }

    const now = new Date();
    let effectiveStart = startDate ? new Date(startDate) : now;

    if (isRenewal && prevSnap && prevSnap.exists) {
      const prevData = prevSnap.data();
      const prevExpiry = toDate(prevData.expiryDate);
      if (prevData.status === 'frozen') {
        const preservedMs = Math.max(0, Number(prevData.frozenRemainingMs || 0));
        if (!startDate) {
          effectiveStart = new Date(now.getTime() + preservedMs);
        }
        tx.update(prevSnap.ref, { status: 'cancelled', updatedAt: now });
      } else {
        if (!startDate && prevExpiry) {
          effectiveStart = prevExpiry > now ? prevExpiry : now;
        }
        if (prevData.status === 'active' && prevExpiry && prevExpiry <= now) {
          tx.update(prevSnap.ref, { status: 'expired', updatedAt: now });
        }
      }
    } else if (
      prevSnap &&
      prevSnap.exists &&
      ['active', 'frozen'].includes(prevSnap.data().status)
    ) {
      tx.update(prevSnap.ref, { status: isRenewal ? 'active' : 'cancelled', updatedAt: now });
    }

    const effectiveExpiry = expiryDate
      ? new Date(expiryDate)
      : addDays(effectiveStart, pkgData.durationDays);

    const recordStatus = effectiveExpiry < now ? 'expired' : 'active';
    const recordRef = col(COLLECTIONS.MEMBERSHIPS).doc();

    const recordPayload = {
      member: memberRef.id,
      package: pkgRef.id,
      packageName: pkgData.name,
      durationDays: pkgData.durationDays,
      price: pkgData.price,
      startDate: effectiveStart,
      expiryDate: effectiveExpiry,
      status: recordStatus,
      renewedFrom: isRenewal ? prevId : null,
      notes: notes || '',
      createdBy: adminUserId ? String(adminUserId) : null,
      createdAt: now,
      updatedAt: now,
    };

    tx.set(recordRef, recordPayload);

    const memberUpdates = {
      currentMembership: recordRef.id,
      updatedAt: now,
    };
    if (memberData.status === 'inactive' && recordStatus === 'active') {
      memberUpdates.status = 'active';
    }
    tx.update(memberRef, memberUpdates);

    const numericPaid = Math.max(0, Number(paidAmount) || 0);
    const clampedPaid = Math.min(numericPaid, pkgData.price);
    const remaining = Math.max(0, pkgData.price - clampedPaid);
    let paymentStatus = 'unpaid';
    if (remaining === 0) paymentStatus = 'paid';
    else if (clampedPaid > 0) paymentStatus = 'partially_paid';

    const paymentRef = col(COLLECTIONS.PAYMENTS).doc();
    const paymentPayload = {
      receiptNumber: generateReceiptNumber(),
      member: memberRef.id,
      membershipRecord: recordRef.id,
      totalAmount: pkgData.price,
      paidAmount: clampedPaid,
      remainingAmount: remaining,
      method: paymentMethod,
      status: paymentStatus,
      paymentDate: now,
      dueDate: addDays(effectiveStart, 7),
      notes: notes || `${isRenewal ? 'Renewal' : 'Membership'}: ${pkgData.name}`,
      recordedBy: adminUserId ? String(adminUserId) : null,
      auditHistory: [],
      createdAt: now,
      updatedAt: now,
    };

    tx.set(paymentRef, paymentPayload);

    return {
      record: serializeDoc({ id: recordRef.id, exists: true, data: () => recordPayload }),
      payment: serializeDoc({ id: paymentRef.id, exists: true, data: () => paymentPayload }),
      member: serializeDoc({
        id: memberRef.id,
        exists: true,
        data: () => ({ ...memberData, ...memberUpdates }),
      }),
      pkg: serializeDoc({ id: pkgRef.id, exists: true, data: () => pkgData }),
    };
  });
}

/**
 * Manually freeze an active membership indefinitely, preserving exact remaining paid time
 * without touching payment records or creating duplicate membership documents.
 */
async function freezeMembership({
  membershipRecordId,
  reason = '',
  adminUser = null,
  atDate = null,
}) {
  return runTransaction(async (tx) => {
    const recRef = col(COLLECTIONS.MEMBERSHIPS).doc(String(membershipRecordId));
    const recSnap = await tx.get(recRef);
    if (!recSnap.exists) throw new AppError('Membership record not found', 404);

    const recData = recSnap.data();
    const memberRef = col(COLLECTIONS.MEMBERS).doc(String(recData.member));
    const memberSnap = await tx.get(memberRef);
    const memberData = memberSnap.exists ? memberSnap.data() : null;

    if (recData.status === 'frozen') {
      throw new AppError('Membership is already frozen', 409);
    }
    if (recData.status !== 'active') {
      throw new AppError(`Cannot freeze a ${recData.status} membership`, 400);
    }

    const now = atDate ? new Date(atDate) : new Date();
    const expDate = toDate(recData.expiryDate);
    const expMs = expDate ? expDate.getTime() : 0;
    const remainingMs = Math.max(0, expMs - now.getTime());

    if (remainingMs <= 0) {
      throw new AppError('Cannot freeze an expired membership with 0 remaining days', 400);
    }

    const remainingDays = Math.ceil(remainingMs / DAY_MS);
    const adminId = adminUser ? String(adminUser._id || adminUser.id) : null;
    const adminName = adminUser?.name || adminUser?.email || 'Admin';
    const cleanReason = String(reason || '').trim();

    const historyEntry = {
      action: 'freeze',
      timestamp: now,
      adminId,
      adminName,
      adminEmail: adminUser?.email || '',
      reason: cleanReason,
      remainingDaysAtAction: remainingDays,
      remainingMsAtAction: remainingMs,
      frozenDurationMs: 0,
      previousExpiryDate: expDate,
      newExpiryDate: null,
    };

    const nextHistory = [...(recData.freezeHistory || []), historyEntry];
    const updates = {
      status: 'frozen',
      frozenAt: now,
      frozenBy: adminId,
      frozenByName: adminName,
      freezeReason: cleanReason,
      frozenRemainingMs: remainingMs,
      frozenRemainingDays: remainingDays,
      totalFrozenMs: Number(recData.totalFrozenMs || 0),
      freezeHistory: nextHistory,
      updatedAt: now,
    };

    tx.update(recRef, updates);

    return {
      record: serializeDoc({ id: recRef.id, exists: true, data: () => ({ ...recData, ...updates }) }),
      member: memberData
        ? serializeDoc({ id: memberRef.id, exists: true, data: () => memberData })
        : null,
      remainingDays,
    };
  });
}

/**
 * Manually unfreeze a frozen membership, resuming its expiry countdown from today
 * with all remaining paid days preserved intact.
 */
async function unfreezeMembership({
  membershipRecordId,
  reason = '',
  adminUser = null,
  atDate = null,
}) {
  return runTransaction(async (tx) => {
    const recRef = col(COLLECTIONS.MEMBERSHIPS).doc(String(membershipRecordId));
    const recSnap = await tx.get(recRef);
    if (!recSnap.exists) throw new AppError('Membership record not found', 404);

    const recData = recSnap.data();
    const memberRef = col(COLLECTIONS.MEMBERS).doc(String(recData.member));
    const memberSnap = await tx.get(memberRef);
    const memberData = memberSnap.exists ? memberSnap.data() : null;

    if (recData.status !== 'frozen') {
      throw new AppError('Only frozen memberships can be unfrozen', 400);
    }

    const now = atDate ? new Date(atDate) : new Date();
    const preservedMs =
      recData.frozenRemainingMs !== undefined && recData.frozenRemainingMs !== null
        ? Math.max(0, Number(recData.frozenRemainingMs))
        : Math.max(0, Number(recData.frozenRemainingDays || 0)) * DAY_MS;

    const frozenAtDate = toDate(recData.frozenAt) || now;
    const frozenDurationMs = Math.max(0, now.getTime() - frozenAtDate.getTime());
    const newExpiryDate = new Date(now.getTime() + preservedMs);
    const resumedDays = Math.max(0, Math.ceil(preservedMs / DAY_MS));

    const adminId = adminUser ? String(adminUser._id || adminUser.id) : null;
    const adminName = adminUser?.name || adminUser?.email || 'Admin';
    const cleanReason = String(reason || '').trim();

    const historyEntry = {
      action: 'unfreeze',
      timestamp: now,
      adminId,
      adminName,
      adminEmail: adminUser?.email || '',
      reason: cleanReason,
      remainingDaysAtAction: resumedDays,
      remainingMsAtAction: preservedMs,
      frozenDurationMs,
      previousExpiryDate: toDate(recData.expiryDate),
      newExpiryDate,
    };

    const nextHistory = [...(recData.freezeHistory || []), historyEntry];
    const totalFrozenMs = Number(recData.totalFrozenMs || 0) + frozenDurationMs;

    const updates = {
      status: preservedMs > 0 ? 'active' : 'expired',
      expiryDate: newExpiryDate,
      frozenAt: null,
      frozenBy: null,
      frozenByName: '',
      freezeReason: '',
      frozenRemainingMs: 0,
      frozenRemainingDays: 0,
      lastUnfrozenAt: now,
      lastUnfrozenBy: adminId,
      lastUnfrozenByName: adminName,
      totalFrozenMs,
      freezeHistory: nextHistory,
      updatedAt: now,
    };

    tx.update(recRef, updates);

    return {
      record: serializeDoc({ id: recRef.id, exists: true, data: () => ({ ...recData, ...updates }) }),
      member: memberData
        ? serializeDoc({ id: memberRef.id, exists: true, data: () => memberData })
        : null,
      resumedDays,
      newExpiryDate: newExpiryDate.toISOString(),
      frozenDurationMs,
    };
  });
}

module.exports = {
  computeMembershipRemainingDays,
  getEffectiveMembershipStatus,
  syncExpiredMemberships,
  assignOrRenewMembership,
  freezeMembership,
  unfreezeMembership,
  resetSyncThrottleForTesting,
};
