const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { env } = require('../config/env');
const {
  COLLECTIONS,
  col,
  listAll,
  getById,
  runTransaction,
  toDate,
  serializeDoc,
} = require('../db/firestoreRepo');
const { AppError } = require('../middleware/errorHandler');
const { formatDateKey, recordAudit } = require('../utils/helpers');
const {
  computeMembershipRemainingDays,
  getEffectiveMembershipStatus,
  syncExpiredMemberships,
} = require('./membershipService');
const { mapWalletStatus } = require('./walletService');

function getQrSigningSecret() {
  return crypto
    .createHmac('sha256', env.qrSigningSecret || env.jwtSecret)
    .update('irongrid-smart-qr-v1')
    .digest('hex');
}

function buildSignedQrToken({ jti, memberId, memberCode, issuedAtSec, expiresAtSec }) {
  // Payload contains only opaque credential & member reference IDs (no PII or financials)
  return jwt.sign(
    {
      typ: 'irongrid_qr',
      jti,
      mid: String(memberId),
      code: String(memberCode || ''),
      iat: issuedAtSec,
      exp: expiresAtSec,
    },
    getQrSigningSecret(),
    { algorithm: 'HS256' }
  );
}

async function logQrScanAttempt({
  result,
  reason,
  message,
  memberId = null,
  memberCode = '',
  memberName = '',
  qrCredentialId = null,
  adminUser = null,
  attendanceId = null,
}) {
  try {
    const now = new Date();
    const dateKey = formatDateKey(now);
    const ref = col(COLLECTIONS.QR_SCAN_LOGS).doc();
    await ref.set({
      result, // 'verified' | 'rejected'
      reason, // 'verified' | 'invalid_qr' | 'expired_qr' | 'replay_qr' | 'member_not_found' | 'member_inactive' | 'no_membership' | 'membership_frozen' | 'membership_expired' | 'already_checked_in'
      message,
      memberId: memberId ? String(memberId) : null,
      memberCode: memberCode || '',
      memberName: memberName || '',
      qrCredentialId: qrCredentialId || null,
      scannerAdminId: adminUser?._id ? String(adminUser._id) : null,
      scannerAdminName: adminUser?.name || adminUser?.email || 'Admin',
      attendanceId: attendanceId || null,
      dateKey,
      createdAt: now,
    });
  } catch {
    // Non-blocking audit log write
  }
}

/**
 * Issue (or reuse active if not forcing refresh) a short-lived signed QR credential for a member.
 */
