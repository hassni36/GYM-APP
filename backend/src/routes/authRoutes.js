const express = require('express');
const crypto = require('crypto');
const { z } = require('zod');
const {
  COLLECTIONS,
  getById,
  findOneBy,
  createDoc,
  updateDoc,
  upsertDoc,
} = require('../db/firestoreRepo');
const { env } = require('../config/env');
const { signToken, requireAuth } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const { createDistributedRateLimit } = require('../middleware/rateLimitFirestore');
const {
  hashPassword,
  comparePassword,
  generateUniqueMemberCode,
  recordAudit,
} = require('../utils/helpers');
const { ensureSystemDefaults } = require('../utils/seedDefaults');
const { isEmailConfigured, sendPasswordResetOtpEmail } = require('../services/emailService');

const router = express.Router();

const OTP_EXPIRY_MINUTES = 10;
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
const OTP_MAX_HOURLY_REQUESTS = 5;
const OTP_MAX_VERIFY_ATTEMPTS = 5;

function hashOtpCode(userId, otp) {
  return crypto
    .createHmac('sha256', env.jwtSecret)
    .update(`${String(userId)}:${String(otp).trim()}`)
    .digest('hex');
}

function constantTimeHashMatch(expectedHex, providedHex) {
  if (!expectedHex || !providedHex || expectedHex.length !== providedHex.length) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(expectedHex, 'hex'), Buffer.from(providedHex, 'hex'));
}

const otpRequestLimiter = createDistributedRateLimit({
  prefix: 'otp_req',
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Too many password recovery requests. Please wait before trying again.',
});

const otpVerifyLimiter = createDistributedRateLimit({
  prefix: 'otp_verify',
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: 'Too many verification attempts. Please try again later.',
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(4),
});

const registerSchema = z.object({
  fullName: z.string().min(2).max(120),
  email: z.string().email(),
  phone: z.string().min(7).max(25),
  whatsappNumber: z.string().optional().default(''),
  whatsappConsent: z.boolean().optional().default(true),
  password: z.string().min(6).max(100),
  gender: z.enum(['male', 'female', 'other', 'prefer_not_to_say']).optional().default('male'),
  age: z.number().min(10).max(110).optional().nullable(),
  address: z.string().optional().default(''),
});

const forgotSchema = z.object({
  email: z.string().email(),
});

const verifyOtpSchema = z.object({
  email: z.string().email(),
  code: z.string().regex(/^\d{6}$/, 'Verification code must be 6 digits'),
});

const resetSchema = z.object({
  email: z.string().email(),
  code: z.string().regex(/^\d{6}$/, 'Verification code must be 6 digits'),
  newPassword: z.string().min(6).max(100),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(4),
  newPassword: z.string().min(6),
});

async function loadUserProfile(user) {
  if (user.role === 'admin') {
    return findOneBy(COLLECTIONS.ADMINS, 'user', user._id);
  }
  if (user.member) {
    const member = await getById(COLLECTIONS.MEMBERS, user.member);
    if (member && member.currentMembership) {
      member.currentMembership = await getById(COLLECTIONS.MEMBERSHIPS, member.currentMembership);
    }
    return member;
  }
  return null;
}

router.get(
  '/public-config',
  asyncHandler(async (_req, res) => {
    const settings = await ensureSystemDefaults();
    res.json({
      success: true,
      data: {
        gymName: settings.gymName,
        logoUrl: settings.logoUrl,
        registrationEnabled: settings.registrationEnabled,
        currencySymbol: settings.currencySymbol,
        timings: settings.timings,
        phone: settings.phone,
        whatsappNumber: settings.whatsappNumber,
      },
    });
  })
);

router.post(
  '/login',
  validateBody(loginSchema),
  asyncHandler(async (req, res) => {
    const { email, password } = req.body;
    const user = await findOneBy(COLLECTIONS.USERS, 'email', email.toLowerCase());
    if (!user) {
      throw new AppError('Invalid email or password', 401);
    }
    if (!user.isActive) {
      throw new AppError('Your account has been deactivated. Contact gym management.', 403);
    }
    const valid = await comparePassword(password, user.passwordHash);
    if (!valid) {
      throw new AppError('Invalid email or password', 401);
    }

    await updateDoc(COLLECTIONS.USERS, user._id, { lastLoginAt: new Date() });

    const token = signToken(user);
    const profile = await loadUserProfile(user);

    await recordAudit({
      req,
      actorUser: user,
      action: 'auth.login',
      entityType: 'User',
      entityId: user._id,
      summary: `${user.role} logged in (${user.email})`,
    });

    res.json({
      success: true,
      data: {
        token,
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          phone: user.phone,
          role: user.role,
          memberId: user.member || null,
        },
        profile,
      },
    });
  })
);

