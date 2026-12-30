const express = require('express');
const { z } = require('zod');
const {
  COLLECTIONS,
  listAll,
  getById,
  getByIds,
  upsertDoc,
  deleteDoc,
} = require('../db/firestoreRepo');
const { isWhatsAppConfigured } = require('../config/env');
const { requireAuth, requireRole } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const { getMemberPaymentSummaryMap } = require('../services/paymentService');
const {
  syncExpiredMemberships,
  getEffectiveMembershipStatus,
} = require('../services/membershipService');
const { dispatchBulkWhatsApp } = require('../services/whatsappService');
const { ensureSystemDefaults } = require('../utils/seedDefaults');
const { recordAudit } = require('../utils/helpers');

const router = express.Router();
router.use(requireAuth, requireRole('admin'));

router.get(
  '/overview',
  asyncHandler(async (req, res) => {
    await ensureSystemDefaults();
    await syncExpiredMemberships();

    const { filter = 'all', search = '' } = req.query;
    const settings = await getById(COLLECTIONS.SETTINGS, 'primary');
    const warningDays = settings?.expiryWarningDays || 7;
    const now = new Date();
    const soonDate = new Date(now.getTime() + warningDays * 24 * 60 * 60 * 1000);

    const members = await listAll(COLLECTIONS.MEMBERS, [], ['createdAt', 'desc']);
    const [membershipMap, payMap, templates, allLogs] = await Promise.all([
      getByIds(
        COLLECTIONS.MEMBERSHIPS,
        members.map((m) => m.currentMembership)
      ),
      getMemberPaymentSummaryMap(members.map((m) => m._id)),
      listAll(COLLECTIONS.WA_TEMPLATES),
      listAll(COLLECTIONS.WA_LOGS),
    ]);

    const enriched = members.map((m) => {
      const pay = payMap.get(String(m._id)) || {
        totalFee: 0,
        totalPaid: 0,
        remainingBalance: 0,
        paymentStatus: 'paid',
      };
      const cm = m.currentMembership ? membershipMap.get(String(m.currentMembership)) : null;
      const membershipStatus = getEffectiveMembershipStatus(cm, now);
      const isExpiringSoon =
        cm && membershipStatus === 'active' && new Date(cm.expiryDate) <= soonDate;

      return {
        _id: m._id,
        memberCode: m.memberCode,
        fullName: m.fullName,
        phone: m.phone,
        whatsappNumber: m.whatsappNumber || m.phone,
        whatsappConsent: m.whatsappConsent,
        status: m.status,
        membershipStatus,
        expiryDate: cm?.expiryDate || null,
        packageName: cm?.packageName || 'None',
        isExpiringSoon: Boolean(isExpiringSoon),
        paymentStatus: pay.paymentStatus,
        totalFee: pay.totalFee,
        remainingFee: pay.remainingBalance,
      };
    });

    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const recentSentCount = allLogs.filter((l) => new Date(l.createdAt) >= thirtyDaysAgo).length;

    const stats = {
      totalMembers: enriched.length,
      membersWithWhatsApp: enriched.filter((m) => Boolean(m.whatsappNumber)).length,
      unpaidMembers: enriched.filter((m) => m.remainingFee > 0).length,
      expiredMembers: enriched.filter((m) => m.membershipStatus === 'expired').length,
      expiringSoonMembers: enriched.filter((m) => m.isExpiringSoon).length,
      recentSentCount,
      cloudApiConfigured: isWhatsAppConfigured(),
    };

    let filtered = enriched;
    if (filter === 'unpaid') {
      filtered = filtered.filter((m) => m.remainingFee > 0);
    } else if (filter === 'partially_paid') {
      filtered = filtered.filter((m) => m.paymentStatus === 'partially_paid');
    } else if (filter === 'expired') {
      filtered = filtered.filter((m) => m.membershipStatus === 'expired');
    } else if (filter === 'expiring_soon') {
      filtered = filtered.filter((m) => m.isExpiringSoon);
    }

    if (search.trim()) {
      const q = search.trim().toLowerCase();
      filtered = filtered.filter(
        (m) =>
          m.fullName.toLowerCase().includes(q) ||
          m.memberCode.toLowerCase().includes(q) ||
          m.whatsappNumber.toLowerCase().includes(q)
      );
    }

    templates.sort((a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)));
    allLogs.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    res.json({
      success: true,
      data: {
        stats,
        members: filtered,
        templates,
        recentLogs: allLogs.slice(0, 30),
        gymName: settings?.gymName || 'Fitness Freak',
      },
    });
  })
);

