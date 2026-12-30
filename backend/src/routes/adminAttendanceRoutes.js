const express = require('express');
const { z } = require('zod');
const {
  COLLECTIONS,
  col,
  listAll,
  getById,
  getByIds,
  runTransaction,
  serializeDoc,
} = require('../db/firestoreRepo');
const { requireAuth, requireRole } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const { createDistributedRateLimit } = require('../middleware/rateLimitFirestore');
const { verifyAndConsumeQrCheckIn } = require('../services/qrService');
const { formatDateKey, recordAudit } = require('../utils/helpers');

const router = express.Router();
router.use(requireAuth, requireRole('admin'));

const markSchema = z.object({
  memberId: z.string().min(1),
  dateKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  notes: z.string().optional().default(''),
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { date, month, memberCode, memberId } = req.query;
    const todayKey = formatDateKey(new Date());
    const monthPrefix = todayKey.slice(0, 7);
    const monthStartKey = `${monthPrefix}-01`;
    const monthEndKey = `${monthPrefix}-31`;

    let targetMemberId = memberId || null;
    if (!targetMemberId && memberCode) {
      const q = memberCode.trim().toLowerCase();
      const allMembers = await listAll(COLLECTIONS.MEMBERS, [], null, 500);
      const matched = allMembers.find(
        (m) =>
          (m.memberCode || '').toLowerCase() === q ||
          (m.fullName || '').toLowerCase().includes(q)
      );
      if (!matched) {
        return res.json({
          success: true,
          data: { todayKey, records: [], todayCount: 0, monthlyCount: 0, memberTotals: {} },
        });
      }
      targetMemberId = matched._id;
    }

    // Fetch current month attendance for KPI counts & memberTotals without scanning full multi-year history
    const statsFilters = [
      ['dateKey', '>=', monthStartKey],
      ['dateKey', '<=', monthEndKey],
    ];
    const queryFilters = [];
    if (date) {
      queryFilters.push(['dateKey', '==', date]);
    } else if (month) {
      queryFilters.push(['dateKey', '>=', `${month}-01`], ['dateKey', '<=', `${month}-31`]);
    } else if (targetMemberId) {
      queryFilters.push(['member', '==', targetMemberId]);
    }

    const [monthAttendance, queriedAttendance, todayScanLogs] = await Promise.all([
      listAll(COLLECTIONS.ATTENDANCE, statsFilters, null, 2000),
      queryFilters.length > 0
        ? listAll(COLLECTIONS.ATTENDANCE, queryFilters, null, 300)
        : listAll(COLLECTIONS.ATTENDANCE, [], ['checkInTime', 'desc'], 200),
      listAll(COLLECTIONS.QR_SCAN_LOGS, [['dateKey', '==', todayKey]], null, 300),
    ]);

    const todayRecords = monthAttendance.filter((a) => a.dateKey === todayKey);
    const todayCount = todayRecords.length;
    const qrTodayCount = todayRecords.filter((a) => a.source === 'qr').length;
    const manualTodayCount = todayCount - qrTodayCount;
    const monthlyCount = monthAttendance.filter((a) => String(a.dateKey).startsWith(monthPrefix)).length;
    const rejectedScans = todayScanLogs
      .filter((l) => l.result === 'rejected')
      .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    const invalidScanCount = rejectedScans.length;
    const recentInvalidScans = rejectedScans.slice(0, 15);

    const memberTotals = {};
    for (const a of monthAttendance) {
      const k = String(a.member);
      memberTotals[k] = (memberTotals[k] || 0) + 1;
    }

    let filtered = queriedAttendance;
    if (targetMemberId && !queryFilters.some((f) => f[0] === 'member')) {
      filtered = filtered.filter((a) => String(a.member) === String(targetMemberId));
    }

    filtered.sort((a, b) => new Date(b.checkInTime) - new Date(a.checkInTime));
    filtered = filtered.slice(0, 200);

    const memberMap = await getByIds(
      COLLECTIONS.MEMBERS,
      filtered.map((a) => a.member)
    );

    const records = filtered.map((a) => {
      const m = memberMap.get(String(a.member));
      return {
        ...a,
        member: m
          ? {
              _id: m._id,
              memberCode: m.memberCode,
              fullName: m.fullName,
              phone: m.phone,
              profilePicture: m.profilePicture,
              status: m.status,
            }
          : null,
      };
    });

    res.json({
      success: true,
      data: {
        todayKey,
        records,
        todayCount,
        qrTodayCount,
        manualTodayCount,
        monthlyCount,
        invalidScanCount,
        recentInvalidScans,
        memberTotals,
      },
    });
  })
);

const qrCheckInLimiter = createDistributedRateLimit({
  prefix: 'admin_qr_scan',
  windowMs: 60 * 1000,
  max: 90,
  message: 'Too many QR scan requests. Please pause briefly.',
  keyGenerator: (req) => `qr_scan_${req.user?._id || req.ip || 'unknown'}`,
});

router.post(
  '/qr-checkin',
  qrCheckInLimiter,
  validateBody(
    z.object({
      token: z.string().min(10, 'Invalid QR token format').max(2048),
      dateKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    })
  ),
  asyncHandler(async (req, res) => {
    const result = await verifyAndConsumeQrCheckIn({
      token: req.body.token,
      adminUser: req.user,
      req,
      dateKeyOverride: req.body.dateKey || null,
    });
    res.status(201).json({
      success: true,
      message: `${result.member.fullName} checked in via Smart QR`,
      data: result,
    });
  })
);

router.post(
  '/mark',
  validateBody(markSchema),
  asyncHandler(async (req, res) => {
    const member = await getById(COLLECTIONS.MEMBERS, req.body.memberId);
    if (!member) throw new AppError('Member not found', 404);

    const dateKey = req.body.dateKey || formatDateKey(new Date());
    // Deterministic doc ID guarantees zero same-day duplicate attendance records atomically
    const docId = `${member._id}_${dateKey}`;
    const docRef = col(COLLECTIONS.ATTENDANCE).doc(docId);

    const record = await runTransaction(async (tx) => {
      const snap = await tx.get(docRef);
      if (snap.exists) {
        throw new AppError(`Attendance already marked for ${member.fullName} on ${dateKey}`, 409);
      }

      if (member.currentMembership) {
        const memRef = col(COLLECTIONS.MEMBERSHIPS).doc(String(member.currentMembership));
        const memSnap = await tx.get(memRef);
        if (memSnap.exists && memSnap.data()?.status === 'frozen') {
          throw new AppError(
            `Cannot mark attendance: ${member.fullName}'s membership is currently FROZEN. Unfreeze membership first.`,
            400
          );
        }
      }

      const now = new Date();
      const payload = {
        member: member._id,
        dateKey,
        checkInTime: now,
        status: 'present',
        markedBy: String(req.user._id),
        notes: req.body.notes || '',
        createdAt: now,
        updatedAt: now,
      };
      tx.set(docRef, payload);
      return serializeDoc({ id: docRef.id, exists: true, data: () => payload });
    });

    await recordAudit({
      req,
      action: 'attendance.mark',
      entityType: 'Attendance',
      entityId: record._id,
      summary: `Marked attendance for ${member.fullName} (${member.memberCode}) on ${dateKey}`,
    });

    res.status(201).json({
      success: true,
      data: {
        ...record,
        member: {
          _id: member._id,
          memberCode: member.memberCode,
          fullName: member.fullName,
          phone: member.phone,
          status: member.status,
        },
      },
    });
  })
);

module.exports = router;
