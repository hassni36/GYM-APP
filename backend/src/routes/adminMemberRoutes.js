const express = require('express');
const { z } = require('zod');
const {
  COLLECTIONS,
  listAll,
  getById,
  getByIds,
  findOneBy,
  createDoc,
  updateDoc,
  deleteDoc,
  batchDeleteByQuery,
} = require('../db/firestoreRepo');
const { requireAuth, requireRole } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const { hashPassword, generateUniqueMemberCode, recordAudit } = require('../utils/helpers');
const { getMemberPaymentSummaryMap } = require('../services/paymentService');
const {
  syncExpiredMemberships,
  assignOrRenewMembership,
  getEffectiveMembershipStatus,
  computeMembershipRemainingDays,
} = require('../services/membershipService');
const { uploadImageToStorage, deleteImageFromStorage } = require('../services/storageService');
const { getMemberWalletData } = require('../services/walletService');

const router = express.Router();
router.use(requireAuth, requireRole('admin'));

const createMemberSchema = z.object({
  fullName: z.string().min(2).max(120),
  email: z.string().email(),
  phone: z.string().min(6).max(25),
  whatsappNumber: z.string().optional().default(''),
  whatsappConsent: z.boolean().optional().default(true),
  password: z.string().min(6).optional().default('Member@123'),
  profilePicture: z.string().optional().default(''),
  dateOfBirth: z.string().optional().nullable(),
  age: z.number().min(10).max(110).optional().nullable(),
  gender: z.enum(['male', 'female', 'other', 'prefer_not_to_say']).optional().default('male'),
  address: z.string().optional().default(''),
  emergencyContact: z
    .object({
      name: z.string().optional().default(''),
      phone: z.string().optional().default(''),
      relation: z.string().optional().default(''),
    })
    .optional(),
  status: z.enum(['active', 'inactive']).optional().default('active'),
  notes: z.string().optional().default(''),
  packageId: z.string().optional().nullable(),
  paidAmount: z.number().min(0).optional().default(0),
  paymentMethod: z.enum(['cash', 'bank_transfer', 'other']).optional().default('cash'),
});

const updateMemberSchema = createMemberSchema.partial().omit({ password: true });

router.get(
  '/',
  asyncHandler(async (req, res) => {
    await syncExpiredMemberships();
    const { search = '', filter = 'all', page = 1, limit = 50 } = req.query;

    let members = await listAll(COLLECTIONS.MEMBERS, [], ['createdAt', 'desc']);

    if (filter === 'active') members = members.filter((m) => m.status === 'active');
    if (filter === 'inactive') members = members.filter((m) => m.status === 'inactive');

    if (search.trim()) {
      const q = search.trim().toLowerCase();
      members = members.filter(
        (m) =>
          (m.fullName || '').toLowerCase().includes(q) ||
          (m.memberCode || '').toLowerCase().includes(q) ||
          (m.phone || '').toLowerCase().includes(q) ||
          (m.email || '').toLowerCase().includes(q)
      );
    }

    const [membershipMap, payMap] = await Promise.all([
      getByIds(
        COLLECTIONS.MEMBERSHIPS,
        members.map((m) => m.currentMembership)
      ),
      getMemberPaymentSummaryMap(members.map((m) => m._id)),
    ]);

    const now = new Date();
    const soonCutoff = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

    let enriched = members.map((m) => {
      const cm = m.currentMembership ? membershipMap.get(String(m.currentMembership)) || null : null;
      const pay = payMap.get(String(m._id)) || {
        totalFee: 0,
        totalPaid: 0,
        remainingBalance: 0,
        paymentStatus: 'paid',
      };
      const membershipStatus = getEffectiveMembershipStatus(cm, now);
      const isExpiringSoon =
        cm && membershipStatus === 'active' && new Date(cm.expiryDate) <= soonCutoff;

      return {
        ...m,
        currentMembership: cm
          ? { ...cm, status: membershipStatus, remainingDays: computeMembershipRemainingDays(cm, now) }
          : null,
        membershipStatus,
        isExpiringSoon: Boolean(isExpiringSoon),
        paymentSummary: pay,
      };
    });

    if (filter === 'expired') {
      enriched = enriched.filter((m) => m.membershipStatus === 'expired');
    } else if (filter === 'frozen') {
      enriched = enriched.filter((m) => m.membershipStatus === 'frozen');
    } else if (filter === 'unpaid') {
      enriched = enriched.filter((m) => m.paymentSummary.remainingBalance > 0);
    } else if (filter === 'partially_paid') {
      enriched = enriched.filter((m) => m.paymentSummary.paymentStatus === 'partially_paid');
    } else if (filter === 'expiring_soon') {
      enriched = enriched.filter((m) => m.isExpiringSoon);
    }

    const total = enriched.length;
    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(200, Math.max(1, Number(limit) || 50));
    const paged = enriched.slice((pageNum - 1) * limitNum, pageNum * limitNum);

    res.json({
      success: true,
      data: {
        members: paged,
        pagination: {
          total,
          page: pageNum,
          limit: limitNum,
          totalPages: Math.ceil(total / limitNum),
        },
      },
    });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    await syncExpiredMemberships();
    const member = await getById(COLLECTIONS.MEMBERS, req.params.id);
    if (!member) throw new AppError('Member not found', 404);

    const [cm, workoutMap, dietMap, memberships, payments, attendanceList, payMap] = await Promise.all([
      member.currentMembership ? getById(COLLECTIONS.MEMBERSHIPS, member.currentMembership) : null,
      getByIds(COLLECTIONS.WORKOUT_PLANS, member.assignedWorkoutPlans || []),
      getByIds(COLLECTIONS.DIET_PLANS, member.assignedDietPlans || []),
      listAll(COLLECTIONS.MEMBERSHIPS, [['member', '==', member._id]]),
      listAll(COLLECTIONS.PAYMENTS, [['member', '==', member._id]]),
      listAll(COLLECTIONS.ATTENDANCE, [['member', '==', member._id]]),
      getMemberPaymentSummaryMap([member._id]),
    ]);

    memberships.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    payments.sort((a, b) => new Date(b.paymentDate) - new Date(a.paymentDate));
    attendanceList.sort((a, b) => new Date(b.checkInTime) - new Date(a.checkInTime));

    const enrichedMemberships = memberships.map((rec) => ({
      ...rec,
      status: getEffectiveMembershipStatus(rec),
      remainingDays: computeMembershipRemainingDays(rec),
    }));

    member.currentMembership = cm
      ? {
          ...cm,
          status: getEffectiveMembershipStatus(cm),
          remainingDays: computeMembershipRemainingDays(cm),
        }
      : null;
    member.assignedWorkoutPlans = (member.assignedWorkoutPlans || [])
      .map((id) => workoutMap.get(String(id)))
      .filter(Boolean);
    member.assignedDietPlans = (member.assignedDietPlans || [])
      .map((id) => dietMap.get(String(id)))
      .filter(Boolean);

    const paymentSummary = payMap.get(String(member._id)) || {
      totalFee: 0,
      totalPaid: 0,
      remainingBalance: 0,
      paymentStatus: 'paid',
    };

    res.json({
      success: true,
      data: {
        member,
        paymentSummary,
        memberships: enrichedMemberships,
        payments,
        attendanceSummary: {
          totalAttendance: attendanceList.length,
          recentAttendance: attendanceList.slice(0, 15),
        },
      },
    });
  })
);

