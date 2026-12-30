const express = require('express');
const { z } = require('zod');
const {
  COLLECTIONS,
  col,
  listAll,
  getById,
  getByIds,
  createDoc,
  updateDoc,
  deleteDoc,
  runTransaction,
} = require('../db/firestoreRepo');
const { requireAuth, requireRole } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const {
  assignOrRenewMembership,
  syncExpiredMemberships,
  freezeMembership,
  unfreezeMembership,
  computeMembershipRemainingDays,
  getEffectiveMembershipStatus,
} = require('../services/membershipService');
const { updatePaymentWithAudit } = require('../services/paymentService');
const { notifyMemberById } = require('../services/pushNotificationService');
const { ensureSystemDefaults } = require('../utils/seedDefaults');
const { recordAudit } = require('../utils/helpers');

const router = express.Router();
router.use(requireAuth, requireRole('admin'));

const packageSchema = z.object({
  name: z.string().min(2).max(100),
  description: z.string().optional().default(''),
  durationDays: z.number().int().min(1).max(3650),
  price: z.number().min(0),
  features: z.array(z.string()).optional().default([]),
  isActive: z.boolean().optional().default(true),
});

const assignSchema = z.object({
  memberId: z.string().min(1),
  packageId: z.string().min(1),
  startDate: z.string().optional().nullable(),
  expiryDate: z.string().optional().nullable(),
  paidAmount: z.number().min(0).optional().default(0),
  paymentMethod: z.enum(['cash', 'bank_transfer', 'other']).optional().default('cash'),
  notes: z.string().optional().default(''),
});

router.get(
  '/packages',
  asyncHandler(async (_req, res) => {
    await ensureSystemDefaults();
    const packages = await listAll(COLLECTIONS.PACKAGES);
    packages.sort((a, b) => Number(a.durationDays || 0) - Number(b.durationDays || 0));
    res.json({ success: true, data: packages });
  })
);

router.post(
  '/packages',
  validateBody(packageSchema),
  asyncHandler(async (req, res) => {
    const existing = await listAll(COLLECTIONS.PACKAGES, [['name', '==', req.body.name]]);
    if (existing.length > 0) {
      throw new AppError('A membership package with this name already exists', 409);
    }
    const pkg = await createDoc(COLLECTIONS.PACKAGES, { ...req.body, isDefault: false });
    await recordAudit({
      req,
      action: 'package.create',
      entityType: 'MembershipPackage',
      entityId: pkg._id,
      summary: `Created package ${pkg.name} (${pkg.durationDays}d / ${pkg.price})`,
    });
    res.status(201).json({ success: true, data: pkg });
  })
);

router.put(
  '/packages/:id',
  validateBody(packageSchema.partial()),
  asyncHandler(async (req, res) => {
    const existing = await getById(COLLECTIONS.PACKAGES, req.params.id);
    if (!existing) throw new AppError('Package not found', 404);
    const pkg = await updateDoc(COLLECTIONS.PACKAGES, req.params.id, req.body);
    res.json({ success: true, data: pkg });
  })
);

router.delete(
  '/packages/:id',
  asyncHandler(async (req, res) => {
    const deleted = await deleteDoc(COLLECTIONS.PACKAGES, req.params.id);
    if (!deleted) throw new AppError('Package not found', 404);
    res.json({ success: true, message: 'Package deleted' });
  })
);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    await syncExpiredMemberships();
    const { status = 'all', memberId } = req.query;
    // Query on single indexed field when filtering by memberId to prevent composite-index errors
    const filters = [];
    if (memberId) filters.push(['member', '==', memberId]);
    else if (status !== 'all') filters.push(['status', '==', status]);

    const rawRecords = await listAll(COLLECTIONS.MEMBERSHIPS, filters);
    const now = new Date();
    let records = rawRecords.map((r) => ({
      ...r,
      status: getEffectiveMembershipStatus(r, now),
    }));
    if (status !== 'all') {
      records = records.filter((r) => r.status === status);
    }
    records.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    const [memberMap, pkgMap] = await Promise.all([
      getByIds(
        COLLECTIONS.MEMBERS,
        records.map((r) => r.member)
      ),
      getByIds(
        COLLECTIONS.PACKAGES,
        records.map((r) => r.package)
      ),
    ]);

    const populated = records.map((r) => {
      const m = memberMap.get(String(r.member));
      const p = pkgMap.get(String(r.package));
      return {
        ...r,
        remainingDays: computeMembershipRemainingDays(r, now),
        member: m
          ? {
              _id: m._id,
              memberCode: m.memberCode,
              fullName: m.fullName,
              phone: m.phone,
              whatsappNumber: m.whatsappNumber,
              status: m.status,
            }
          : null,
        package: p ? { _id: p._id, name: p.name, durationDays: p.durationDays, price: p.price } : null,
      };
    });

    res.json({ success: true, data: populated });
  })
);

