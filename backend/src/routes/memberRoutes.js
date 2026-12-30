const express = require('express');
const { z } = require('zod');
const {
  COLLECTIONS,
  listAll,
  getById,
  getByIds,
  createDoc,
  updateDoc,
} = require('../db/firestoreRepo');
const { requireAuth, requireRole } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const { getMemberPaymentSummaryMap } = require('../services/paymentService');
const {
  syncExpiredMemberships,
  computeMembershipRemainingDays,
  getEffectiveMembershipStatus,
} = require('../services/membershipService');
const { buildClickToChatUrl } = require('../services/whatsappService');
const { uploadImageToStorage, deleteImageFromStorage } = require('../services/storageService');
const { getMemberWalletData } = require('../services/walletService');
const { issueMemberQrCredential } = require('../services/qrService');
const { createDistributedRateLimit } = require('../middleware/rateLimitFirestore');
const { daysRemaining, formatDateKey, recordAudit } = require('../utils/helpers');
const { ensureSystemDefaults } = require('../utils/seedDefaults');

const router = express.Router();
router.use(requireAuth, requireRole('member'));

async function getScopedMember(req) {
  if (!req.user.member) {
    throw new AppError('No member profile linked to this account', 404);
  }
  const member = await getById(COLLECTIONS.MEMBERS, req.user.member);
  if (!member) throw new AppError('Member record not found', 404);
  const currentMembership = member.currentMembership
    ? await getById(COLLECTIONS.MEMBERSHIPS, member.currentMembership)
    : null;
  return { ...member, currentMembership };
}

router.get(
  '/dashboard',
  asyncHandler(async (req, res) => {
    await syncExpiredMemberships();
    const settings = await ensureSystemDefaults();
    const member = await getScopedMember(req);

    const [payMap, allNotifications, attendanceList] = await Promise.all([
      getMemberPaymentSummaryMap([member._id]),
      listAll(COLLECTIONS.NOTIFICATIONS, [['recipientUser', '==', req.user._id]]),
      listAll(COLLECTIONS.ATTENDANCE, [['member', '==', member._id]]),
    ]);

    allNotifications.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const unreadCount = allNotifications.filter((n) => !n.isRead).length;
    const latestNotifications = allNotifications.slice(0, 5);

    const todayKey = formatDateKey(new Date());
    const todayAttendance = attendanceList.find((a) => a.dateKey === todayKey);

    const cm = member.currentMembership;
    const effectiveMemStatus = getEffectiveMembershipStatus(cm);
    const remDays = computeMembershipRemainingDays(cm);
    const paymentSummary = payMap.get(String(member._id)) || {
      totalFee: 0,
      totalPaid: 0,
      remainingBalance: 0,
      paymentStatus: 'paid',
    };

    res.json({
      success: true,
      data: {
        member: {
          _id: member._id,
          memberCode: member.memberCode,
          fullName: member.fullName,
          profilePicture: member.profilePicture,
          status: member.status,
          whatsappConsent: member.whatsappConsent,
        },
        membership: cm
          ? {
              packageName: cm.packageName,
              status: effectiveMemStatus,
              startDate: cm.startDate,
              expiryDate: cm.expiryDate,
              remainingDays: remDays,
              frozenAt: cm.frozenAt || null,
              freezeReason: cm.freezeReason || '',
              price: cm.price,
            }
          : null,
        paymentSummary,
        attendance: {
          presentToday: Boolean(todayAttendance),
          totalAttendance: attendanceList.length,
        },
        unreadNotifications: unreadCount,
        latestNotifications,
        workoutPlansCount: (member.assignedWorkoutPlans || []).length,
        dietPlansCount: (member.assignedDietPlans || []).length,
        gym: {
          gymName: settings.gymName,
          whatsappNumber: settings.whatsappNumber,
          phone: settings.phone,
          timings: settings.timings,
          currencySymbol: settings.currencySymbol,
        },
      },
    });
  })
);