router.post(
  '/send',
  validateBody(
    z.object({
      memberIds: z.array(z.string()).min(1, 'Select at least one member'),
      templateKey: z.string().default('custom'),
      customMessage: z.string().optional().default(''),
      forceFallback: z.boolean().optional().default(false),
    })
  ),
  asyncHandler(async (req, res) => {
    const result = await dispatchBulkWhatsApp({
      memberIds: req.body.memberIds,
      templateKey: req.body.templateKey,
      customMessage: req.body.customMessage,
      adminUserId: req.user._id,
      forceFallback: req.body.forceFallback,
    });

    await recordAudit({
      req,
      action: 'whatsapp.bulk_send',
      entityType: 'WhatsAppLog',
      entityId: result.batchId,
      summary: `WhatsApp batch ${result.batchId}: ${result.totalRequested} recipients (${result.mode})`,
    });

    res.json({ success: true, data: result });
  })
);

router.get(
  '/logs',
  asyncHandler(async (req, res) => {
    const { status = 'all', limit = 100 } = req.query;
    const filters = status === 'all' ? [] : [['status', '==', status]];
    const logs = await listAll(COLLECTIONS.WA_LOGS, filters);
    logs.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    res.json({ success: true, data: logs.slice(0, Math.min(250, Number(limit) || 100)) });
  })
);

router.get(
  '/templates',
  asyncHandler(async (_req, res) => {
    await ensureSystemDefaults();
    const templates = await listAll(COLLECTIONS.WA_TEMPLATES);
    templates.sort((a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)));
    res.json({ success: true, data: templates });
  })
);

const templateSchema = z.object({
  key: z.string().min(2).max(60).regex(/^[a-z0-9_]+$/i, 'Key must use letters, numbers, or underscores'),
  name: z.string().min(2).max(100),
  metaTemplateName: z.string().optional().default(''),
  category: z
    .enum([
      'fee_reminder',
      'expiry_reminder',
      'payment_confirmation',
      'general_announcement',
      'custom',
    ])
    .optional()
    .default('custom'),
  bodyText: z.string().min(5).max(1500),
  variables: z.array(z.string()).optional().default(['name', 'gym_name']),
  isApprovedMetaTemplate: z.boolean().optional().default(false),
});

router.post(
  '/templates',
  validateBody(templateSchema),
  asyncHandler(async (req, res) => {
    const cleanKey = req.body.key.toLowerCase();
    const existing = await getById(COLLECTIONS.WA_TEMPLATES, cleanKey);
    if (existing) throw new AppError('Template key already exists', 409);
    const tpl = await upsertDoc(COLLECTIONS.WA_TEMPLATES, cleanKey, {
      ...req.body,
      key: cleanKey,
      languageCode: 'en_US',
      isDefault: false,
    });
    await recordAudit({
      req,
      action: 'whatsapp.template_create',
      entityType: 'WhatsAppTemplate',
      entityId: tpl._id,
      summary: `Created WhatsApp template "${tpl.name}" (${cleanKey})`,
    });
    res.status(201).json({ success: true, data: tpl });
  })
);

router.put(
  '/templates/:key',
  validateBody(templateSchema.omit({ key: true }).partial()),
  asyncHandler(async (req, res) => {
    const existing = await getById(COLLECTIONS.WA_TEMPLATES, req.params.key);
    if (!existing) throw new AppError('WhatsApp template not found', 404);
    const updated = await upsertDoc(COLLECTIONS.WA_TEMPLATES, existing._id, {
      ...req.body,
      key: existing.key,
    });
    await recordAudit({
      req,
      action: 'whatsapp.template_update',
      entityType: 'WhatsAppTemplate',
      entityId: updated._id,
      summary: `Updated WhatsApp template "${updated.name}" (${existing.key})`,
    });
    res.json({ success: true, data: updated });
  })
);

router.delete(
  '/templates/:key',
  asyncHandler(async (req, res) => {
    const existing = await getById(COLLECTIONS.WA_TEMPLATES, req.params.key);
    if (!existing) throw new AppError('WhatsApp template not found', 404);
    if (existing.isDefault) {
      throw new AppError('Default system WhatsApp templates cannot be deleted; edit them instead.', 400);
    }
    await deleteDoc(COLLECTIONS.WA_TEMPLATES, existing._id);
    await recordAudit({
      req,
      action: 'whatsapp.template_delete',
      entityType: 'WhatsAppTemplate',
      entityId: existing._id,
      summary: `Deleted WhatsApp template "${existing.name}" (${existing.key})`,
    });
    res.json({ success: true, message: 'Template deleted' });
  })
);

module.exports = router;