router.post(
  '/assign',
  validateBody(assignSchema),
  asyncHandler(async (req, res) => {
    const result = await assignOrRenewMembership({
      ...req.body,
      adminUserId: req.user._id,
      isRenewal: false,
    });

    await notifyMemberById({
      memberId: result.member._id,
      title: 'Membership Assigned',
      body: `Your ${result.pkg.name} membership is now active until ${new Date(
        result.record.expiryDate
      ).toDateString()}.`,
      category: 'renewal',
      createdBy: req.user._id,
    });

    await recordAudit({
      req,
      action: 'membership.assign',
      entityType: 'MembershipRecord',
      entityId: result.record._id,
      summary: `Assigned ${result.pkg.name} to ${result.member.fullName}`,
    });

    res.status(201).json({ success: true, data: result.record });
  })
);

const freezeActionSchema = z.object({
  reason: z.string().max(300).optional().default(''),
});

router.post(
  '/:id/freeze',
  validateBody(freezeActionSchema),
  asyncHandler(async (req, res) => {
    const result = await freezeMembership({
      membershipRecordId: req.params.id,
      reason: req.body.reason,
      adminUser: req.user,
    });

    if (result.member) {
      await notifyMemberById({
        memberId: result.member._id,
        title: 'Membership Frozen',
        body: `Your ${result.record.packageName} membership has been frozen. ${result.remainingDays} paid day(s) are safely preserved until management unfreezes your plan.`,
        category: 'renewal',
        createdBy: req.user._id,
      });
    }

    await recordAudit({
      req,
      action: 'membership.freeze',
      entityType: 'MembershipRecord',
      entityId: result.record._id,
      summary: `Froze ${result.record.packageName} for ${result.member?.fullName || result.record.member} (${result.remainingDays} paid days preserved)`,
      metadata: {
        memberId: result.record.member,
        remainingDays: result.remainingDays,
        reason: req.body.reason || '',
      },
    });

    res.json({
      success: true,
      data: {
        ...result.record,
        remainingDays: result.remainingDays,
      },
    });
  })
);

router.post(
  '/:id/unfreeze',
  validateBody(freezeActionSchema),
  asyncHandler(async (req, res) => {
    const result = await unfreezeMembership({
      membershipRecordId: req.params.id,
      reason: req.body.reason,
      adminUser: req.user,
    });

    if (result.member) {
      await notifyMemberById({
        memberId: result.member._id,
        title: 'Membership Resumed',
        body: `Your ${result.record.packageName} membership is now ACTIVE with ${result.resumedDays} remaining paid day(s) (new expiry: ${new Date(
          result.newExpiryDate
        ).toDateString()}).`,
        category: 'renewal',
        createdBy: req.user._id,
      });
    }

    await recordAudit({
      req,
      action: 'membership.unfreeze',
      entityType: 'MembershipRecord',
      entityId: result.record._id,
      summary: `Unfroze ${result.record.packageName} for ${result.member?.fullName || result.record.member} (${result.resumedDays} days resumed, new expiry ${new Date(
        result.newExpiryDate
      ).toISOString().slice(0, 10)})`,
      metadata: {
        memberId: result.record.member,
        resumedDays: result.resumedDays,
        newExpiryDate: result.newExpiryDate,
        frozenDurationMs: result.frozenDurationMs,
        reason: req.body.reason || '',
      },
    });

    res.json({
      success: true,
      data: {
        ...result.record,
        remainingDays: result.resumedDays,
      },
    });
  })
);

router.post(
  '/renew',
  validateBody(assignSchema),
  asyncHandler(async (req, res) => {
    const result = await assignOrRenewMembership({
      ...req.body,
      adminUserId: req.user._id,
      isRenewal: true,
    });

    await notifyMemberById({
      memberId: result.member._id,
      title: 'Membership Renewed',
      body: `Your ${result.pkg.name} membership has been renewed until ${new Date(
        result.record.expiryDate
      ).toDateString()}.`,
      category: 'renewal',
      createdBy: req.user._id,
    });

    await recordAudit({
      req,
      action: 'membership.renew',
      entityType: 'MembershipRecord',
      entityId: result.record._id,
      summary: `Renewed ${result.pkg.name} for ${result.member.fullName}`,
    });

    res.status(201).json({ success: true, data: result.record });
  })
);