async function issueMemberQrCredential(memberId, { forceRefresh = false } = {}) {
  await syncExpiredMemberships();

  const member = await getById(COLLECTIONS.MEMBERS, memberId);
  if (!member) throw new AppError('Member record not found', 404);

  const cm = member.currentMembership
    ? await getById(COLLECTIONS.MEMBERSHIPS, member.currentMembership)
    : null;
  const walletStatus = mapWalletStatus(cm, 0);
  const remainingDays = computeMembershipRemainingDays(cm);

  const nowMs = Date.now();
  // Query by member (single-field index) and filter status in memory to avoid composite-index dependency
  const memberCreds = await listAll(COLLECTIONS.QR_CREDENTIALS, [
    ['member', '==', String(member._id)],
  ]);
  const activeIssued = memberCreds.filter((c) => c.status === 'issued');

  if (!forceRefresh && activeIssued.length > 0) {
    activeIssued.sort((a, b) => new Date(b.issuedAt || 0) - new Date(a.issuedAt || 0));
    const reusable = activeIssued.find((cred) => {
      const exp = toDate(cred.expiresAt);
      return exp && exp.getTime() - nowMs > 20 * 1000 && cred.issuedAtSec && cred.expiresAtSec;
    });
    if (reusable) {
      const token = buildSignedQrToken({
        jti: reusable._id,
        memberId: member._id,
        memberCode: member.memberCode,
        issuedAtSec: Number(reusable.issuedAtSec),
        expiresAtSec: Number(reusable.expiresAtSec),
      });
      return {
        token,
        credentialId: reusable._id,
        memberId: member._id,
        memberCode: member.memberCode,
        walletStatus,
        remainingDays,
        issuedAt: toDate(reusable.issuedAt).toISOString(),
        expiresAt: toDate(reusable.expiresAt).toISOString(),
        ttlSeconds: Number(reusable.ttlSeconds || env.qrTtlSeconds),
      };
    }
  }

  const now = new Date();
  const issuedAtSec = Math.floor(now.getTime() / 1000);
  const ttlSeconds = env.qrTtlSeconds;
  const expiresAtSec = issuedAtSec + ttlSeconds;
  const expiresAt = new Date(expiresAtSec * 1000);
  const jti = crypto.randomBytes(16).toString('hex');

  // Supersede previous issued tokens so older screenshots cannot be used after refresh
  await Promise.all(
    activeIssued.map((oldCred) =>
      col(COLLECTIONS.QR_CREDENTIALS)
        .doc(String(oldCred._id))
        .update({
          status: 'superseded',
          supersededAt: now,
          updatedAt: now,
        })
        .catch(() => null)
    )
  );

  await col(COLLECTIONS.QR_CREDENTIALS).doc(jti).set({
    member: String(member._id),
    memberCode: member.memberCode,
    status: 'issued',
    issuedAt: now,
    expiresAt,
    issuedAtSec,
    expiresAtSec,
    ttlSeconds,
    usedAt: null,
    usedByAdmin: null,
    createdAt: now,
    updatedAt: now,
  });

  const token = buildSignedQrToken({
    jti,
    memberId: member._id,
    memberCode: member.memberCode,
    issuedAtSec,
    expiresAtSec,
  });

  return {
    token,
    credentialId: jti,
    memberId: member._id,
    memberCode: member.memberCode,
    walletStatus,
    remainingDays,
    issuedAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
    ttlSeconds,
  };
}

/**
 * Verify a scanned member QR token and atomically mark today's attendance if eligible.
 */
