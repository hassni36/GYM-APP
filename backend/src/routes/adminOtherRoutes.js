const express = require('express');
const { z } = require('zod');
const {
  COLLECTIONS,
  listAll,
  getByIds,
  findOneBy,
  updateDoc,
  upsertDoc,
} = require('../db/firestoreRepo');
const { isWhatsAppConfigured, isEmailConfigured, isStorageConfigured } = require('../config/env');
const { requireAuth, requireRole } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const { createAndDispatchNotifications } = require('../services/pushNotificationService');
const { generateReportData, reportToCsv, reportToPdfBuffer } = require('../services/reportService');
const { uploadImageToStorage, deleteImageFromStorage } = require('../services/storageService');
const { ensureSystemDefaults } = require('../utils/seedDefaults');
const { recordAudit } = require('../utils/helpers');

const router = express.Router();
router.use(requireAuth, requireRole('admin'));

const imageUploadSchema = z.object({
  base64Data: z.string().min(20),
  mimeType: z.enum(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']),
});

// NOTIFICATIONS
router.get(
  '/notifications',
  asyncHandler(async (_req, res) => {
    const slice = await listAll(COLLECTIONS.NOTIFICATIONS, [], ['createdAt', 'desc'], 100);
    const memberMap = await getByIds(
      COLLECTIONS.MEMBERS,
      slice.map((n) => n.recipientMember)
    );
    const populated = slice.map((n) => {
      const m = n.recipientMember ? memberMap.get(String(n.recipientMember)) : null;
      return {
        ...n,
        recipientMember: m ? { _id: m._id, memberCode: m.memberCode, fullName: m.fullName } : null,
      };
    });
    res.json({ success: true, data: populated });
  })
);

router.post(
  '/notifications/send',
  validateBody(
    z.object({
      target: z.enum(['all', 'selected']),
      memberIds: z.array(z.string()).optional().default([]),
      title: z.string().min(2).max(120),
      body: z.string().min(2).max(1000),
      category: z
        .enum(['expiry', 'payment', 'workout', 'diet', 'announcement', 'renewal', 'system'])
        .optional()
        .default('announcement'),
    })
  ),
  asyncHandler(async (req, res) => {
    const { target, memberIds, title, body, category } = req.body;
    const allUsers = await listAll(COLLECTIONS.USERS, [
      ['role', '==', 'member'],
      ['isActive', '==', true],
    ]);
    const targetSet = new Set(memberIds.map(String));
    const users =
      target === 'selected'
        ? allUsers.filter((u) => targetSet.has(String(u.member)))
        : allUsers;

    const created = await createAndDispatchNotifications({
      recipientUsers: users,
      title,
      body,
      category,
      createdBy: req.user._id,
      sendPush: true,
    });

    await recordAudit({
      req,
      action: 'notifications.send',
      entityType: 'Notification',
      summary: `Sent ${category} notification "${title}" to ${created.length} members`,
    });

    res.status(201).json({
      success: true,
      data: { count: created.length, notifications: created },
    });
  })
);

// REPORTS
router.get(
  '/reports',
  asyncHandler(async (req, res) => {
    const {
      type = 'monthly_revenue',
      startDate,
      endDate,
      format = 'json',
    } = req.query;

    const report = await generateReportData({ type, startDate, endDate });

    if (format === 'csv') {
      const csv = reportToCsv(report);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${type}.csv"`);
      return res.send(csv);
    }

    if (format === 'pdf') {
      const buffer = await reportToPdfBuffer(report);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${type}.pdf"`);
      return res.send(buffer);
    }

    res.json({ success: true, data: report });
  })
);

// SETTINGS & ADMIN PROFILE
router.get(
  '/settings',
  asyncHandler(async (req, res) => {
    const settings = await ensureSystemDefaults();
    const adminProfile = await findOneBy(COLLECTIONS.ADMINS, 'user', req.user._id);
    res.json({
      success: true,
      data: {
        settings,
        adminProfile,
        whatsappStatus: {
          configured: isWhatsAppConfigured(),
          apiVersion: process.env.WHATSAPP_API_VERSION || 'v21.0',
          phoneNumberIdMasked: process.env.WHATSAPP_PHONE_NUMBER_ID
            ? `***${process.env.WHATSAPP_PHONE_NUMBER_ID.slice(-4)}`
            : 'Not Set',
        },
        integrations: {
          emailOtpConfigured: isEmailConfigured(),
          storageConfigured: isStorageConfigured(),
        },
      },
    });
  })
);

router.put(
  '/settings',
  asyncHandler(async (req, res) => {
    await ensureSystemDefaults();
    const allowed = [
      'gymName',
      'logoUrl',
      'address',
      'phone',
      'whatsappNumber',
      'email',
      'timings',
      'currencySymbol',
      'registrationEnabled',
      'expiryWarningDays',
      'autoMarkOverdueDays',
      'notificationSettings',
      'whatsappSettings',
    ];
    const updates = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    }

    const updated = await updateDoc(COLLECTIONS.SETTINGS, 'primary', updates);

    await recordAudit({
      req,
      action: 'settings.update',
      entityType: 'GymSettings',
      entityId: updated._id,
      summary: 'Updated gym settings',
    });

    res.json({ success: true, data: updated });
  })
);

