const express = require('express');
const { COLLECTIONS, listAll, getById, getByIds } = require('../db/firestoreRepo');
const { requireAuth, requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const { syncExpiredMemberships, getEffectiveMembershipStatus } = require('../services/membershipService');
const { formatDateKey, addDays } = require('../utils/helpers');

const router = express.Router();
router.use(requireAuth, requireRole('admin'));

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    await syncExpiredMemberships();
    const settings = await getById(COLLECTIONS.SETTINGS, 'primary');
    const warningDays = settings?.expiryWarningDays || 7;

    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const sixMonthCutoff = new Date(now.getFullYear(), now.getMonth() - 5, 1);
    const soonDate = addDays(now, warningDays);
    const todayKey = formatDateKey(now);
    const monthPrefix = todayKey.slice(0, 7);
    const monthStartKey = `${monthPrefix}-01`;

    const [members, memberships, recentPaymentsRaw, pendingPaymentsRaw, monthAttendance, requests] =
      await Promise.all([
        listAll(COLLECTIONS.MEMBERS, [], ['createdAt', 'desc'], 1000),
        listAll(COLLECTIONS.MEMBERSHIPS, [], null, 1000),
        listAll(COLLECTIONS.PAYMENTS, [['paymentDate', '>=', sixMonthCutoff]], ['paymentDate', 'desc'], 1000),
        listAll(COLLECTIONS.PAYMENTS, [['remainingAmount', '>', 0]], null, 500),
        listAll(COLLECTIONS.ATTENDANCE, [['dateKey', '>=', monthStartKey]], null, 2000),
        listAll(COLLECTIONS.RENEWAL_REQUESTS, [['status', '==', 'pending']], null, 200),
      ]);

    const memberMap = new Map(members.map((m) => [m._id, m]));
    const membershipMap = new Map(memberships.map((r) => [r._id, r]));

    const totalMembers = members.length;
    const activeMembers = members.filter((m) => m.status === 'active').length;
    const inactiveMembers = members.filter((m) => m.status === 'inactive').length;
    const newRegistrations = members.filter(
      (m) => m.registrationDate && new Date(m.registrationDate) >= startOfMonth
    ).length;

    const expiredMemberships = memberships.filter(
      (r) => getEffectiveMembershipStatus(r, now) === 'expired'
    ).length;
    const frozenMemberships = memberships.filter(
      (r) => getEffectiveMembershipStatus(r, now) === 'frozen'
    ).length;
    const activeMembershipCount = memberships.filter(
      (r) => getEffectiveMembershipStatus(r, now) === 'active'
    ).length;
    const expiringSoonList = memberships
      .filter((r) => {
        if (getEffectiveMembershipStatus(r, now) !== 'active') return false;
        const exp = new Date(r.expiryDate);
        return exp >= now && exp <= soonDate;
      })
      .sort((a, b) => new Date(a.expiryDate) - new Date(b.expiryDate))
      .slice(0, 10)
      .map((r) => {
        const mem = memberMap.get(String(r.member));
        return {
          ...r,
          member: mem
            ? {
                _id: mem._id,
                fullName: mem.fullName,
                memberCode: mem.memberCode,
                phone: mem.phone,
                whatsappNumber: mem.whatsappNumber,
              }
            : null,
        };
      });

    const todayAttendance = monthAttendance.filter((a) => a.dateKey === todayKey).length;
    const monthlyAttendance = monthAttendance.filter((a) =>
      String(a.dateKey).startsWith(monthPrefix)
    ).length;

    const totalMonthlyRevenue = recentPaymentsRaw
      .filter((p) => (p.paidAmount || 0) > 0 && new Date(p.paymentDate) >= startOfMonth)
      .reduce((sum, p) => sum + Number(p.paidAmount || 0), 0);

    const totalPendingFees = pendingPaymentsRaw.reduce(
      (sum, p) => sum + Number(p.remainingAmount || 0),
      0
    );

    const recentRegistrations = members.slice(0, 5).map((m) => ({
      ...m,
      currentMembership: m.currentMembership ? membershipMap.get(String(m.currentMembership)) || null : null,
    }));

    const recentPayments = recentPaymentsRaw
      .filter((p) => (p.paidAmount || 0) > 0)
      .sort((a, b) => new Date(b.paymentDate) - new Date(a.paymentDate))
      .slice(0, 5)
      .map((p) => {
        const mem = memberMap.get(String(p.member));
        return {
          ...p,
          member: mem ? { _id: mem._id, fullName: mem.fullName, memberCode: mem.memberCode } : null,
        };
      });

    const pendingPaymentAlerts = pendingPaymentsRaw
      .filter((p) => (p.remainingAmount || 0) > 0)
      .sort((a, b) => (b.remainingAmount || 0) - (a.remainingAmount || 0))
      .slice(0, 6)
      .map((p) => {
        const mem = memberMap.get(String(p.member));
        return {
          ...p,
          member: mem
            ? {
                _id: mem._id,
                fullName: mem.fullName,
                memberCode: mem.memberCode,
                phone: mem.phone,
                whatsappNumber: mem.whatsappNumber,
              }
            : null,
        };
      });

    // Build 6-month continuous chart series
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const revBuckets = new Map();
    for (const p of recentPaymentsRaw) {
      if ((p.paidAmount || 0) <= 0) continue;
      const d = new Date(p.paymentDate);
      if (d < sixMonthCutoff) continue;
      const key = `${d.getFullYear()}-${d.getMonth() + 1}`;
      revBuckets.set(key, (revBuckets.get(key) || 0) + Number(p.paidAmount || 0));
    }

    const revenueChart = [];
    for (let i = 5; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${d.getMonth() + 1}`;
      revenueChart.push({
        label: monthNames[d.getMonth()],
        amount: revBuckets.get(key) || 0,
      });
    }

    res.json({
      success: true,
      data: {
        stats: {
          totalMembers,
          activeMembers,
          inactiveMembers,
          expiredMemberships,
          frozenMemberships,
          activeMemberships: activeMembershipCount,
          todayAttendance,
          monthlyAttendance,
          totalMonthlyRevenue,
          totalPendingFees,
          newRegistrations,
          expiringSoonCount: expiringSoonList.length,
          pendingRequestsCount: requests.length,
        },
        revenueChart,
        membershipStats: {
          active: activeMembershipCount,
          frozen: frozenMemberships,
          expired: expiredMemberships,
          expiringSoon: expiringSoonList.length,
          inactiveMembers,
        },
        expiringSoon: expiringSoonList,
        recentRegistrations,
        recentPayments,
        pendingPaymentAlerts,
      },
    });
  })
);

module.exports = router;