router.get(
  '/requests',
  asyncHandler(async (req, res) => {
    const { status = 'pending' } = req.query;
    const filters = status === 'all' ? [] : [['status', '==', status]];
    const requests = await listAll(COLLECTIONS.RENEWAL_REQUESTS, filters);
    requests.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    const [memberMap, pkgMap, payMap] = await Promise.all([
      getByIds(
        COLLECTIONS.MEMBERS,
        requests.map((r) => r.member)
      ),
      getByIds(
        COLLECTIONS.PACKAGES,
        requests.map((r) => r.requestedPackage)
      ),
      getByIds(
        COLLECTIONS.PAYMENTS,
        requests.map((r) => r.payment)
      ),
    ]);

    const populated = requests.map((r) => {
      const m = memberMap.get(String(r.member));
      const p = r.requestedPackage ? pkgMap.get(String(r.requestedPackage)) : null;
      const pay = r.payment ? payMap.get(String(r.payment)) : null;
      return {
        ...r,
        member: m
          ? {
              _id: m._id,
              memberCode: m.memberCode,
              fullName: m.fullName,
              phone: m.phone,
              whatsappNumber: m.whatsappNumber,
            }
          : null,
        requestedPackage: p
          ? { _id: p._id, name: p.name, price: p.price, durationDays: p.durationDays }
          : null,
        payment: pay
          ? {
              _id: pay._id,
              receiptNumber: pay.receiptNumber,
              totalAmount: pay.totalAmount,
              paidAmount: pay.paidAmount,
              remainingAmount: pay.remainingAmount,
              status: pay.status,
            }
          : null,
      };
    });

    res.json({ success: true, data: populated });
  })
);

router.post(
  '/requests/:id/review',
  validateBody(
    z.object({
      decision: z.enum(['approved', 'rejected']),
      adminNote: z.string().optional().default(''),
      paidAmount: z.number().min(0).optional(),
    })
  ),
  asyncHandler(async (req, res) => {
    const { decision, adminNote, paidAmount } = req.body;

    // Atomically claim & update the request status to prevent double-processing
    const requestDoc = await runTransaction(async (tx) => {
      const ref = col(COLLECTIONS.RENEWAL_REQUESTS).doc(String(req.params.id));
      const snap = await tx.get(ref);
      if (!snap.exists) throw new AppError('Request not found', 404);
      const data = snap.data();
      if (data.status !== 'pending') {
        throw new AppError('This request has already been reviewed', 400);
      }
      const now = new Date();
      const updates = {
        status: decision,
        adminNote,
        reviewedBy: String(req.user._id),
        reviewedAt: now,
        updatedAt: now,
      };
      tx.update(ref, updates);
      return { _id: snap.id, id: snap.id, ...data, ...updates };
    });

    if (decision === 'approved') {
      if (requestDoc.requestType === 'renewal' && requestDoc.requestedPackage) {
        await assignOrRenewMembership({
          memberId: requestDoc.member,
          packageId: requestDoc.requestedPackage,
          paidAmount: paidAmount !== undefined ? paidAmount : requestDoc.amountClaimed || 0,
          paymentMethod: ['cash', 'bank_transfer', 'other'].includes(requestDoc.paymentMethodNote)
            ? requestDoc.paymentMethodNote
            : 'cash',
          notes: `Approved renewal request: ${adminNote || requestDoc.referenceNote}`,
          adminUserId: req.user._id,
          isRenewal: true,
        });
        await notifyMemberById({
          memberId: requestDoc.member,
          title: 'Renewal Request Approved',
          body: 'Your membership renewal request has been approved by management.',
          category: 'renewal',
          createdBy: req.user._id,
        });
      } else if (requestDoc.requestType === 'payment_confirmation' && requestDoc.payment) {
        const existingPay = await getById(COLLECTIONS.PAYMENTS, requestDoc.payment);
        if (existingPay) {
          const addAmount = paidAmount !== undefined ? paidAmount : requestDoc.amountClaimed || 0;
          await updatePaymentWithAudit({
            paymentId: existingPay._id,
            paidAmount: existingPay.paidAmount + addAmount,
            method: ['cash', 'bank_transfer', 'other'].includes(requestDoc.paymentMethodNote)
              ? requestDoc.paymentMethodNote
              : existingPay.method,
            reason: `Approved member payment confirmation request (${requestDoc.referenceNote || 'verified'})`,
            adminUserId: req.user._id,
          });
        }
        await notifyMemberById({
          memberId: requestDoc.member,
          title: 'Payment Verified & Confirmed',
          body: `Your payment confirmation of Rs. ${paidAmount ?? requestDoc.amountClaimed} has been verified.`,
          category: 'payment',
          createdBy: req.user._id,
        });
      }
    } else {
      await notifyMemberById({
        memberId: requestDoc.member,
        title: 'Request Declined',
        body: adminNote || 'Your request could not be verified. Please contact gym reception.',
        category: 'system',
        createdBy: req.user._id,
      });
    }

    await recordAudit({
      req,
      action: `request.${decision}`,
      entityType: 'RenewalRequest',
      entityId: requestDoc._id,
      summary: `${decision} ${requestDoc.requestType} request`,
    });

    res.json({ success: true, data: requestDoc });
  })
);

module.exports = router;
