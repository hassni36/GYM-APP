const express = require('express');
const { z } = require('zod');
const { COLLECTIONS, listAll, getById, getByIds } = require('../db/firestoreRepo');
const { requireAuth, requireRole } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const { createPaymentRecord, updatePaymentWithAudit } = require('../services/paymentService');
const { syncExpiredMemberships } = require('../services/membershipService');
const { notifyMemberById } = require('../services/pushNotificationService');
const { recordAudit } = require('../utils/helpers');

const router = express.Router();
router.use(requireAuth, requireRole('admin'));

const createPaymentSchema = z.object({
  memberId: z.string().min(1),
  membershipRecordId: z.string().optional().nullable(),
  totalAmount: z.number().min(0),
  paidAmount: z.number().min(0),
  method: z.enum(['cash', 'bank_transfer', 'other']).default('cash'),
  status: z.enum(['paid', 'unpaid', 'partially_paid', 'overdue']).optional(),
  paymentDate: z.string().optional(),
  dueDate: z.string().optional().nullable(),
  notes: z.string().optional().default(''),
});

const editPaymentSchema = z.object({
  totalAmount: z.number().min(0).optional(),
  paidAmount: z.number().min(0).optional(),
  method: z.enum(['cash', 'bank_transfer', 'other']).optional(),
  status: z.enum(['paid', 'unpaid', 'partially_paid', 'overdue']).optional(),
  notes: z.string().optional(),
  reason: z.string().min(2).optional(),
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    await syncExpiredMemberships();
    const { status = 'all', method = 'all', memberId } = req.query;
    const filters = [];
    if (status !== 'all') filters.push(['status', '==', status]);
    if (method !== 'all') filters.push(['method', '==', method]);
    if (memberId) filters.push(['member', '==', memberId]);

    const rawPayments = await listAll(COLLECTIONS.PAYMENTS, filters);
    rawPayments.sort((a, b) => new Date(b.paymentDate) - new Date(a.paymentDate));

    const [memberMap, membershipMap] = await Promise.all([
      getByIds(
        COLLECTIONS.MEMBERS,
        rawPayments.map((p) => p.member)
      ),
      getByIds(
        COLLECTIONS.MEMBERSHIPS,
        rawPayments.map((p) => p.membershipRecord)
      ),
    ]);

    const payments = rawPayments.map((p) => {
      const m = memberMap.get(String(p.member));
      const mr = p.membershipRecord ? membershipMap.get(String(p.membershipRecord)) : null;
      return {
        ...p,
        member: m
          ? {
              _id: m._id,
              memberCode: m.memberCode,
              fullName: m.fullName,
              phone: m.phone,
              whatsappNumber: m.whatsappNumber,
            }
          : null,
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

    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

    const dailyCollection = payments
      .filter((p) => new Date(p.paymentDate) >= startOfToday)
      .reduce((s, p) => s + Number(p.paidAmount || 0), 0);

    const monthlyRevenue = payments
      .filter((p) => new Date(p.paymentDate) >= startOfMonth)
      .reduce((s, p) => s + Number(p.paidAmount || 0), 0);

    const totalPending = payments.reduce((s, p) => s + Number(p.remainingAmount || 0), 0);

    res.json({
      success: true,
      data: {
        payments,
        summary: {
          dailyCollection,
          monthlyRevenue,
          totalPending,
        },
      },
    });
  })
);

router.post(
  '/',
  validateBody(createPaymentSchema),
  asyncHandler(async (req, res) => {
    const { payment, member } = await createPaymentRecord({
      ...req.body,
      statusOverride: req.body.status,
      adminUserId: req.user._id,
    });

    if (payment.paidAmount > 0) {
      await notifyMemberById({
        memberId: member._id,
        title: 'Payment Received',
        body: `Payment of Rs. ${payment.paidAmount} recorded (${payment.receiptNumber}). Remaining balance: Rs. ${payment.remainingAmount}.`,
        category: 'payment',
        createdBy: req.user._id,
      });
    }

    await recordAudit({
      req,
      action: 'payment.create',
      entityType: 'Payment',
      entityId: payment._id,
      summary: `Recorded payment ${payment.receiptNumber} (${payment.paidAmount}/${payment.totalAmount}) for ${member.fullName}`,
    });

    const populated = {
      ...payment,
      member: {
        _id: member._id,
        memberCode: member.memberCode,
        fullName: member.fullName,
        phone: member.phone,
        whatsappNumber: member.whatsappNumber,
      },
    };

    res.status(201).json({ success: true, data: populated });
  })
);

router.put(
  '/:id',
  validateBody(editPaymentSchema),
  asyncHandler(async (req, res) => {
    const payment = await updatePaymentWithAudit({
      paymentId: req.params.id,
      ...req.body,
      adminUserId: req.user._id,
    });

    await notifyMemberById({
      memberId: payment.member,
      title: 'Payment Record Updated',
      body: `Receipt ${payment.receiptNumber} updated. Paid: Rs. ${payment.paidAmount}, Remaining: Rs. ${payment.remainingAmount}.`,
      category: 'payment',
      createdBy: req.user._id,
    });

    await recordAudit({
      req,
      action: 'payment.update',
      entityType: 'Payment',
      entityId: payment._id,
      summary: `Edited payment ${payment.receiptNumber}: paid=${payment.paidAmount}, status=${payment.status}`,
    });

    const member = await getById(COLLECTIONS.MEMBERS, payment.member);
    const editorMap = await getByIds(
      COLLECTIONS.USERS,
      (payment.auditHistory || []).map((a) => a.editedBy)
    );

    const populated = {
      ...payment,
      member: member
        ? {
            _id: member._id,
            memberCode: member.memberCode,
            fullName: member.fullName,
            phone: member.phone,
            whatsappNumber: member.whatsappNumber,
          }
        : null,
      auditHistory: (payment.auditHistory || []).map((a) => {
        const u = editorMap.get(String(a.editedBy));
        return {
          ...a,
          editedBy: u ? { _id: u._id, name: u.name, email: u.email } : a.editedBy,
        };
      }),
    };

    res.json({ success: true, data: populated });
  })
);

router.get(
  '/:id/receipt',
  asyncHandler(async (req, res) => {
    const payment = await getById(COLLECTIONS.PAYMENTS, req.params.id);
    if (!payment) throw new AppError('Payment not found', 404);

    const [member, mr, recorder, settings] = await Promise.all([
      getById(COLLECTIONS.MEMBERS, payment.member),
      payment.membershipRecord ? getById(COLLECTIONS.MEMBERSHIPS, payment.membershipRecord) : null,
      payment.recordedBy ? getById(COLLECTIONS.USERS, payment.recordedBy) : null,
      getById(COLLECTIONS.SETTINGS, 'primary'),
    ]);

    res.json({
      success: true,
      data: {
        payment: {
          ...payment,
          member: member
            ? {
                _id: member._id,
                memberCode: member.memberCode,
                fullName: member.fullName,
                phone: member.phone,
                email: member.email,
                address: member.address,
              }
            : null,
          membershipRecord: mr
            ? {
                _id: mr._id,
                packageName: mr.packageName,
                startDate: mr.startDate,
                expiryDate: mr.expiryDate,
              }
            : null,
          recordedBy: recorder ? { _id: recorder._id, name: recorder.name } : null,
        },
        gym: settings,
      },
    });
  })
);

module.exports = router;
