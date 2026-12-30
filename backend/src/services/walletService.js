const {
  COLLECTIONS,
  listAll,
  getById,
  getByIds,
} = require('../db/firestoreRepo');
const { AppError } = require('../middleware/errorHandler');
const { getMemberPaymentSummaryMap } = require('./paymentService');
const {
  syncExpiredMemberships,
  computeMembershipRemainingDays,
  getEffectiveMembershipStatus,
} = require('./membershipService');
const { ensureSystemDefaults } = require('../utils/seedDefaults');

function mapWalletStatus(currentMembership, pendingRenewalCount = 0) {
  if (!currentMembership) {
    return pendingRenewalCount > 0 ? 'PENDING' : 'EXPIRED';
  }
  const effective = getEffectiveMembershipStatus(currentMembership);
  if (effective === 'frozen') return 'FROZEN';
  if (effective === 'active') return 'ACTIVE';
  if (effective === 'pending') return 'PENDING';
  return 'EXPIRED';
}

function buildFreezeHistory(memberships = [], adminMap = new Map()) {
  const events = [];
  for (const rec of memberships) {
    const history = Array.isArray(rec.freezeHistory) ? rec.freezeHistory : [];
    let openCycle = null;

    for (const entry of history) {
      // Modern event log format written by membershipService (`action: 'freeze' | 'unfreeze'`)
      if (entry.action === 'freeze') {
        const actor = entry.adminId ? adminMap.get(String(entry.adminId)) : null;
        openCycle = {
          membershipId: rec._id,
          packageName: rec.packageName || 'Membership',
          action: 'frozen',
          frozenAt: entry.timestamp || null,
          frozenBy: entry.adminId || null,
          frozenByName: entry.adminName || actor?.name || actor?.email || 'Admin',
          reason: entry.reason || rec.freezeReason || '',
          unfrozenAt: null,
          unfrozenBy: null,
          unfrozenByName: null,
          preservedDays:
            entry.remainingDaysAtAction ??
            rec.frozenRemainingDays ??
            computeMembershipRemainingDays(rec),
          resumedDays: null,
        };
        events.push(openCycle);
      } else if (entry.action === 'unfreeze') {
        const actor = entry.adminId ? adminMap.get(String(entry.adminId)) : null;
        if (openCycle && !openCycle.unfrozenAt) {
          openCycle.action = 'freeze_cycle';
          openCycle.unfrozenAt = entry.timestamp || null;
          openCycle.unfrozenBy = entry.adminId || null;
          openCycle.unfrozenByName = entry.adminName || actor?.name || actor?.email || 'Admin';
          openCycle.resumedDays = entry.remainingDaysAtAction ?? null;
          if (!openCycle.reason && entry.reason) {
            openCycle.reason = entry.reason;
          }
          openCycle = null;
        } else {
          events.push({
            membershipId: rec._id,
            packageName: rec.packageName || 'Membership',
            action: 'freeze_cycle',
            frozenAt: null,
            frozenBy: null,
            frozenByName: null,
            reason: entry.reason || '',
            unfrozenAt: entry.timestamp || null,
            unfrozenBy: entry.adminId || null,
            unfrozenByName: entry.adminName || actor?.name || actor?.email || 'Admin',
            preservedDays: entry.remainingDaysAtAction ?? 0,
            resumedDays: entry.remainingDaysAtAction ?? null,
          });
        }
      } else {
        // Legacy format fallback (`frozenAt`, `unfrozenAt`)
        const frozenByUser = entry.frozenBy ? adminMap.get(String(entry.frozenBy)) : null;
        const unfrozenByUser = entry.unfrozenBy ? adminMap.get(String(entry.unfrozenBy)) : null;
        events.push({
          membershipId: rec._id,
          packageName: rec.packageName || 'Membership',
          action: entry.unfrozenAt ? 'freeze_cycle' : 'frozen',
          frozenAt: entry.frozenAt || null,
          frozenBy: entry.frozenBy || null,
          frozenByName: entry.frozenByName || frozenByUser?.name || frozenByUser?.email || 'Admin',
          reason: entry.reason || rec.freezeReason || '',
          unfrozenAt: entry.unfrozenAt || null,
          unfrozenBy: entry.unfrozenBy || null,
          unfrozenByName: entry.unfrozenByName || unfrozenByUser?.name || unfrozenByUser?.email || null,
          preservedDays:
            entry.frozenRemainingDays ??
            rec.frozenRemainingDays ??
            computeMembershipRemainingDays(rec),
          resumedDays: entry.resumedRemainingDays ?? null,
        });
      }
    }

    // Backfill active frozen record if freezeHistory array was empty
    if (rec.status === 'frozen' && history.length === 0 && rec.frozenAt) {
      const frozenByUser = rec.frozenBy ? adminMap.get(String(rec.frozenBy)) : null;
      events.push({
        membershipId: rec._id,
        packageName: rec.packageName || 'Membership',
        action: 'frozen',
        frozenAt: rec.frozenAt,
        frozenBy: rec.frozenBy || null,
        frozenByName: rec.frozenByName || frozenByUser?.name || frozenByUser?.email || 'Admin',
        reason: rec.freezeReason || '',
        unfrozenAt: null,
        unfrozenBy: null,
        unfrozenByName: null,
        preservedDays: computeMembershipRemainingDays(rec),
        resumedDays: null,
      });
    }
  }

  events.sort((a, b) => new Date(b.frozenAt || b.unfrozenAt || 0) - new Date(a.frozenAt || a.unfrozenAt || 0));
  return events;
}

