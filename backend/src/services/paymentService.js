const {
  COLLECTIONS,
  col,
  getById,
  createDoc,
  runTransaction,
  serializeDoc,
  toDate,
} = require('../db/firestoreRepo');
const { AppError } = require('../middleware/errorHandler');
const { generateReceiptNumber } = require('../utils/helpers');

function computePaymentStatus(totalAmount, paidAmount, dueDate, currentStatus) {
  const remaining = Math.max(0, Number(totalAmount) - Number(paidAmount));
  if (remaining === 0) return { remainingAmount: 0, status: 'paid' };
  if (Number(paidAmount) > 0) return { remainingAmount: remaining, status: 'partially_paid' };
  if (currentStatus === 'overdue' || (dueDate && new Date(dueDate) < new Date())) {
    return { remainingAmount: remaining, status: 'overdue' };
  }
  return { remainingAmount: remaining, status: 'unpaid' };
}

async function createPaymentRecord({
  memberId,
  membershipRecordId = null,
  totalAmount,
  paidAmount,
  method = 'cash',
  statusOverride = null,
  paymentDate = new Date(),
  dueDate = null,
  notes = '',
  adminUserId,
}) {
  const member = await getById(COLLECTIONS.MEMBERS, memberId);
  if (!member) throw new AppError('Member not found', 404);

  const total = Math.max(0, Number(totalAmount));
  const paid = Math.min(total, Math.max(0, Number(paidAmount) || 0));
  const computed = computePaymentStatus(total, paid, dueDate, statusOverride);
  const finalStatus =
    statusOverride && ['paid', 'unpaid', 'partially_paid', 'overdue'].includes(statusOverride)
      ? computed.remainingAmount === 0
        ? 'paid'
        : statusOverride
      : computed.status;

  const payment = await createDoc(COLLECTIONS.PAYMENTS, {
    receiptNumber: generateReceiptNumber(),
    member: member._id,
    membershipRecord: membershipRecordId || member.currentMembership || null,
    totalAmount: total,
    paidAmount: paid,
    remainingAmount: computed.remainingAmount,
    method,
    status: finalStatus,
    paymentDate: new Date(paymentDate),
    dueDate: dueDate ? new Date(dueDate) : null,
    notes,
    recordedBy: adminUserId ? String(adminUserId) : null,
    auditHistory: [],
  });

  return { payment, member };
}

async function updatePaymentWithAudit({
  paymentId,
  paidAmount,
  totalAmount,
  method,
  status,
  notes,
  reason = '',
  adminUserId,
}) {
  return runTransaction(async (tx) => {
    const payRef = col(COLLECTIONS.PAYMENTS).doc(String(paymentId));
    const snap = await tx.get(payRef);
    if (!snap.exists) throw new AppError('Payment record not found', 404);

    const payment = snap.data();
    const prevPaid = payment.paidAmount || 0;
    const prevStatus = payment.status || 'unpaid';
    const prevMethod = payment.method || 'cash';

    const nextTotal = totalAmount !== undefined ? Math.max(0, Number(totalAmount)) : payment.totalAmount;
    const nextPaid =
      paidAmount !== undefined
        ? Math.min(nextTotal, Math.max(0, Number(paidAmount)))
        : payment.paidAmount;

    const computed = computePaymentStatus(
      nextTotal,
      nextPaid,
      toDate(payment.dueDate),
      status || payment.status
    );

    const nextStatus = status && computed.remainingAmount > 0 ? status : computed.status;
    const nextMethod = method || prevMethod;
    const now = new Date();

    const auditEntry = {
      editedBy: String(adminUserId),
      editedAt: now,
      previousPaidAmount: prevPaid,
      newPaidAmount: nextPaid,
      previousStatus: prevStatus,
      newStatus: nextStatus,
      previousMethod: prevMethod,
      newMethod: nextMethod,
      reason: reason || 'Admin payment update',
    };

    const nextAuditHistory = [...(payment.auditHistory || []), auditEntry];
    const updates = {
      totalAmount: nextTotal,
      paidAmount: nextPaid,
      remainingAmount: computed.remainingAmount,
      method: nextMethod,
      status: nextStatus,
      ...(notes !== undefined ? { notes } : {}),
      auditHistory: nextAuditHistory,
      updatedAt: now,
    };

    tx.update(payRef, updates);
    return serializeDoc({
      id: payRef.id,
      exists: true,
      data: () => ({ ...payment, ...updates }),
    });
  });
}

/**
 * Compute per-member aggregated fee summary from Firestore payments collection.
 */
async function getMemberPaymentSummaryMap(memberIds = null) {
  let docs = [];
  if (Array.isArray(memberIds)) {
    if (memberIds.length === 0) return new Map();
    const idSet = new Set(memberIds.map(String));
    // Firestore `in` supports up to 30 values; for larger lists, read once and filter in memory
    if (idSet.size <= 30) {
      const snap = await col(COLLECTIONS.PAYMENTS).where('member', 'in', [...idSet]).get();
      docs = snap.docs;
    } else {
      const snap = await col(COLLECTIONS.PAYMENTS).get();
      docs = snap.docs.filter((d) => idSet.has(String(d.data().member)));
    }
  } else {
    const snap = await col(COLLECTIONS.PAYMENTS).get();
    docs = snap.docs;
  }

  const acc = new Map();
  for (const d of docs) {
    const p = d.data();
    const key = String(p.member);
    if (!acc.has(key)) {
      acc.set(key, {
        totalFee: 0,
        totalPaid: 0,
        remainingBalance: 0,
        hasOverdue: false,
        hasPartial: false,
        lastPaymentDate: null,
      });
    }
    const row = acc.get(key);
    row.totalFee += Number(p.totalAmount || 0);
    row.totalPaid += Number(p.paidAmount || 0);
    row.remainingBalance += Number(p.remainingAmount || 0);
    if (p.status === 'overdue') row.hasOverdue = true;
    if (p.status === 'partially_paid') row.hasPartial = true;

    const pDate = toDate(p.paymentDate);
    if (pDate && (!row.lastPaymentDate || pDate > row.lastPaymentDate)) {
      row.lastPaymentDate = pDate;
    }
  }

  const map = new Map();
  for (const [k, r] of acc.entries()) {
    let overallStatus = 'paid';
    if (r.remainingBalance > 0) {
      if (r.hasOverdue) overallStatus = 'overdue';
      else if (r.hasPartial || r.totalPaid > 0) overallStatus = 'partially_paid';
      else overallStatus = 'unpaid';
    }
    map.set(k, {
      totalFee: r.totalFee,
      totalPaid: r.totalPaid,
      remainingBalance: r.remainingBalance,
      paymentStatus: overallStatus,
      lastPaymentDate: r.lastPaymentDate ? r.lastPaymentDate.toISOString() : null,
    });
  }
  return map;
}

module.exports = {
  computePaymentStatus,
  createPaymentRecord,
  updatePaymentWithAudit,
  getMemberPaymentSummaryMap,
};