async function verifyAndConsumeQrCheckIn({ token, adminUser, req = null, dateKeyOverride = null }) {
  const rawToken = typeof token === 'string' ? token.trim() : '';
  if (!rawToken) {
    await logQrScanAttempt({
      result: 'rejected',
      reason: 'invalid_qr',
      message: 'Empty QR token submitted',
      adminUser,
    });
    throw new AppError('Invalid QR Code. No token detected.', 400, { reason: 'invalid_qr' });
  }

  let decoded;
  try {
    decoded = jwt.verify(rawToken, getQrSigningSecret(), { algorithms: ['HS256'] });
  } catch (err) {
    const isExpired = err?.name === 'TokenExpiredError';
    let unverified = null;
    try {
      unverified = jwt.decode(rawToken);
    } catch {
      unverified = null;
    }
    const reason = isExpired ? 'expired_qr' : 'invalid_qr';
    const msg = isExpired
      ? 'QR Code Expired. Please ask the member to refresh their QR pass.'
      : 'Invalid QR Code. Signature could not be verified.';

    await logQrScanAttempt({
      result: 'rejected',
      reason,
      message: msg,
      memberId: unverified?.mid || null,
      memberCode: unverified?.code || '',
      qrCredentialId: unverified?.jti || null,
      adminUser,
    });
    throw new AppError(msg, 400, { reason });
  }

  if (!decoded || decoded.typ !== 'irongrid_qr' || !decoded.jti || !decoded.mid) {
    await logQrScanAttempt({
      result: 'rejected',
      reason: 'invalid_qr',
      message: 'Invalid QR payload structure',
      adminUser,
    });
    throw new AppError('Invalid QR Code. Unsupported pass format.', 400, { reason: 'invalid_qr' });
  }

  const now = new Date();
  const dateKey = dateKeyOverride || formatDateKey(now);
  const credRef = col(COLLECTIONS.QR_CREDENTIALS).doc(String(decoded.jti));
  const memberRef = col(COLLECTIONS.MEMBERS).doc(String(decoded.mid));
  const attDocId = `${decoded.mid}_${dateKey}`;
  const attRef = col(COLLECTIONS.ATTENDANCE).doc(attDocId);

  const txOutcome = await runTransaction(async (tx) => {
    const [credSnap, memberSnap, attSnap] = await Promise.all([
      tx.get(credRef),
      tx.get(memberRef),
      tx.get(attRef),
    ]);

    const memberData = memberSnap.exists ? memberSnap.data() : null;

    if (!credSnap.exists) {
      return {
        ok: false,
        statusCode: 400,
        reason: 'invalid_qr',
        message: 'Invalid QR Code. Credential not recognized.',
        memberData,
      };
    }

    const cred = credSnap.data();
    if (String(cred.member) !== String(decoded.mid)) {
      return {
        ok: false,
        statusCode: 400,
        reason: 'invalid_qr',
        message: 'Invalid QR Code. Credential mismatch.',
        memberData,
      };
    }

    if (cred.status === 'used') {
      return {
        ok: false,
        statusCode: 409,
        reason: 'replay_qr',
        message: 'QR Code Already Used. Ask member to tap Refresh QR.',
        memberData,
      };
    }

    if (cred.status === 'superseded') {
      return {
        ok: false,
        statusCode: 400,
        reason: 'invalid_qr',
        message: 'QR Code Superseded. Ask member to show the newly refreshed QR.',
        memberData,
      };
    }

    const credExp = toDate(cred.expiresAt);
    if (cred.status !== 'issued' || (credExp && credExp.getTime() <= now.getTime())) {
      tx.update(credRef, { status: 'expired', updatedAt: now });
      return {
        ok: false,
        statusCode: 400,
        reason: 'expired_qr',
        message: 'QR Code Expired. Ask member to refresh their QR card.',
        memberData,
      };
    }

    if (!memberSnap.exists || !memberData) {
      return {
        ok: false,
        statusCode: 404,
        reason: 'member_not_found',
        message: 'Member Not Found.',
        memberData: null,
      };
    }

    if (memberData.status !== 'active') {
      return {
        ok: false,
        statusCode: 403,
        reason: 'member_inactive',
        message: `Member Inactive: ${memberData.fullName}'s profile is currently inactive.`,
        memberData,
      };
    }

    if (!memberData.currentMembership) {
      return {
        ok: false,
        statusCode: 400,
        reason: 'no_membership',
        message: `No Active Membership: ${memberData.fullName} does not have an assigned membership.`,
        memberData,
      };
    }

    const memRef = col(COLLECTIONS.MEMBERSHIPS).doc(String(memberData.currentMembership));
    const memSnap = await tx.get(memRef);
    const memData = memSnap.exists ? memSnap.data() : null;
    if (!memData) {
      return {
        ok: false,
        statusCode: 400,
        reason: 'no_membership',
        message: `No Active Membership: Membership record for ${memberData.fullName} was not found.`,
        memberData,
      };
    }

    if (memData.status === 'frozen') {
      return {
        ok: false,
        statusCode: 400,
        reason: 'membership_frozen',
        message: `Membership Frozen: ${memberData.fullName}'s membership is paused. Unfreeze first to allow check-in.`,
        memberData,
        memData,
      };
    }

    const effStatus = getEffectiveMembershipStatus(memData, now);
    const remDays = computeMembershipRemainingDays(memData, now);
    if (effStatus !== 'active' || remDays <= 0) {
      return {
        ok: false,
        statusCode: 400,
        reason: 'membership_expired',
        message: `Membership Expired: ${memberData.fullName}'s ${memData.packageName || 'membership'} has expired.`,
        memberData,
        memData,
      };
    }

    if (attSnap.exists) {
      return {
        ok: false,
        statusCode: 409,
        reason: 'already_checked_in',
        message: `Already Checked In: ${memberData.fullName} has already checked in today (${dateKey}).`,
        memberData,
        memData,
      };
    }

    const attPayload = {
      member: String(decoded.mid),
      dateKey,
      checkInTime: now,
      status: 'present',
      source: 'qr',
      verificationResult: 'verified',
      qrCredentialId: String(decoded.jti),
      markedBy: String(adminUser._id),
      scannerAdminId: String(adminUser._id),
      scannerAdminName: adminUser.name || adminUser.email || 'Admin',
      notes: 'Smart QR Check-in',
      createdAt: now,
      updatedAt: now,
    };

    tx.update(credRef, {
      status: 'used',
      usedAt: now,
      usedByAdmin: String(adminUser._id),
      updatedAt: now,
    });
    tx.set(attRef, attPayload);

    return {
      ok: true,
      attendance: serializeDoc({ id: attRef.id, exists: true, data: () => attPayload }),
      memberData,
      memData,
      remainingDays: remDays,
    };
  });

  if (!txOutcome.ok) {
    await logQrScanAttempt({
      result: 'rejected',
      reason: txOutcome.reason,
      message: txOutcome.message,
      memberId: decoded.mid,
      memberCode: txOutcome.memberData?.memberCode || decoded.code || '',
      memberName: txOutcome.memberData?.fullName || '',
      qrCredentialId: decoded.jti,
      adminUser,
    });

    if (req) {
      await recordAudit({
        req,
        action: 'attendance.qr_rejected',
        entityType: 'Attendance',
        entityId: decoded.mid,
        summary: `QR scan rejected (${txOutcome.reason}): ${txOutcome.message}`,
        metadata: {
          reason: txOutcome.reason,
          memberCode: txOutcome.memberData?.memberCode || decoded.code || '',
        },
      });
    }

    throw new AppError(txOutcome.message, txOutcome.statusCode, {
      reason: txOutcome.reason,
      member: txOutcome.memberData
        ? {
            _id: String(decoded.mid),
            memberCode: txOutcome.memberData.memberCode,
            fullName: txOutcome.memberData.fullName,
            profilePicture: txOutcome.memberData.profilePicture || '',
          }
        : null,
      membership: txOutcome.memData
        ? {
            packageName: txOutcome.memData.packageName,
            status: getEffectiveMembershipStatus(txOutcome.memData, now),
            remainingDays: computeMembershipRemainingDays(txOutcome.memData, now),
          }
        : null,
    });
  }

  await logQrScanAttempt({
    result: 'verified',
    reason: 'verified',
    message: `Checked in ${txOutcome.memberData.fullName} (${txOutcome.memberData.memberCode})`,
    memberId: decoded.mid,
    memberCode: txOutcome.memberData.memberCode,
    memberName: txOutcome.memberData.fullName,
    qrCredentialId: decoded.jti,
    adminUser,
    attendanceId: txOutcome.attendance._id,
  });

  if (req) {
    await recordAudit({
      req,
      action: 'attendance.qr_checkin',
      entityType: 'Attendance',
      entityId: txOutcome.attendance._id,
      summary: `QR check-in verified for ${txOutcome.memberData.fullName} (${txOutcome.memberData.memberCode})`,
      metadata: { source: 'qr', qrCredentialId: decoded.jti },
    });
  }

  return {
    verified: true,
    attendance: txOutcome.attendance,
    member: {
      _id: String(decoded.mid),
      memberCode: txOutcome.memberData.memberCode,
      fullName: txOutcome.memberData.fullName,
      profilePicture: txOutcome.memberData.profilePicture || '',
      phone: txOutcome.memberData.phone || '',
      status: txOutcome.memberData.status,
    },
    membership: {
      packageName: txOutcome.memData.packageName,
      status: getEffectiveMembershipStatus(txOutcome.memData, now),
      remainingDays: txOutcome.remainingDays,
      expiryDate: txOutcome.memData.expiryDate,
    },
  };
}

module.exports = {
  issueMemberQrCredential,
  verifyAndConsumeQrCheckIn,
  getQrSigningSecret,
};