router.post(
  '/register',
  validateBody(registerSchema),
  asyncHandler(async (req, res) => {
    const settings = await ensureSystemDefaults();
    if (!settings.registrationEnabled) {
      throw new AppError('Self-registration is currently disabled by Gym Admin.', 403);
    }

    const { fullName, email, phone, whatsappNumber, whatsappConsent, password, gender, age, address } =
      req.body;
    const normalizedEmail = email.toLowerCase();
    const existing = await findOneBy(COLLECTIONS.USERS, 'email', normalizedEmail);
    if (existing) {
      throw new AppError('An account with this email already exists', 409);
    }

    const memberCode = await generateUniqueMemberCode();
    const passwordHash = await hashPassword(password);
    const now = new Date();

    const member = await createDoc(COLLECTIONS.MEMBERS, {
      memberCode,
      user: null,
      fullName,
      profilePicture: '',
      phone,
      whatsappNumber: whatsappNumber || phone,
      whatsappConsent,
      whatsappConsentUpdatedAt: now,
      email: normalizedEmail,
      dateOfBirth: null,
      age: age ?? null,
      gender,
      address,
      registrationDate: now,
      emergencyContact: { name: '', phone: '', relation: '' },
      status: 'active',
      currentMembership: null,
      assignedWorkoutPlans: [],
      assignedDietPlans: [],
      notificationPreferences: {
        pushEnabled: true,
        expiryAlerts: true,
        paymentReminders: true,
        announcements: true,
      },
      notes: '',
    });

    const user = await createDoc(COLLECTIONS.USERS, {
      name: fullName,
      email: normalizedEmail,
      phone,
      passwordHash,
      role: 'member',
      member: member._id,
      adminProfile: null,
      isActive: true,
      pushTokens: [],
      passwordResetCode: null,
      passwordResetExpiresAt: null,
      lastLoginAt: now,
    });

    const updatedMember = await updateDoc(COLLECTIONS.MEMBERS, member._id, { user: user._id });
    const token = signToken(user);

    await recordAudit({
      req,
      actorUser: user,
      action: 'auth.register',
      entityType: 'Member',
      entityId: member._id,
      summary: `Member self-registered: ${fullName} (${memberCode})`,
    });

    res.status(201).json({
      success: true,
      data: {
        token,
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          phone: user.phone,
          role: user.role,
          memberId: member._id,
        },
        profile: updatedMember,
      },
    });
  })
);