router.get(
  '/profile',
  asyncHandler(async (req, res) => {
    const member = await getScopedMember(req);
    const settings = await ensureSystemDefaults();
    res.json({
      success: true,
      data: {
        member,
        gym: {
          gymName: settings.gymName,
          phone: settings.phone,
          whatsappNumber: settings.whatsappNumber,
          email: settings.email,
          address: settings.address,
          timings: settings.timings,
        },
      },
    });
  })
);

router.put(
  '/profile',
  validateBody(
    z.object({
      fullName: z.string().min(2).max(120).optional(),
      phone: z.string().min(6).max(25).optional(),
      whatsappNumber: z.string().optional(),
      whatsappConsent: z.boolean().optional(),
      profilePicture: z.string().optional(),
      address: z.string().optional(),
      emergencyContact: z
        .object({
          name: z.string().optional().default(''),
          phone: z.string().optional().default(''),
          relation: z.string().optional().default(''),
        })
        .optional(),
      notificationPreferences: z
        .object({
          pushEnabled: z.boolean().optional(),
          expiryAlerts: z.boolean().optional(),
          paymentReminders: z.boolean().optional(),
          announcements: z.boolean().optional(),
        })
        .optional(),
    })
  ),
  asyncHandler(async (req, res) => {
    const member = await getScopedMember(req);
    const updates = req.body;
    const memberUpdates = {};

    // Sensitive fields (status, memberCode, memberships, payments) are explicitly never editable by members
    if (updates.fullName !== undefined) memberUpdates.fullName = updates.fullName;
    if (updates.phone !== undefined) memberUpdates.phone = updates.phone;
    if (updates.whatsappNumber !== undefined) memberUpdates.whatsappNumber = updates.whatsappNumber;
    if (updates.whatsappConsent !== undefined) {
      memberUpdates.whatsappConsent = updates.whatsappConsent;
      memberUpdates.whatsappConsentUpdatedAt = new Date();
    }
    if (updates.profilePicture !== undefined) memberUpdates.profilePicture = updates.profilePicture;
    if (updates.address !== undefined) memberUpdates.address = updates.address;
    if (updates.emergencyContact !== undefined) memberUpdates.emergencyContact = updates.emergencyContact;
    if (updates.notificationPreferences !== undefined) {
      memberUpdates.notificationPreferences = {
        ...(member.notificationPreferences || {}),
        ...updates.notificationPreferences,
      };
    }

    const updatedMember =
      Object.keys(memberUpdates).length > 0
        ? await updateDoc(COLLECTIONS.MEMBERS, member._id, memberUpdates)
        : member;

    if (updates.fullName !== undefined || updates.phone !== undefined || updates.notificationPreferences?.pushEnabled !== undefined) {
      await updateDoc(COLLECTIONS.USERS, req.user._id, {
        ...(updates.fullName !== undefined ? { name: updates.fullName } : {}),
        ...(updates.phone !== undefined ? { phone: updates.phone } : {}),
        ...(updates.notificationPreferences?.pushEnabled !== undefined
          ? { pushEnabled: Boolean(updates.notificationPreferences.pushEnabled) }
          : {}),
      });
    }

    res.json({ success: true, data: updatedMember });
  })
);