router.put(
  '/profile',
  validateBody(
    z.object({
      fullName: z.string().min(2).optional(),
      title: z.string().optional(),
      phone: z.string().optional(),
      avatarUrl: z.string().optional(),
    })
  ),
  asyncHandler(async (req, res) => {
    const adminProfile = await upsertDoc(COLLECTIONS.ADMINS, req.user._id, {
      user: req.user._id,
      email: req.user.email,
      ...req.body,
    });
    if (req.body.fullName || req.body.phone) {
      await updateDoc(COLLECTIONS.USERS, req.user._id, {
        ...(req.body.fullName ? { name: req.body.fullName } : {}),
        ...(req.body.phone ? { phone: req.body.phone } : {}),
      });
    }
    res.json({ success: true, data: adminProfile });
  })
);

router.post(
  '/settings/logo',
  validateBody(imageUploadSchema),
  asyncHandler(async (req, res) => {
    const settings = await ensureSystemDefaults();
    const uploaded = await uploadImageToStorage({
      base64Data: req.body.base64Data,
      mimeType: req.body.mimeType,
      folder: 'gym-logos',
      entityId: 'primary',
    });

    if (settings.logoPath) {
      await deleteImageFromStorage(settings.logoPath);
    }

    const updated = await updateDoc(COLLECTIONS.SETTINGS, 'primary', {
      logoUrl: uploaded.url,
      logoPath: uploaded.storagePath,
    });

    await recordAudit({
      req,
      action: 'settings.logo_upload',
      entityType: 'GymSettings',
      entityId: updated._id,
      summary: 'Updated gym logo image',
    });

    res.json({ success: true, data: updated });
  })
);

router.delete(
  '/settings/logo',
  asyncHandler(async (req, res) => {
    const settings = await ensureSystemDefaults();
    if (settings.logoPath) {
      await deleteImageFromStorage(settings.logoPath);
    }
    const updated = await updateDoc(COLLECTIONS.SETTINGS, 'primary', {
      logoUrl: '',
      logoPath: '',
    });
    await recordAudit({
      req,
      action: 'settings.logo_remove',
      entityType: 'GymSettings',
      entityId: updated._id,
      summary: 'Removed gym logo image',
    });
    res.json({ success: true, data: updated });
  })
);