/**
 * Build the complete Digital Gym Wallet & Membership Card summary for a member.
 */
async function getMemberWalletData(memberId) {
  await syncExpiredMemberships();

  const member = await getById(COLLECTIONS.MEMBERS, memberId);
  if (!member) {
    throw new AppError('Member record not found', 404);
  }

  const [
    settings,
    currentMembership,
    memberships,
    payments,
    renewalRequests,
    payMap,
  ] = await Promise.all([
    ensureSystemDefaults(),
    member.currentMembership ? getById(COLLECTIONS.MEMBERSHIPS, member.currentMembership) : null,
    listAll(COLLECTIONS.MEMBERSHIPS, [['member', '==', member._id]]),
    listAll(COLLECTIONS.PAYMENTS, [['member', '==', member._id]]),
    listAll(COLLECTIONS.RENEWAL_REQUESTS, [['member', '==', member._id]]),
    getMemberPaymentSummaryMap([member._id]),
  ]);

  memberships.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  payments.sort((a, b) => new Date(b.paymentDate) - new Date(a.paymentDate));
  renewalRequests.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  const membershipById = new Map(memberships.map((m) => [String(m._id), m]));

  // Resolve admin names for freeze history
  const adminIds = [];
  for (const m of memberships) {
    if (m.frozenBy) adminIds.push(m.frozenBy);
    for (const fh of m.freezeHistory || []) {
      if (fh.adminId) adminIds.push(fh.adminId);
      if (fh.frozenBy) adminIds.push(fh.frozenBy);
      if (fh.unfrozenBy) adminIds.push(fh.unfrozenBy);
    }
  }
  const adminMap = adminIds.length > 0 ? await getByIds(COLLECTIONS.USERS, adminIds) : new Map();

  const pendingRenewals = renewalRequests.filter(
    (r) => r.requestType === 'renewal' && r.status === 'pending'
  );
  const pendingPaymentConfirmations = renewalRequests.filter(
    (r) => r.requestType === 'payment_confirmation' && r.status === 'pending'
  );

  const walletStatus = mapWalletStatus(currentMembership, pendingRenewals.length);
  const remainingDays = computeMembershipRemainingDays(currentMembership);
  const paymentSummary = payMap.get(String(member._id)) || {
    totalFee: 0,
    totalPaid: 0,
    remainingBalance: 0,
    paymentStatus: 'paid',
  };

  const formattedPayments = payments.map((p) => {
    const relatedMem = p.membershipRecord ? membershipById.get(String(p.membershipRecord)) : null;
    return {
      _id: p._id,
      amount: Number(p.amount || 0),
      paidAmount: Number(p.paidAmount || 0),
      remainingAmount: Number(p.remainingAmount || 0),
      paymentDate: p.paymentDate,
      paymentMethod: p.paymentMethod || 'cash',
      status: p.status || 'unpaid',
      receiptNumber: p.receiptNumber || '',
      transactionReference: p.transactionReference || p.receiptNumber || '',
      membershipRecord: p.membershipRecord || null,
      membershipPackageName: relatedMem?.packageName || currentMembership?.packageName || 'Membership',
      notes: p.notes || '',
    };
  });

  const freezeHistory = buildFreezeHistory(memberships, adminMap);

  return {
    member: {
      _id: member._id,
      memberCode: member.memberCode,
      fullName: member.fullName,
      profilePicture: member.profilePicture || '',
      status: member.status,
      joinDate: member.registrationDate || member.createdAt,
    },
    card: {
      brandName: settings.gymName || 'Fitness Freak',
      logoUrl: settings.logoUrl || '',
      memberCode: member.memberCode,
      fullName: member.fullName,
      profilePicture: member.profilePicture || '',
      packageName: currentMembership?.packageName || 'No Active Package',
      walletStatus,
      startDate: currentMembership?.startDate || null,
      expiryDate: currentMembership?.expiryDate || null,
      remainingDays,
    },
    membership: currentMembership
      ? {
          _id: currentMembership._id,
          packageId: currentMembership.package || null,
          packageName: currentMembership.packageName,
          price: Number(currentMembership.price || 0),
          durationDays: Number(currentMembership.durationDays || 0),
          startDate: currentMembership.startDate,
          expiryDate: currentMembership.expiryDate,
          remainingDays,
          status: getEffectiveMembershipStatus(currentMembership),
          walletStatus,
          frozenAt: currentMembership.frozenAt || null,
          freezeReason: currentMembership.freezeReason || '',
          frozenRemainingDays: currentMembership.frozenRemainingDays ?? null,
        }
      : null,
    walletStatus,
    hasPendingRenewal: pendingRenewals.length > 0,
    hasPendingPaymentConfirmation: pendingPaymentConfirmations.length > 0,
    paymentSummary: {
      totalFee: Number(paymentSummary.totalFee || 0),
      totalPaid: Number(paymentSummary.totalPaid || 0),
      remainingBalance: Number(paymentSummary.remainingBalance || 0),
      paymentStatus: paymentSummary.paymentStatus || 'paid',
    },
    payments: formattedPayments,
    freezeHistory,
    gym: {
      gymName: settings.gymName || 'Fitness Freak',
      logoUrl: settings.logoUrl || '',
      currencySymbol: settings.currencySymbol || 'Rs.',
      phone: settings.phone || '',
      whatsappNumber: settings.whatsappNumber || '',
    },
  };
}

module.exports = {
  getMemberWalletData,
  mapWalletStatus,
};