router.get(
  '/:id/wallet',
  asyncHandler(async (req, res) => {
    const wallet = await getMemberWalletData(req.params.id);
    res.json({ success: true, data: wallet });
  })
);

router.post(
  '/',
  validateBody(createMemberSchema),
  asyncHandler(async (req, res) => {
    const data = req.body;
    const normalizedEmail = data.email.toLowerCase();
    const existingUser = await findOneBy(COLLECTIONS.USERS, 'email', normalizedEmail);
    if (existingUser) {
      throw new AppError('A user account with this email already exists', 409);
    }

    const memberCode = await generateUniqueMemberCode();
    const passwordHash = await hashPassword(data.password);
    const now = new Date();

    const member = await createDoc(COLLECTIONS.MEMBERS, {
      memberCode,
      user: null,
      fullName: data.fullName,
      email: normalizedEmail,
      phone: data.phone,
      whatsappNumber: data.whatsappNumber || data.phone,
      whatsappConsent: data.whatsappConsent,
      whatsappConsentUpdatedAt: now,
      profilePicture: data.profilePicture,
      dateOfBirth: data.dateOfBirth ? new Date(data.dateOfBirth) : null,
      age: data.age ?? null,
      gender: data.gender,
      address: data.address,
      registrationDate: now,
      emergencyContact: data.emergencyContact || { name: '', phone: '', relation: '' },
      status: data.status,
      currentMembership: null,
      assignedWorkoutPlans: [],
      assignedDietPlans: [],
      notificationPreferences: {
        pushEnabled: true,
        expiryAlerts: true,
        paymentReminders: true,
        announcements: true,
      },
      notes: data.notes,
    });

    const user = await createDoc(COLLECTIONS.USERS, {
      name: data.fullName,
      email: normalizedEmail,
      phone: data.phone,
      passwordHash,
      role: 'member',
      member: member._id,
      adminProfile: null,
      isActive: data.status === 'active',
      pushTokens: [],
      passwordResetCode: null,
      passwordResetExpiresAt: null,
    });

    await updateDoc(COLLECTIONS.MEMBERS, member._id, { user: user._id });

    if (data.packageId) {
      await assignOrRenewMembership({
        memberId: member._id,
        packageId: data.packageId,
        paidAmount: data.paidAmount || 0,
        paymentMethod: data.paymentMethod || 'cash',
        adminUserId: req.user._id,
      });
    }

    const refreshed = await getById(COLLECTIONS.MEMBERS, member._id);
    if (refreshed?.currentMembership) {
      refreshed.currentMembership = await getById(
        COLLECTIONS.MEMBERSHIPS,
        refreshed.currentMembership
      );
    }

    await recordAudit({
      req,
      action: 'member.create',
      entityType: 'Member',
      entityId: member._id,
      summary: `Created member ${member.fullName} (${member.memberCode})`,
    });

    res.status(201).json({ success: true, data: refreshed });
  })
);