router.post(
  '/forgot-password',
  otpRequestLimiter,
  validateBody(forgotSchema),
  asyncHandler(async (req, res) => {
    if (!isEmailConfigured() && process.env.NODE_ENV !== 'test') {
      throw new AppError(
        'Password recovery email delivery is not configured on this server. Contact Gym Admin or configure Resend/SMTP credentials.',
        503
      );
    }

    const normalizedEmail = req.body.email.toLowerCase();
    const user = await findOneBy(COLLECTIONS.USERS, 'email', normalizedEmail);
    if (!user || !user.isActive) {
      return res.json({
        success: true,
        cooldownSeconds: Math.round(OTP_RESEND_COOLDOWN_MS / 1000),
        message: 'If an active account matches that email, a 6-digit verification code has been sent.',
      });
    }

    const nowMs = Date.now();
    const lastSentMs = user.passwordResetLastSentAt
      ? new Date(user.passwordResetLastSentAt).getTime()
      : 0;
    if (lastSentMs && nowMs - lastSentMs < OTP_RESEND_COOLDOWN_MS) {
      const waitSec = Math.ceil((OTP_RESEND_COOLDOWN_MS - (nowMs - lastSentMs)) / 1000);
      throw new AppError(`Please wait ${waitSec} seconds before requesting another code.`, 429);
    }

    const windowStartMs = user.passwordResetWindowStart
      ? new Date(user.passwordResetWindowStart).getTime()
      : 0;
    const withinHour = windowStartMs && nowMs - windowStartMs < 60 * 60 * 1000;
    const nextCount = withinHour ? Number(user.passwordResetRequestCount || 0) + 1 : 1;
    if (nextCount > OTP_MAX_HOURLY_REQUESTS) {
      throw new AppError('Hourly password reset limit reached. Please try again later.', 429);
    }

    const resetCode = String(crypto.randomInt(100000, 1000000));
    const resetCodeHash = hashOtpCode(user._id, resetCode);
    const expiresAt = new Date(nowMs + OTP_EXPIRY_MINUTES * 60 * 1000);
    const settings = await ensureSystemDefaults();

    await updateDoc(COLLECTIONS.USERS, user._id, {
      passwordResetCode: null,
      passwordResetCodeHash: resetCodeHash,
      passwordResetExpiresAt: expiresAt,
      passwordResetAttempts: 0,
      passwordResetLastSentAt: new Date(nowMs),
      passwordResetWindowStart: withinHour ? new Date(windowStartMs) : new Date(nowMs),
      passwordResetRequestCount: nextCount,
    });

    if (isEmailConfigured()) {
      try {
        await sendPasswordResetOtpEmail({
          to: user.email,
          name: user.name,
          otp: resetCode,
          gymName: settings.gymName,
          expiresMinutes: OTP_EXPIRY_MINUTES,
        });
      } catch (err) {
        // Clear unused OTP if provider dispatch fails
        await updateDoc(COLLECTIONS.USERS, user._id, {
          passwordResetCodeHash: null,
          passwordResetExpiresAt: null,
        });
        throw new AppError(`Failed to send recovery email: ${err.message}`, 502);
      }
    } else if (process.env.NODE_ENV === 'test') {
      await sendPasswordResetOtpEmail({
        to: user.email,
        name: user.name,
        otp: resetCode,
        gymName: settings.gymName,
        expiresMinutes: OTP_EXPIRY_MINUTES,
      }).catch(() => {});
    }

    await recordAudit({
      req,
      actorUser: user,
      action: 'auth.forgot_password_requested',
      entityType: 'User',
      entityId: user._id,
      summary: `Password recovery OTP dispatched to ${user.email}`,
    });

    res.json({
      success: true,
      cooldownSeconds: Math.round(OTP_RESEND_COOLDOWN_MS / 1000),
      expiresInMinutes: OTP_EXPIRY_MINUTES,
      message: 'If an active account matches that email, a 6-digit verification code has been sent.',
    });
  })
);

async function verifyUserOtpOrThrow(email, code) {
  const user = await findOneBy(COLLECTIONS.USERS, 'email', email.toLowerCase());
  const expiresAt = user?.passwordResetExpiresAt ? new Date(user.passwordResetExpiresAt) : null;

  if (!user || !user.passwordResetCodeHash || !expiresAt || expiresAt < new Date()) {
    throw new AppError('Invalid or expired verification code', 400);
  }

  const attempts = Number(user.passwordResetAttempts || 0);
  if (attempts >= OTP_MAX_VERIFY_ATTEMPTS) {
    await updateDoc(COLLECTIONS.USERS, user._id, {
      passwordResetCodeHash: null,
      passwordResetExpiresAt: null,
    });
    throw new AppError('Too many failed attempts. Please request a new verification code.', 429);
  }

  const providedHash = hashOtpCode(user._id, code);
  if (!constantTimeHashMatch(user.passwordResetCodeHash, providedHash)) {
    const nextAttempts = attempts + 1;
    const exhausted = nextAttempts >= OTP_MAX_VERIFY_ATTEMPTS;
    await updateDoc(COLLECTIONS.USERS, user._id, {
      passwordResetAttempts: nextAttempts,
      ...(exhausted ? { passwordResetCodeHash: null, passwordResetExpiresAt: null } : {}),
    });
    const remaining = Math.max(0, OTP_MAX_VERIFY_ATTEMPTS - nextAttempts);
    throw new AppError(
      exhausted
        ? 'Maximum verification attempts exceeded. Please request a new code.'
        : `Invalid verification code (${remaining} attempt${remaining === 1 ? '' : 's'} remaining).`,
      400
    );
  }

  return user;
}

