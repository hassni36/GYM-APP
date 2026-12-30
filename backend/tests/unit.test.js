process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'unit_test_secret_12345';

const request = require('supertest');
const jwt = require('jsonwebtoken');
const { setDBForTesting } = require('../src/config/db');
const { createApp } = require('../src/app');
const { COLLECTIONS, createDoc } = require('../src/db/firestoreRepo');
const { ensureSystemDefaults } = require('../src/utils/seedDefaults');
const { computePaymentStatus } = require('../src/services/paymentService');
const {
  renderMessageTemplate,
  buildClickToChatUrl,
  dispatchBulkWhatsApp,
  processWebhookStatuses,
} = require('../src/services/whatsappService');
const { reportToCsv, reportToPdfBuffer } = require('../src/services/reportService');
const { normalizePhoneForWhatsApp, hashPassword } = require('../src/utils/helpers');
const { setEmailSenderForTesting } = require('../src/services/emailService');
const { validateAndDecodeImage } = require('../src/services/storageService');
const {
  assignOrRenewMembership,
  freezeMembership,
  unfreezeMembership,
  syncExpiredMemberships,
  computeMembershipRemainingDays,
} = require('../src/services/membershipService');
const { createInMemoryFirestore } = require('./inMemoryFirestore');

let mockDb;
let app;

beforeAll(async () => {
  mockDb = createInMemoryFirestore();
  setDBForTesting(mockDb);
  await ensureSystemDefaults();
  app = createApp();
});

beforeEach(() => {
  mockDb._reset();
});