router.put(
  '/:id',
  validateBody(updateMemberSchema),
  asyncHandler(async (req, res) => {
    const member = await getById(COLLECTIONS.MEMBERS, req.params.id);
    if (!member) throw new AppError('Member not found', 404);

    const updates = req.body;
    const memberUpdates = {
      ...(updates.fullName !== undefined ? { fullName: updates.fullName } : {}),
      ...(updates.phone !== undefined ? { phone: updates.phone } : {}),
      ...(updates.whatsappNumber !== undefined ? { whatsappNumber: updates.whatsappNumber } : {}),
      ...(updates.whatsappConsent !== undefined
        ? { whatsappConsent: updates.whatsappConsent, whatsappConsentUpdatedAt: new Date() }
        : {}),
      ...(updates.email !== undefined ? { email: updates.email.toLowerCase() } : {}),
      ...(updates.profilePicture !== undefined ? { profilePicture: updates.profilePicture } : {}),
      ...(updates.dateOfBirth !== undefined
        ? { dateOfBirth: updates.dateOfBirth ? new Date(updates.dateOfBirth) : null }
        : {}),
      ...(updates.age !== undefined ? { age: updates.age } : {}),
      ...(updates.gender !== undefined ? { gender: updates.gender } : {}),
      ...(updates.address !== undefined ? { address: updates.address } : {}),
      ...(updates.emergencyContact !== undefined ? { emergencyContact: updates.emergencyContact } : {}),
      ...(updates.status !== undefined ? { status: updates.status } : {}),
      ...(updates.notes !== undefined ? { notes: updates.notes } : {}),
    };

    const updatedMember = await updateDoc(COLLECTIONS.MEMBERS, member._id, memberUpdates);

    if (member.user) {
      const userUpdates = {};
      if (updates.fullName !== undefined) userUpdates.name = updates.fullName;
      if (updates.phone !== undefined) userUpdates.phone = updates.phone;
      if (updates.email !== undefined) userUpdates.email = updates.email.toLowerCase();
      if (updates.status !== undefined) userUpdates.isActive = updates.status === 'active';
      if (Object.keys(userUpdates).length > 0) {
        await updateDoc(COLLECTIONS.USERS, member.user, userUpdates);
      }
    }

    await recordAudit({
      req,
      action: 'member.update',
      entityType: 'Member',
      entityId: member._id,
      summary: `Updated member ${updatedMember.fullName} (${updatedMember.memberCode})`,
    });

    res.json({ success: true, data: updatedMember });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const { hard = 'false' } = req.query;
    const member = await getById(COLLECTIONS.MEMBERS, req.params.id);
    if (!member) throw new AppError('Member not found', 404);

    if (hard === 'true') {
      if (member.profilePicturePath) {
        await deleteImageFromStorage(member.profilePicturePath);
      }
      if (member.user) await deleteDoc(COLLECTIONS.USERS, member.user);
      await Promise.all([
        batchDeleteByQuery(COLLECTIONS.MEMBERSHIPS, 'member', member._id),
        batchDeleteByQuery(COLLECTIONS.PAYMENTS, 'member', member._id),
        batchDeleteByQuery(COLLECTIONS.ATTENDANCE, 'member', member._id),
        batchDeleteByQuery(COLLECTIONS.NOTIFICATIONS, 'recipientMember', member._id),
        batchDeleteByQuery(COLLECTIONS.RENEWAL_REQUESTS, 'member', member._id),
        deleteDoc(COLLECTIONS.MEMBERS, member._id),
      ]);

      await recordAudit({
        req,
        action: 'member.delete_permanent',
        entityType: 'Member',
        entityId: member._id,
        summary: `Permanently deleted member ${member.fullName} (${member.memberCode})`,
      });
      return res.json({ success: true, message: 'Member permanently deleted' });
    }

    const updated = await updateDoc(COLLECTIONS.MEMBERS, member._id, { status: 'inactive' });
    if (member.user) {
      await updateDoc(COLLECTIONS.USERS, member.user, { isActive: false });
    }

    await recordAudit({
      req,
      action: 'member.deactivate',
      entityType: 'Member',
      entityId: member._id,
      summary: `Deactivated member ${member.fullName} (${member.memberCode})`,
    });

    res.json({ success: true, message: 'Member deactivated', data: updated });
  })
);

router.post(
  '/:id/avatar',
  validateBody(
    z.object({
      base64Data: z.string().min(20),
      mimeType: z.enum(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']),
    })
  ),
  asyncHandler(async (req, res) => {
    const member = await getById(COLLECTIONS.MEMBERS, req.params.id);
    if (!member) throw new AppError('Member not found', 404);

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
      summary: `Updated avatar for ${member.fullName} (${member.memberCode})`,
    });

    res.json({ success: true, data: updated });
  })
);

router.delete(
  '/:id/avatar',
  asyncHandler(async (req, res) => {
    const member = await getById(COLLECTIONS.MEMBERS, req.params.id);
    if (!member) throw new AppError('Member not found', 404);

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

module.exports = router;