router.post(
  '/verify-reset-otp',
  otpVerifyLimiter,
  validateBody(verifyOtpSchema),
  asyncHandler(async (req, res) => {
    const { email, code } = req.body;
    await verifyUserOtpOrThrow(email, code);
    res.json({ success: true, message: 'Verification code confirmed. You may now set a new password.' });
  })
);

router.post(
  '/reset-password',
  otpVerifyLimiter,
  validateBody(resetSchema),
  asyncHandler(async (req, res) => {
    const { email, code, newPassword } = req.body;
    const user = await verifyUserOtpOrThrow(email, code);

    const passwordHash = await hashPassword(newPassword);
    await updateDoc(COLLECTIONS.USERS, user._id, {
      passwordHash,
      passwordResetCode: null,
      passwordResetCodeHash: null,
      passwordResetExpiresAt: null,
      passwordResetAttempts: 0,
      passwordResetLastSentAt: null,
      tokenVersion: Number(user.tokenVersion || 0) + 1,
    });

    await recordAudit({
      req,
      actorUser: user,
      action: 'auth.reset_password',
      entityType: 'User',
      entityId: user._id,
      summary: `Password reset completed via OTP for ${user.email}`,
    });

    res.json({ success: true, message: 'Password has been reset successfully.' });
  })
);

router.post(
  '/change-password',
  requireAuth,
  validateBody(changePasswordSchema),
  asyncHandler(async (req, res) => {
    const user = await getById(COLLECTIONS.USERS, req.user._id);
    const valid = await comparePassword(req.body.currentPassword, user.passwordHash);
    if (!valid) {
      throw new AppError('Current password is incorrect', 400);
    }
    const passwordHash = await hashPassword(req.body.newPassword);
    const nextVersion = Number(user.tokenVersion || 0) + 1;
    await updateDoc(COLLECTIONS.USERS, user._id, {
      passwordHash,
      tokenVersion: nextVersion,
    });

    const newToken = signToken({ ...user, tokenVersion: nextVersion });

    await recordAudit({
      req,
      actorUser: user,
      action: 'auth.change_password',
      entityType: 'User',
      entityId: user._id,
      summary: `Password changed by ${user.email}`,
    });

    res.json({
      success: true,
      message: 'Password updated successfully.',
      data: { token: newToken },
    });
  })
);

router.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const profile = await loadUserProfile(req.user);
    res.json({
      success: true,
      data: {
        user: {
          id: req.user._id,
          name: req.user.name,
          email: req.user.email,
          phone: req.user.phone,
          role: req.user.role,
          memberId: req.user.member || null,
        },
        profile,
      },
    });
  })
);

router.post(
  '/push-token',
  requireAuth,
  validateBody(z.object({ token: z.string().min(5) })),
  asyncHandler(async (req, res) => {
    const user = await getById(COLLECTIONS.USERS, req.user._id);
    const tokens = Array.isArray(user.pushTokens) ? user.pushTokens : [];
    if (!tokens.includes(req.body.token)) {
      await updateDoc(COLLECTIONS.USERS, req.user._id, {
        pushTokens: [...tokens, req.body.token],
      });
    }
    res.json({ success: true, message: 'Push token registered' });
  })
);

router.post(
  '/logout',
  requireAuth,
  asyncHandler(async (req, res) => {
    if (req.body?.pushToken) {
      const user = await getById(COLLECTIONS.USERS, req.user._id);
      const tokens = (user?.pushTokens || []).filter((t) => t !== req.body.pushToken);
      await updateDoc(COLLECTIONS.USERS, req.user._id, { pushTokens: tokens });
    }
    if (req.authTokenPayload?.jti) {
      await upsertDoc(COLLECTIONS.REVOKED_TOKENS, req.authTokenPayload.jti, {
        userId: String(req.user._id),
        revokedAt: new Date(),
        expiresAt: req.authTokenPayload.exp
          ? new Date(Number(req.authTokenPayload.exp) * 1000)
          : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      });
    }
    if (req.body?.allDevices) {
      const user = await getById(COLLECTIONS.USERS, req.user._id);
      await updateDoc(COLLECTIONS.USERS, req.user._id, {
        tokenVersion: Number(user?.tokenVersion || 0) + 1,
        pushTokens: [],
      });
    }
    res.json({ success: true, message: 'Logged out successfully' });
  })
);

module.exports = router;