router.post(
  '/profile/avatar',
  validateBody(imageUploadSchema),
  asyncHandler(async (req, res) => {
    const existing = await findOneBy(COLLECTIONS.ADMINS, 'user', req.user._id);
    const uploaded = await uploadImageToStorage({
      base64Data: req.body.base64Data,
      mimeType: req.body.mimeType,
      folder: 'admin-avatars',
      entityId: req.user._id,
    });

    if (existing?.avatarPath) {
      await deleteImageFromStorage(existing.avatarPath);
    }

    const adminProfile = await upsertDoc(COLLECTIONS.ADMINS, req.user._id, {
      user: req.user._id,
      email: req.user.email,
      avatarUrl: uploaded.url,
      avatarPath: uploaded.storagePath,
    });

    await recordAudit({
      req,
      action: 'admin.avatar_upload',
      entityType: 'Admin',
      entityId: adminProfile._id,
      summary: 'Updated admin profile picture',
    });

    res.json({ success: true, data: adminProfile });
  })
);

router.delete(
  '/profile/avatar',
  asyncHandler(async (req, res) => {
    const existing = await findOneBy(COLLECTIONS.ADMINS, 'user', req.user._id);
    if (existing?.avatarPath) {
      await deleteImageFromStorage(existing.avatarPath);
    }
    const adminProfile = await upsertDoc(COLLECTIONS.ADMINS, req.user._id, {
      user: req.user._id,
      email: req.user.email,
      avatarUrl: '',
      avatarPath: '',
    });
    res.json({ success: true, data: adminProfile });
  })
);

router.get(
  '/audit-logs',
  asyncHandler(async (req, res) => {
    const {
      search = '',
      action = 'all',
      startDate = '',
      endDate = '',
      page = 1,
      limit = 50,
    } = req.query;

    const filters = [];
    if (startDate) {
      const start = new Date(startDate);
      if (!Number.isNaN(start.getTime())) filters.push(['createdAt', '>=', start]);
    }
    if (endDate) {
      const end = new Date(endDate);
      if (!Number.isNaN(end.getTime())) {
        end.setHours(23, 59, 59, 999);
        filters.push(['createdAt', '<=', end]);
      }
    }

    const rawLogs = await listAll(COLLECTIONS.AUDIT_LOGS, filters, ['createdAt', 'desc'], 500);
    const actorMap = await getByIds(
      COLLECTIONS.USERS,
      rawLogs.map((l) => l.actorUser)
    );

    const actionFilter = String(action || 'all').trim().toLowerCase();
    const searchQ = String(search || '').trim().toLowerCase();

    const populated = rawLogs
      .map((l) => {
        const u = l.actorUser ? actorMap.get(String(l.actorUser)) : null;
        return {
          _id: l._id,
          id: l.id,
          action: l.action,
          entityType: l.entityType,
          entityId: l.entityId,
          summary: l.summary,
          actorRole: l.actorRole,
          ipAddress: l.ipAddress || '',
          createdAt: l.createdAt,
          actorUser: u ? { _id: u._id, name: u.name, email: u.email, role: u.role } : null,
        };
      })
      .filter((l) => {
        if (actionFilter !== 'all') {
          const act = String(l.action || '').toLowerCase();
          if (!act.startsWith(actionFilter)) return false;
        }
        if (searchQ) {
          const hay = [
            l.action,
            l.entityType,
            l.entityId,
            l.summary,
            l.actorUser?.name,
            l.actorUser?.email,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (!hay.includes(searchQ)) return false;
        }
        return true;
      });

    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(100, Math.max(1, Number(limit) || 50));
    const total = populated.length;
    const logs = populated.slice((pageNum - 1) * limitNum, pageNum * limitNum);

    // Preserve `data` array compatibility when no pagination metadata requested? Or return logs cleanly:
    // Wait: return `{ logs, pagination }` or array? Existing clients may expect array if `limit` not passed.
    // Let's check: Audit Log screen expects `{ logs, pagination }`; keep response `{ success: true, data: logs, pagination: { total, page, limit, totalPages } }`!
    // Wait - existing `test` checks `auditJson.data?.length` when `data` is an array! Keeping `data: logs` + top-level `pagination` preserves 100% backwards compatibility!
    res.json({
      success: true,
      data: logs,
      pagination: {
        total,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.max(1, Math.ceil(total / limitNum)),
      },
    });
  })
);

module.exports = router;