router.post(
  '/profile/avatar',
  validateBody(
    z.object({
      base64Data: z.string().min(20),
      mimeType: z.enum(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']),
    })
  ),
  asyncHandler(async (req, res) => {
    const member = await getScopedMember(req);
    const uploaded = await uploadImageToStorage({
      base64Data: req.body.base64Data,
      mimeType: req.body.mimeType,
      folder: 'member-avatars',
      entityId: member._id,
    });

    if (member.profilePicturePath) {
      await deleteImageFromStorage(member.profilePicturePath);
    }

    const updated = await updateDoc(COLLECTIONS.MEMBERS, member._id, {
      profilePicture: uploaded.url,
      profilePicturePath: uploaded.storagePath,
    });

    await recordAudit({
      req,
      action: 'member.avatar_upload',
      entityType: 'Member',
      entityId: member._id,
      summary: `Member ${member.memberCode} updated profile avatar`,
    });

    res.json({ success: true, data: updated });
  })
);

router.delete(
  '/profile/avatar',
  asyncHandler(async (req, res) => {
    const member = await getScopedMember(req);
    if (member.profilePicturePath) {
      await deleteImageFromStorage(member.profilePicturePath);
    }
    const updated = await updateDoc(COLLECTIONS.MEMBERS, member._id, {
      profilePicture: '',
      profilePicturePath: '',
    });
    res.json({ success: true, data: updated });
  })
);

router.get(
  '/membership',
  asyncHandler(async (req, res) => {
    await syncExpiredMemberships();
    const member = await getScopedMember(req);
    const [history, packages, requests, settings] = await Promise.all([
      listAll(COLLECTIONS.MEMBERSHIPS, [['member', '==', member._id]]),
      listAll(COLLECTIONS.PACKAGES, [['isActive', '==', true]]),
      listAll(COLLECTIONS.RENEWAL_REQUESTS, [
        ['member', '==', member._id],
        ['requestType', '==', 'renewal'],
      ]),
      getById(COLLECTIONS.SETTINGS, 'primary'),
    ]);

    history.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    packages.sort((a, b) => Number(a.durationDays || 0) - Number(b.durationDays || 0));
    requests.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    const pkgMap = await getByIds(
      COLLECTIONS.PACKAGES,
      requests.map((r) => r.requestedPackage)
    );
    const populatedRequests = requests.map((r) => {
      const p = r.requestedPackage ? pkgMap.get(String(r.requestedPackage)) : null;
      return {
        ...r,
        requestedPackage: p
          ? { _id: p._id, name: p.name, price: p.price, durationDays: p.durationDays }
          : null,
      };
    });

    const cm = member.currentMembership;
    const enrichedHistory = history.map((h) => ({
      ...h,
      status: getEffectiveMembershipStatus(h),
      remainingDays: computeMembershipRemainingDays(h),
    }));

    res.json({
      success: true,
      data: {
        currentMembership: cm
          ? {
              ...cm,
              status: getEffectiveMembershipStatus(cm),
              remainingDays: computeMembershipRemainingDays(cm),
            }
          : null,
        history: enrichedHistory,
        availablePackages: packages,
        renewalRequests: populatedRequests,
        gymContact: {
          gymName: settings?.gymName,
          phone: settings?.phone,
          whatsappNumber: settings?.whatsappNumber,
        },
      },
    });
  })
);

router.post(
  '/membership/renewal-request',
  validateBody(
    z.object({
      packageId: z.string().min(1),
      paymentMethodNote: z.string().optional().default('cash'),
      referenceNote: z.string().optional().default(''),
    })
  ),
  asyncHandler(async (req, res) => {
    const member = await getScopedMember(req);
    const pkg = await getById(COLLECTIONS.PACKAGES, req.body.packageId);
    if (!pkg || !pkg.isActive) throw new AppError('Membership package not available', 404);

    const reqDoc = await createDoc(COLLECTIONS.RENEWAL_REQUESTS, {
      member: member._id,
      requestType: 'renewal',
      currentMembership: member.currentMembership?._id || null,
      requestedPackage: pkg._id,
      payment: null,
      amountClaimed: pkg.price,
      paymentMethodNote: req.body.paymentMethodNote,
      referenceNote: req.body.referenceNote,
      status: 'pending',
      adminNote: '',
      reviewedBy: null,
      reviewedAt: null,
    });

    await recordAudit({
      req,
      action: 'member.renewal_request',
      entityType: 'RenewalRequest',
      entityId: reqDoc._id,
      summary: `${member.fullName} requested renewal for ${pkg.name}`,
    });

    res.status(201).json({ success: true, data: reqDoc });
  })
);

router.get(
  '/payments',
  asyncHandler(async (req, res) => {
    await syncExpiredMemberships();
    const member = await getScopedMember(req);
    const [rawPayments, payMap, confirmationRequests, settings] = await Promise.all([
      listAll(COLLECTIONS.PAYMENTS, [['member', '==', member._id]]),
      getMemberPaymentSummaryMap([member._id]),
      listAll(COLLECTIONS.RENEWAL_REQUESTS, [
        ['member', '==', member._id],
        ['requestType', '==', 'payment_confirmation'],
      ]),
      getById(COLLECTIONS.SETTINGS, 'primary'),
    ]);

    rawPayments.sort((a, b) => new Date(b.paymentDate) - new Date(a.paymentDate));
    confirmationRequests.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    const mrMap = await getByIds(
      COLLECTIONS.MEMBERSHIPS,
      rawPayments.map((p) => p.membershipRecord)
    );
    const payments = rawPayments.map((p) => {
      const mr = p.membershipRecord ? mrMap.get(String(p.membershipRecord)) : null;
      return {
        ...p,
        membershipRecord: mr
          ? {
              _id: mr._id,
              packageName: mr.packageName,
              startDate: mr.startDate,
              expiryDate: mr.expiryDate,
            }
          : null,
      };
    });

    const summary = payMap.get(String(member._id)) || {
      totalFee: 0,
      totalPaid: 0,
      remainingBalance: 0,
      paymentStatus: 'paid',
    };

    res.json({
      success: true,
      data: {
        summary,
        payments,
        confirmationRequests,
        gym: settings,
      },
    });
  })
);

router.post(
  '/payments/confirmation-request',
  validateBody(
    z.object({
      paymentId: z.string().min(1),
      amountClaimed: z.number().positive(),
      paymentMethodNote: z.string().optional().default('bank_transfer'),
      referenceNote: z.string().min(2),
    })
  ),
  asyncHandler(async (req, res) => {
    const member = await getScopedMember(req);
    const payment = await getById(COLLECTIONS.PAYMENTS, req.body.paymentId);
    if (!payment || String(payment.member) !== String(member._id)) {
      throw new AppError('Payment record not found', 404);
    }

    // Never mark payment as Paid on user submission; create pending Admin verification request
    const requestDoc = await createDoc(COLLECTIONS.RENEWAL_REQUESTS, {
      member: member._id,
      requestType: 'payment_confirmation',
      currentMembership: null,
      requestedPackage: null,
      payment: payment._id,
      amountClaimed: req.body.amountClaimed,
      paymentMethodNote: req.body.paymentMethodNote,
      referenceNote: req.body.referenceNote,
      status: 'pending',
      adminNote: '',
      reviewedBy: null,
      reviewedAt: null,
    });

    res.status(201).json({
      success: true,
      message: 'Payment confirmation request submitted. Admin verification is required before status updates.',
      data: requestDoc,
    });
  })
);

router.get(
  '/attendance',
  asyncHandler(async (req, res) => {
    const member = await getScopedMember(req);
    const { month } = req.query;
    const todayKey = formatDateKey(new Date());
    const activeMonth = month || todayKey.slice(0, 7);

    const allAttendance = await listAll(COLLECTIONS.ATTENDANCE, [['member', '==', member._id]]);
    allAttendance.sort((a, b) => new Date(b.checkInTime) - new Date(a.checkInTime));

    const monthRecords = allAttendance.filter((a) => String(a.dateKey).startsWith(activeMonth));
    const todayRecord = allAttendance.find((a) => a.dateKey === todayKey);

    res.json({
      success: true,
      data: {
        todayKey,
        presentToday: Boolean(todayRecord),
        totalAttendance: allAttendance.length,
        monthlyAttendance: monthRecords.length,
        activeMonth,
        markedDates: monthRecords.map((r) => r.dateKey),
        history: allAttendance.slice(0, 60),
      },
    });
  })
);

router.get(
  '/workouts',
  asyncHandler(async (req, res) => {
    const member = await getScopedMember(req);
    const map = await getByIds(COLLECTIONS.WORKOUT_PLANS, member.assignedWorkoutPlans || []);
    const plans = [...map.values()].filter((p) => p.isActive !== false);
    res.json({ success: true, data: plans });
  })
);

router.get(
  '/diets',
  asyncHandler(async (req, res) => {
    const member = await getScopedMember(req);
    const map = await getByIds(COLLECTIONS.DIET_PLANS, member.assignedDietPlans || []);
    const plans = [...map.values()].filter((p) => p.isActive !== false);
    res.json({ success: true, data: plans });
  })
);

router.get(
  '/notifications',
  asyncHandler(async (req, res) => {
    const notifications = await listAll(COLLECTIONS.NOTIFICATIONS, [
      ['recipientUser', '==', req.user._id],
    ]);
    notifications.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    res.json({ success: true, data: notifications.slice(0, 100) });
  })
);

router.patch(
  '/notifications/:id/read',
  asyncHandler(async (req, res) => {
    const notif = await getById(COLLECTIONS.NOTIFICATIONS, req.params.id);
    if (!notif || String(notif.recipientUser) !== String(req.user._id)) {
      throw new AppError('Notification not found', 404);
    }
    const updated = await updateDoc(COLLECTIONS.NOTIFICATIONS, notif._id, {
      isRead: true,
      readAt: new Date(),
    });
    res.json({ success: true, data: updated });
  })
);

router.post(
  '/notifications/read-all',
  asyncHandler(async (req, res) => {
    const unread = await listAll(COLLECTIONS.NOTIFICATIONS, [
      ['recipientUser', '==', req.user._id],
      ['isRead', '==', false],
    ]);
    const now = new Date();
    for (const n of unread) {
      await updateDoc(COLLECTIONS.NOTIFICATIONS, n._id, { isRead: true, readAt: now });
    }
    res.json({ success: true, message: 'All notifications marked as read' });
  })
);

router.get(
  '/whatsapp',
  asyncHandler(async (req, res) => {
    const member = await getScopedMember(req);
    const settings = await ensureSystemDefaults();
    const gymWa = settings.whatsappNumber || settings.phone;
    const payMap = await getMemberPaymentSummaryMap([member._id]);
    const pay = payMap.get(String(member._id));

    res.json({
      success: true,
      data: {
        gymName: settings.gymName,
        gymWhatsAppNumber: gymWa,
        memberConsent: member.whatsappConsent,
        quickLinks: {
          general: buildClickToChatUrl(
            gymWa,
            `Assalam-o-Alaikum ${settings.gymName}, I am ${member.fullName} (${member.memberCode}). I would like to connect with gym management.`
          ),
          renewal: buildClickToChatUrl(
            gymWa,
            `Assalam-o-Alaikum ${settings.gymName}, I am ${member.fullName} (${member.memberCode}). I would like to renew my gym membership.`
          ),
          pendingFee: buildClickToChatUrl(
            gymWa,
            `Assalam-o-Alaikum ${settings.gymName}, I am ${member.fullName} (${member.memberCode}). Regarding my pending fee of Rs. ${pay?.remainingBalance || 0}, please assist.`
          ),
        },
      },
    });
  })
);

const qrRefreshLimiter = createDistributedRateLimit({
  prefix: 'member_qr_refresh',
  windowMs: 5 * 60 * 1000,
  max: 30,
  message: 'Too many QR refresh attempts. Please wait a moment.',
  keyGenerator: (req) => `member_qr_${req.user?._id || req.ip || 'unknown'}`,
});

router.get(
  '/wallet',
  asyncHandler(async (req, res) => {
    const member = await getScopedMember(req);
    const wallet = await getMemberWalletData(member._id);
    res.json({ success: true, data: wallet });
  })
);

router.get(
  '/qr',
  asyncHandler(async (req, res) => {
    const member = await getScopedMember(req);
    const credential = await issueMemberQrCredential(member._id, { forceRefresh: false });
    res.json({ success: true, data: credential });
  })
);

router.post(
  '/qr/refresh',
  qrRefreshLimiter,
  asyncHandler(async (req, res) => {
    const member = await getScopedMember(req);
    const credential = await issueMemberQrCredential(member._id, { forceRefresh: true });
    res.json({ success: true, data: credential });
  })
);

module.exports = router;