describe('Gym Management Firestore Service & Security Unit Suite', () => {
  test('Health & Public Config endpoints respond with Firestore metadata', async () => {
    await ensureSystemDefaults();
    const health = await request(app).get('/api/health');
    expect(health.status).toBe(200);
    expect(health.body.success).toBe(true);
    expect(health.body.database).toBe('Firebase Cloud Firestore');

    const pub = await request(app).get('/api/auth/public-config');
    expect(pub.status).toBe(200);
    expect(pub.body.data.gymName).toBe('Fitness Freak');
    expect(pub.body.data.registrationEnabled).toBe(true);
  });

  test('RBAC blocks unauthenticated requests and prevents normal members from calling Admin routes', async () => {
    const unauth = await request(app).get('/api/admin/dashboard');
    expect(unauth.status).toBe(401);

    const memberUser = await createDoc(COLLECTIONS.USERS, {
      name: 'Normal Member',
      email: 'member@test.com',
      role: 'member',
      member: 'mem_123',
      isActive: true,
    });

    const memberToken = jwt.sign(
      { sub: memberUser._id, role: 'member', memberId: 'mem_123' },
      process.env.JWT_SECRET
    );

    const forbidden = await request(app)
      .get('/api/admin/members')
      .set('Authorization', `Bearer ${memberToken}`);
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.message).toMatch(/Forbidden/i);
  });

  test('Payment status calculation accurately tracks paid, partially_paid, unpaid, and overdue', () => {
    expect(computePaymentStatus(5000, 5000)).toEqual({ remainingAmount: 0, status: 'paid' });
    expect(computePaymentStatus(5000, 2000)).toEqual({
      remainingAmount: 3000,
      status: 'partially_paid',
    });
    expect(computePaymentStatus(5000, 0)).toEqual({ remainingAmount: 5000, status: 'unpaid' });
    const pastDate = new Date(Date.now() - 86400000);
    expect(computePaymentStatus(5000, 0, pastDate)).toEqual({
      remainingAmount: 5000,
      status: 'overdue',
    });
  });

  test('WhatsApp template rendering, phone normalization, and Click-to-Chat URL generation', () => {
    expect(normalizePhoneForWhatsApp('0300-1234567')).toBe('923001234567');
    expect(normalizePhoneForWhatsApp('+92 321 9876543')).toBe('923219876543');

    const rendered = renderMessageTemplate(
      'Assalam-o-Alaikum {{name}}, pending Rs. {{remaining_amount}} at {{gym_name}}.',
      { name: 'Ali Raza', remaining_amount: 3500, gym_name: 'Fitness Freak' }
    );
    expect(rendered).toBe('Assalam-o-Alaikum Ali Raza, pending Rs. 3500 at Fitness Freak.');

    const waUrl = buildClickToChatUrl('+923001234567', rendered);
    expect(waUrl).toContain('https://wa.me/923001234567?text=');
  });

  test('Bulk WhatsApp honors member consent and never falsely marks fallback links as sent', async () => {
    await ensureSystemDefaults();

    const m1 = await createDoc(COLLECTIONS.MEMBERS, {
      memberCode: 'GYM-1001',
      fullName: 'Consented Member',
      phone: '+923001112233',
      whatsappNumber: '+923001112233',
      whatsappConsent: true,
    });
    const m2 = await createDoc(COLLECTIONS.MEMBERS, {
      memberCode: 'GYM-1002',
      fullName: 'Opted Out Member',
      phone: '+923004445566',
      whatsappNumber: '+923004445566',
      whatsappConsent: false,
    });

    const result = await dispatchBulkWhatsApp({
      memberIds: [m1._id, m2._id],
      templateKey: 'fee_reminder',
    });

    expect(result.mode).toBe('click_to_chat');
    expect(result.results).toHaveLength(2);
    expect(result.results[0].status).toBe('opened_fallback');
    expect(result.results[0].clickToChatUrl).toContain('https://wa.me/923001112233');
    expect(result.results[1].status).toBe('failed');
    expect(result.results[1].reason).toMatch(/consent/i);
  });

  test('WhatsApp webhook updates delivery and read statuses in Firestore', async () => {
    const log = await createDoc(COLLECTIONS.WA_LOGS, {
      batchId: 'B1',
      dedupeKey: 'D1',
      member: 'm1',
      memberName: 'Test',
      memberCode: 'GYM-1001',
      recipientPhone: '923001112233',
      renderedMessage: 'Hi',
      mode: 'cloud_api',
      metaMessageId: 'wamid.ABC',
      status: 'sent',
      consentVerified: true,
      statusHistory: [],
    });

    const updated = await processWebhookStatuses({
      entry: [
        {
          changes: [
            {
              value: {
                statuses: [{ id: 'wamid.ABC', status: 'read', timestamp: '1700000100' }],
              },
            },
          ],
        },
      ],
    });

    expect(updated).toBe(1);
    const snap = await mockDb.collection(COLLECTIONS.WA_LOGS).doc(log._id).get();
    expect(snap.data().status).toBe('read');
  });

  test('CSV and PDF report generators produce valid output', async () => {
    await ensureSystemDefaults();
    const sampleReport = {
      title: 'MONTHLY REVENUE',
      summary: { count: 1, totalCollected: 5000 },
      columns: ['Receipt #', 'Member', 'Amount'],
      rows: [['RCP-01', 'Ali, Raza', 5000]],
    };

    const csv = reportToCsv(sampleReport);
    expect(csv).toContain('"Ali, Raza"');
    expect(csv).toContain('RCP-01');

    const pdfBuf = await reportToPdfBuffer(sampleReport);
    expect(Buffer.isBuffer(pdfBuf)).toBe(true);
    expect(pdfBuf.subarray(0, 4).toString()).toBe('%PDF');
  });

  test('Forgot password hashes OTP, enforces cooldown & attempt limit, hides OTP in response, and revokes old JWT', async () => {
    await ensureSystemDefaults();
    let capturedOtp = '';
    setEmailSenderForTesting(async ({ text }) => {
      const m = text.match(/(\d{6})/);
      if (m) capturedOtp = m[1];
      return { provider: 'mock', messageId: 'msg-1' };
    });

    const passwordHash = await hashPassword('OldPass@123');
    const u = await createDoc(COLLECTIONS.USERS, {
      name: 'OTP User',
      email: 'otp@test.com',
      phone: '+923001112233',
      passwordHash,
      role: 'member',
      member: null,
      isActive: true,
      tokenVersion: 0,
    });

    const loginBefore = await request(app)
      .post('/api/auth/login')
      .send({ email: 'otp@test.com', password: 'OldPass@123' });
    expect(loginBefore.status).toBe(200);
    const oldToken = loginBefore.body.data.token;

    const reqOtp = await request(app).post('/api/auth/forgot-password').send({ email: 'otp@test.com' });
    expect(reqOtp.status).toBe(200);
    expect(reqOtp.body.devResetCode).toBeUndefined();
    expect(capturedOtp).toMatch(/^\d{6}$/);

    // Stored doc must NOT have plaintext OTP
    const userAfterOtp = await mockDb.collection(COLLECTIONS.USERS).doc(u._id).get();
    expect(userAfterOtp.data().passwordResetCode).toBeNull();
    expect(userAfterOtp.data().passwordResetCodeHash).toBeTruthy();

    // Resend cooldown must block immediate retry
    const immediateRetry = await request(app).post('/api/auth/forgot-password').send({ email: 'otp@test.com' });
    expect(immediateRetry.status).toBe(429);

    // Wrong OTP decrements attempts
    const badVerify = await request(app)
      .post('/api/auth/verify-reset-otp')
      .send({ email: 'otp@test.com', code: '000000' });
    expect(badVerify.status).toBe(400);

    // Valid verify & reset succeeds
    const okVerify = await request(app)
      .post('/api/auth/verify-reset-otp')
      .send({ email: 'otp@test.com', code: capturedOtp });
    expect(okVerify.status).toBe(200);

    const resetRes = await request(app)
      .post('/api/auth/reset-password')
      .send({ email: 'otp@test.com', code: capturedOtp, newPassword: 'NewPass@456' });
    expect(resetRes.status).toBe(200);

    // Old JWT must now be rejected because tokenVersion incremented
    const oldTokenCheck = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${oldToken}`);
    expect(oldTokenCheck.status).toBe(401);

    // Reusing OTP after reset must fail
    const reuseRes = await request(app)
      .post('/api/auth/reset-password')
      .send({ email: 'otp@test.com', code: capturedOtp, newPassword: 'Another@789' });
    expect(reuseRes.status).toBe(400);

    setEmailSenderForTesting(null);
  });

  test('Logout immediately revokes the active JWT jti', async () => {
    const passwordHash = await hashPassword('Pass@1234');
    await createDoc(COLLECTIONS.USERS, {
      name: 'Logout Test',
      email: 'logout@test.com',
      phone: '+923001112299',
      passwordHash,
      role: 'admin',
      isActive: true,
      tokenVersion: 0,
    });

    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'logout@test.com', password: 'Pass@1234' });
    const token = login.body.data.token;

    const okMe = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(okMe.status).toBe(200);

    const out = await request(app).post('/api/auth/logout').set('Authorization', `Bearer ${token}`).send({});
    expect(out.status).toBe(200);

    const afterOut = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(afterOut.status).toBe(401);
  });

  test('Image validator enforces MIME type and magic bytes', () => {
    const tinyPngB64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const decoded = validateAndDecodeImage({ base64Data: tinyPngB64, mimeType: 'image/png' });
    expect(decoded.ext).toBe('png');

    expect(() =>
      validateAndDecodeImage({
        base64Data: Buffer.from('not-an-image').toString('base64'),
        mimeType: 'image/png',
      })
    ).toThrow(/signature/i);
  });

  test('Membership freeze & unfreeze preserve exact paid days indefinitely without touching payments', async () => {
    await ensureSystemDefaults();
    const pkg = await createDoc(COLLECTIONS.PACKAGES, {
      name: '30 Day Test',
      durationDays: 30,
      price: 5000,
      isActive: true,
    });
    const member = await createDoc(COLLECTIONS.MEMBERS, {
      memberCode: 'GYM-9001',
      fullName: 'Freeze Test Member',
      status: 'active',
      currentMembership: null,
    });
    const adminUser = { _id: 'adm_1', name: 'Owner', email: 'owner@test.com' };

    const nowMs = Date.now();
    const DAY_MS = 1000 * 60 * 60 * 24;
    const t0 = new Date(nowMs - 10 * DAY_MS);
    const assigned = await assignOrRenewMembership({
      memberId: member._id,
      packageId: pkg._id,
      startDate: t0.toISOString(),
      paidAmount: 5000,
      paymentMethod: 'cash',
      adminUserId: adminUser._id,
    });

    // Freeze 10 days into the 30-day plan -> 20 paid days left
    const tFreeze = new Date(nowMs);
    const frozen = await freezeMembership({
      membershipRecordId: assigned.record._id,
      reason: 'Medical rest',
      adminUser,
      atDate: tFreeze,
    });
    expect(frozen.record.status).toBe('frozen');
    expect(frozen.remainingDays).toBe(20);
    expect(frozen.record.frozenRemainingDays).toBe(20);
    expect(frozen.record.freezeHistory).toHaveLength(1);

    // Indefinite freeze: even after syncExpiredMemberships, frozen plan does NOT auto-unfreeze or expire
    await syncExpiredMemberships({ force: true });
    const afterSyncSnap = await mockDb.collection(COLLECTIONS.MEMBERSHIPS).doc(assigned.record._id).get();
    expect(afterSyncSnap.data().status).toBe('frozen');
    expect(computeMembershipRemainingDays(afterSyncSnap.data(), new Date(nowMs + 180 * DAY_MS))).toBe(20);

    // Duplicate freeze must fail
    await expect(
      freezeMembership({ membershipRecordId: assigned.record._id, adminUser, atDate: tFreeze })
    ).rejects.toThrow(/already frozen/i);

    // Unfreeze 60 days later -> resumes with exact 20 remaining paid days from unfreeze timestamp
    const tUnfreeze = new Date(nowMs + 60 * DAY_MS);
    const unfrozen = await unfreezeMembership({
      membershipRecordId: assigned.record._id,
      reason: 'Returned',
      adminUser,
      atDate: tUnfreeze,
    });
    expect(unfrozen.record.status).toBe('active');
    expect(unfrozen.resumedDays).toBe(20);
    expect(new Date(unfrozen.newExpiryDate).getTime()).toBe(tUnfreeze.getTime() + 20 * DAY_MS);
    expect(unfrozen.record.freezeHistory).toHaveLength(2);

    // Second manual freeze cycle 5 days later -> preserves 15 remaining paid days
    const tFreeze2 = new Date(tUnfreeze.getTime() + 5 * DAY_MS);
    const frozen2 = await freezeMembership({
      membershipRecordId: assigned.record._id,
      reason: 'Second freeze',
      adminUser,
      atDate: tFreeze2,
    });
    expect(frozen2.remainingDays).toBe(15);

    const tUnfreeze2 = new Date(tFreeze2.getTime() + 14 * DAY_MS);
    const unfrozen2 = await unfreezeMembership({
      membershipRecordId: assigned.record._id,
      reason: 'Second resume',
      adminUser,
      atDate: tUnfreeze2,
    });
    expect(unfrozen2.resumedDays).toBe(15);
    expect(unfrozen2.record.freezeHistory).toHaveLength(4);
    expect(unfrozen2.record.totalFrozenMs).toBe((60 + 14) * DAY_MS);

    // Original payment record remains intact and single membership record exists (no duplicates)
    const allMemberships = await mockDb.collection(COLLECTIONS.MEMBERSHIPS).get();
    expect(allMemberships.size).toBe(1);
    const paySnap = await mockDb.collection(COLLECTIONS.PAYMENTS).doc(assigned.payment._id).get();
    expect(paySnap.data().paidAmount).toBe(5000);
    expect(paySnap.data().status).toBe('paid');
  });

  test('Smart QR token contains no PII, verifies expiration, and revokes prior tokens on refresh', async () => {
    const { issueMemberQrCredential, verifyAndConsumeQrCheckIn } = require('../src/services/qrService');
    const { assignOrRenewMembership } = require('../src/services/membershipService');
    const { ensureSystemDefaults } = require('../src/utils/seedDefaults');
    await ensureSystemDefaults();

    const pkg = await createDoc(COLLECTIONS.PACKAGES, {
      name: 'QR Plan',
      durationDays: 30,
      price: 3000,
      isActive: true,
    });
    const member = await createDoc(COLLECTIONS.MEMBERS, {
      memberCode: 'GYM-9100',
      fullName: 'Confidential Name',
      email: 'private-pii@example.com',
      phone: '+923009998877',
      status: 'active',
      currentMembership: null,
    });
    await assignOrRenewMembership({
      memberId: member._id,
      packageId: pkg._id,
      paidAmount: 3000,
      paymentMethod: 'cash',
      adminUserId: 'adm_1',
    });

    const cred1 = await issueMemberQrCredential(member._id, { forceRefresh: true });
    const payloadJson = JSON.parse(Buffer.from(cred1.token.split('.')[1], 'base64url').toString('utf8'));
    expect(payloadJson.typ).toBe('irongrid_qr');
    expect(payloadJson.email).toBeUndefined();
    expect(payloadJson.phone).toBeUndefined();
    expect(payloadJson.fullName).toBeUndefined();

    // Refresh invalidates cred1 (supersedes it)
    const cred2 = await issueMemberQrCredential(member._id, { forceRefresh: true });
    expect(cred2.credentialId).not.toBe(cred1.credentialId);

    await expect(
      verifyAndConsumeQrCheckIn({
        token: cred1.token,
        adminUser: { _id: 'adm_1', name: 'Owner', email: 'owner@test.com' },
      })
    ).rejects.toThrow(/superseded/i);

    // Tampered token fails verification
    const tampered = `${cred2.token.slice(0, -5)}XXXXX`;
    await expect(
      verifyAndConsumeQrCheckIn({
        token: tampered,
        adminUser: { _id: 'adm_1', name: 'Owner', email: 'owner@test.com' },
      })
    ).rejects.toThrow(/Invalid QR Code/i);
  });

  test('AI service honors missing API key (503) and role tool isolation', async () => {
    const {
      getAiStatus,
      processAiChat,
      setAiClientForTesting,
      toolAdminFinancialSummary,
    } = require('../src/services/aiService');

    setAiClientForTesting(null);
    const status = getAiStatus();
    expect(status.configured).toBe(false);

    await expect(
      processAiChat({
        req: { user: { _id: 'adm_1', role: 'admin', name: 'Owner' }, headers: {}, ip: '127.0.0.1' },
        role: 'admin',
        message: 'What is our revenue?',
      })
    ).rejects.toThrow(/not configured/i);

    // Collected revenue strictly ignores unpaid balances
    await createDoc(COLLECTIONS.MEMBERS, { memberCode: 'GYM-9200', fullName: 'Pay Tester', status: 'active' });
    await createDoc(COLLECTIONS.PAYMENTS, {
      member: 'm_a',
      amount: 5000,
      paidAmount: 2000,
      remainingAmount: 3000,
      status: 'partially_paid',
      paymentMethod: 'cash',
      paymentDate: new Date(),
    });
    await createDoc(COLLECTIONS.PAYMENTS, {
      member: 'm_b',
      amount: 4000,
      paidAmount: 0,
      remainingAmount: 4000,
      status: 'unpaid',
      paymentMethod: 'cash',
      paymentDate: new Date(),
    });

    const fin = await toolAdminFinancialSummary();
    expect(fin.collectedRevenueThisMonth).toBe(2000);
    expect(fin.totalOutstandingPendingBalances).toBe(7000);

    // Member tool executor blocks any attempt to invoke admin tools
    let deniedResult;
    setAiClientForTesting(async ({ executeTool }) => {
      deniedResult = await executeTool('get_financial_summary', {});
      return { reply: 'Privacy enforced', toolsUsed: [], provider: 'test', model: 'mock' };
    });

    await processAiChat({
      req: { user: { _id: 'u_mem', role: 'member', member: 'm_a', name: 'Member A' }, headers: {}, ip: '127.0.0.1' },
      role: 'member',
      message: 'Show total gym revenue',
    });
    expect(deniedResult.error).toMatch(/Access denied/i);
    setAiClientForTesting(null);
  });

  test('Gemini REST client sends key via header, falls back when a model is deprecated, and handles 429 & 403', async () => {
    const { env } = require('../src/config/env');
    const { runGeminiConversation } = require('../src/services/aiService');
    const prevKey = env.ai.geminiApiKey;
    const prevModel = env.ai.geminiModel;
    const prevFetch = global.fetch;

    env.ai.geminiApiKey = 'AIzaTestFakeKeyDoNotExpose';
    env.ai.geminiModel = 'gemini-2.5-flash';
    let capturedHeaders = null;
    const requestedUrls = [];

    // 1. Model unavailable fallback succeeds on next Free Tier Flash-Lite model
    global.fetch = async (url, opts) => {
      capturedHeaders = opts.headers;
      requestedUrls.push(url);
      if (url.includes('gemini-2.5-flash:')) {
        return {
          ok: false,
          status: 400,
          json: async () => ({
            error: { message: 'The model models/gemini-2.5-flash is no longer available to new users.' },
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: 'Fallback Free Tier response OK' }] } }],
        }),
      };
    };

    const fbRes = await runGeminiConversation({
      systemInstruction: 'test',
      historyMessages: [],
      userMessage: 'hi',
      tools: [],
      toolExecutor: async () => ({}),
    });
    expect(fbRes.reply).toBe('Fallback Free Tier response OK');
    expect(fbRes.model).toBe('gemini-3.5-flash-lite');
    expect(requestedUrls[0]).toContain('gemini-2.5-flash');
    expect(requestedUrls[1]).toContain('gemini-3.5-flash-lite');
    expect(capturedHeaders['x-goog-api-key']).toBe('AIzaTestFakeKeyDoNotExpose');

    // 2. 429 quota exceeded
    global.fetch = async () => ({
      ok: false,
      status: 429,
      json: async () => ({ error: { message: 'Resource exhausted' } }),
    });

    await expect(
      runGeminiConversation({
        systemInstruction: 'test',
        historyMessages: [],
        userMessage: 'hi',
        tools: [],
        toolExecutor: async () => ({}),
      })
    ).rejects.toThrow(/quota exceeded/i);

    // 3. 403 unauthorized key
    global.fetch = async () => ({
      ok: false,
      status: 403,
      json: async () => ({ error: { message: 'API key not valid' } }),
    });

    await expect(
      runGeminiConversation({
        systemInstruction: 'test',
        historyMessages: [],
        userMessage: 'hi',
        tools: [],
        toolExecutor: async () => ({}),
      })
    ).rejects.toThrow(/rejected or lacks permission/i);

    env.ai.geminiApiKey = prevKey;
    env.ai.geminiModel = prevModel;
    global.fetch = prevFetch;
  });
});
