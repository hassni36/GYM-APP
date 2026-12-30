process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test_jwt_secret_key_for_firestore_integration';

const request = require('supertest');
const { connectDB, setDBForTesting, disconnectDB } = require('../src/config/db');
const { createApp } = require('../src/app');
const { COLLECTIONS, createDoc, upsertDoc, updateDoc, getById } = require('../src/db/firestoreRepo');
const { ensureSystemDefaults } = require('../src/utils/seedDefaults');
const { hashPassword } = require('../src/utils/helpers');
const { setStorageHandlerForTesting } = require('../src/services/storageService');
const { setAiClientForTesting } = require('../src/services/aiService');
const { getQrSigningSecret } = require('../src/services/qrService');
const jwt = require('jsonwebtoken');
const { createInMemoryFirestore } = require('./inMemoryFirestore');

let app;
let mockDb;
let adminToken;
let memberToken;
let memberId;
let secondMemberId;
let secondMemberToken;
let monthlyPackageId;
let paymentId;

beforeAll(async () => {
  if (process.env.FIRESTORE_EMULATOR_HOST) {
    await connectDB();
  } else {
    mockDb = createInMemoryFirestore();
    setDBForTesting(mockDb);
  }

  await ensureSystemDefaults();

  const passwordHash = await hashPassword('Admin@12345');
  const adminUser = await createDoc(COLLECTIONS.USERS, {
    name: 'Test Owner',
    email: 'owner@testgym.com',
    phone: '+923001111111',
    passwordHash,
    role: 'admin',
    member: null,
    adminProfile: null,
    isActive: true,
    pushTokens: [],
  });
  await upsertDoc(COLLECTIONS.ADMINS, adminUser._id, {
    user: adminUser._id,
    fullName: 'Test Owner',
    email: 'owner@testgym.com',
    title: 'Owner',
  });

  app = createApp();
});

afterAll(async () => {
  if (process.env.FIRESTORE_EMULATOR_HOST) {
    await disconnectDB();
  }
});

describe('Gym Management Firebase Cloud Firestore End-to-End Integration', () => {
  test('1. Health check reports Firebase Cloud Firestore and public config works', async () => {
    const health = await request(app).get('/api/health');
    expect(health.status).toBe(200);
    expect(health.body.success).toBe(true);
    expect(health.body.database).toBe('Firebase Cloud Firestore');
    expect(health.body.firestoreConnected).toBe(true);

    const cfg = await request(app).get('/api/auth/public-config');
    expect(cfg.status).toBe(200);
    expect(cfg.body.data.registrationEnabled).toBe(true);
  });

  test('2. Admin login and RBAC enforcement', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'owner@testgym.com', password: 'Admin@12345' });
    expect(res.status).toBe(200);
    expect(res.body.data.user.role).toBe('admin');
    adminToken = res.body.data.token;

    const unauth = await request(app).get('/api/admin/dashboard');
    expect(unauth.status).toBe(401);
  });

  test('3. Admin creates member, assigns package atomically, and member logs in with RBAC isolation', async () => {
    const pkgRes = await request(app)
      .get('/api/admin/memberships/packages')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(pkgRes.status).toBe(200);
    expect(pkgRes.body.data.length).toBeGreaterThanOrEqual(4);
    monthlyPackageId = pkgRes.body.data[0]._id;

    const createRes = await request(app)
      .post('/api/admin/members')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        fullName: 'Bilal Ahmed',
        email: 'bilal@testgym.com',
        phone: '+923009998877',
        whatsappNumber: '+923009998877',
        whatsappConsent: true,
        password: 'Member@123',
        gender: 'male',
        age: 27,
        packageId: monthlyPackageId,
        paidAmount: 2000,
        paymentMethod: 'cash',
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.data.memberCode).toMatch(/^GYM-\d+/);
    memberId = createRes.body.data._id;

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'bilal@testgym.com', password: 'Member@123' });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.data.user.role).toBe('member');
    memberToken = loginRes.body.data.token;

    const forbidden = await request(app)
      .get('/api/admin/members')
      .set('Authorization', `Bearer ${memberToken}`);
    expect(forbidden.status).toBe(403);
  });

  test('4. User self-registration works when enabled and is blocked when Admin disables it', async () => {
    const regRes = await request(app)
      .post('/api/auth/register')
      .send({
        fullName: 'Saad Khan',
        email: 'saad@testgym.com',
        phone: '+923112223344',
        password: 'Password@123',
      });
    expect(regRes.status).toBe(201);
    expect(regRes.body.data.profile.memberCode).toMatch(/^GYM-\d+/);
    secondMemberId = regRes.body.data.user.memberId;
    secondMemberToken = regRes.body.data.token;

    await request(app)
      .put('/api/admin/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ registrationEnabled: false });

    const blockedReg = await request(app)
      .post('/api/auth/register')
      .send({
        fullName: 'Blocked User',
        email: 'blocked@testgym.com',
        phone: '+923112223399',
        password: 'Password@123',
      });
    expect(blockedReg.status).toBe(403);
  });

  test('5. Member payments & confirmation request never auto-mark Paid until Admin verifies', async () => {
    const dash = await request(app)
      .get('/api/member/dashboard')
      .set('Authorization', `Bearer ${memberToken}`);
    expect(dash.status).toBe(200);
    expect(dash.body.data.paymentSummary.totalPaid).toBe(2000);
    expect(dash.body.data.paymentSummary.remainingBalance).toBe(3000);

    const payList = await request(app)
      .get('/api/member/payments')
      .set('Authorization', `Bearer ${memberToken}`);
    paymentId = payList.body.data.payments[0]._id;

    const reqRes = await request(app)
      .post('/api/member/payments/confirmation-request')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({
        paymentId,
        amountClaimed: 3000,
        paymentMethodNote: 'bank_transfer',
        referenceNote: 'TXN-998877',
      });
    expect(reqRes.status).toBe(201);

    const payAfterReq = await request(app)
      .get('/api/member/payments')
      .set('Authorization', `Bearer ${memberToken}`);
    expect(payAfterReq.body.data.summary.remainingBalance).toBe(3000);

    const reqs = await request(app)
      .get('/api/admin/memberships/requests?status=pending')
      .set('Authorization', `Bearer ${adminToken}`);
    const reqId = reqs.body.data[0]._id;

    const approve = await request(app)
      .post(`/api/admin/memberships/requests/${reqId}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approved', paidAmount: 3000 });
    expect(approve.status).toBe(200);

    const payAfterApprove = await request(app)
      .get('/api/member/payments')
      .set('Authorization', `Bearer ${memberToken}`);
    expect(payAfterApprove.body.data.summary.remainingBalance).toBe(0);
    expect(payAfterApprove.body.data.summary.paymentStatus).toBe('paid');
    expect(payAfterApprove.body.data.payments[0].auditHistory.length).toBe(1);
  });

  test('6. Attendance marks once per day and blocks duplicate same-day record via Firestore transaction', async () => {
    const first = await request(app)
      .post('/api/admin/attendance/mark')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ memberId, dateKey: '2026-12-13' });
    expect(first.status).toBe(201);

    const dup = await request(app)
      .post('/api/admin/attendance/mark')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ memberId, dateKey: '2026-12-13' });
    expect(dup.status).toBe(409);

    const memberAtt = await request(app)
      .get('/api/member/attendance?month=2026-12')
      .set('Authorization', `Bearer ${memberToken}`);
    expect(memberAtt.body.data.totalAttendance).toBe(1);
  });

  test('7. Workout and Diet plans are strictly scoped to assigned members', async () => {
    const wp = await request(app)
      .post('/api/admin/plans/workouts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Strength Foundation',
        days: [
          {
            dayName: 'Monday',
            focus: 'Full Body',
            exercises: [{ name: 'Squat', sets: 4, reps: '8', restSeconds: 90 }],
          },
        ],
        assignedMembers: [memberId],
      });
    expect(wp.status).toBe(201);

    const dp = await request(app)
      .post('/api/admin/plans/diets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Fat Loss 1900',
        breakfast: [{ name: 'Oats & Eggs', calories: 400 }],
        assignedMembers: [memberId],
      });
    expect(dp.status).toBe(201);

    const m1Workouts = await request(app)
      .get('/api/member/workouts')
      .set('Authorization', `Bearer ${memberToken}`);
    expect(m1Workouts.body.data.length).toBe(1);

    const m2Workouts = await request(app)
      .get('/api/member/workouts')
      .set('Authorization', `Bearer ${secondMemberToken}`);
    expect(m2Workouts.body.data.length).toBe(0);
  });

  test('8. WhatsApp unpaid filter, Click-to-Chat honest fallback, and webhook status tracking', async () => {
    await request(app)
      .post('/api/admin/memberships/assign')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        memberId: secondMemberId,
        packageId: monthlyPackageId,
        paidAmount: 1000,
      });

    const waOverview = await request(app)
      .get('/api/admin/whatsapp/overview?filter=unpaid')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(waOverview.status).toBe(200);
    expect(waOverview.body.data.members.some((m) => m._id === secondMemberId)).toBe(true);

    const sendRes = await request(app)
      .post('/api/admin/whatsapp/send')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        memberIds: [secondMemberId],
        templateKey: 'fee_reminder',
      });
    expect(sendRes.status).toBe(200);
    expect(sendRes.body.data.mode).toBe('click_to_chat');
    expect(sendRes.body.data.results[0].status).toBe('opened_fallback');
    expect(sendRes.body.data.results[0].clickToChatUrl).toContain('https://wa.me/');
    expect(sendRes.body.data.results[0].renderedMessage).toContain('Saad Khan');
    expect(sendRes.body.data.results[0].renderedMessage).toContain('4000');

    const cloudLog = await createDoc(COLLECTIONS.WA_LOGS, {
      batchId: 'WA-TEST',
      dedupeKey: 'test-dedupe',
      member: secondMemberId,
      memberName: 'Saad Khan',
      memberCode: 'GYM-1002',
      recipientPhone: '923112223344',
      renderedMessage: 'Test',
      mode: 'cloud_api',
      metaMessageId: 'wamid.TEST123',
      status: 'sent',
      consentVerified: true,
      statusHistory: [],
    });

    const webhookRes = await request(app)
      .post('/api/webhooks/whatsapp')
      .send({
        entry: [
          {
            changes: [
              {
                value: {
                  statuses: [{ id: 'wamid.TEST123', status: 'delivered', timestamp: '1700000000' }],
                },
              },
            ],
          },
        ],
      });
    expect(webhookRes.status).toBe(200);
    expect(webhookRes.body.updatedCount).toBe(1);

    const updatedLog = await getById(COLLECTIONS.WA_LOGS, cloudLog._id);
    expect(updatedLog.status).toBe('delivered');
  });

  test('9. Automatic membership expiry & CSV/PDF report exports work', async () => {
    const member2 = await getById(COLLECTIONS.MEMBERS, secondMemberId);
    await updateDoc(COLLECTIONS.MEMBERSHIPS, member2.currentMembership, {
      expiryDate: new Date(Date.now() - 24 * 60 * 60 * 1000),
    });

    const dashRes = await request(app)
      .get('/api/admin/dashboard')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(dashRes.status).toBe(200);
    expect(dashRes.body.data.stats.expiredMemberships).toBeGreaterThanOrEqual(1);

    const csvReport = await request(app)
      .get('/api/admin/reports?type=pending_fees&format=csv')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(csvReport.status).toBe(200);
    expect(csvReport.headers['content-type']).toContain('text/csv');

    const pdfReport = await request(app)
      .get('/api/admin/reports?type=monthly_revenue&format=pdf')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(pdfReport.status).toBe(200);
    expect(pdfReport.headers['content-type']).toContain('application/pdf');
  });

  test('10. Admin broadcast notification appears in member inbox and marks read', async () => {
    const sendNotif = await request(app)
      .post('/api/admin/notifications/send')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        target: 'all',
        title: 'Sunday Maintenance',
        body: 'Gym opens at 9 AM this Sunday.',
        category: 'announcement',
      });
    expect(sendNotif.status).toBe(201);
    expect(sendNotif.body.data.count).toBe(2);

    const inbox = await request(app)
      .get('/api/member/notifications')
      .set('Authorization', `Bearer ${memberToken}`);
    const targetNotif = inbox.body.data.find((n) => n.title === 'Sunday Maintenance');
    expect(targetNotif).toBeTruthy();

    const readRes = await request(app)
      .patch(`/api/member/notifications/${targetNotif._id}/read`)
      .set('Authorization', `Bearer ${memberToken}`);
    expect(readRes.status).toBe(200);
    expect(readRes.body.data.isRead).toBe(true);
  });

  test('11. WhatsApp template CRUD, Audit Log search/filter, and Avatar upload/delete work', async () => {
    // WhatsApp template CRUD
    const createTpl = await request(app)
      .post('/api/admin/whatsapp/templates')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        key: 'promo_ramadan',
        name: 'Ramadan Promo',
        category: 'custom',
        bodyText: 'Hi {{name}}, special renewal offer at {{gym_name}}!',
      });
    expect(createTpl.status).toBe(201);

    const editTpl = await request(app)
      .put('/api/admin/whatsapp/templates/promo_ramadan')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Ramadan VIP Promo' });
    expect(editTpl.status).toBe(200);
    expect(editTpl.body.data.name).toBe('Ramadan VIP Promo');

    const blockDefaultDelete = await request(app)
      .delete('/api/admin/whatsapp/templates/fee_reminder')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(blockDefaultDelete.status).toBe(400);

    const delTpl = await request(app)
      .delete('/api/admin/whatsapp/templates/promo_ramadan')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(delTpl.status).toBe(200);

    // Audit Logs search + pagination
    const auditRes = await request(app)
      .get('/api/admin/audit-logs?action=whatsapp&search=Ramadan&limit=10')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.data.length).toBeGreaterThanOrEqual(2);
    expect(auditRes.body.pagination.total).toBeGreaterThanOrEqual(2);

    // Avatar upload & remove with storage handler
    setStorageHandlerForTesting({
      upload: async ({ objectPath }) => ({
        url: `https://storage.example.test/${objectPath}`,
        storagePath: objectPath,
      }),
      remove: async () => true,
    });
    const tinyPngB64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

    const upAvatar = await request(app)
      .post('/api/member/profile/avatar')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ base64Data: tinyPngB64, mimeType: 'image/png' });
    expect(upAvatar.status).toBe(200);
    expect(upAvatar.body.data.profilePicture).toContain('member-avatars');

    const delAvatar = await request(app)
      .delete('/api/member/profile/avatar')
      .set('Authorization', `Bearer ${memberToken}`);
    expect(delAvatar.status).toBe(200);
    expect(delAvatar.body.data.profilePicture).toBe('');

    setStorageHandlerForTesting(null);
  });

  test('12. Manual membership freeze/unfreeze preserves days, blocks attendance, and logs history', async () => {
    const mBefore = await request(app)
      .get('/api/member/membership')
      .set('Authorization', `Bearer ${memberToken}`);
    const recId = mBefore.body.data.currentMembership._id;
    const origExpiry = mBefore.body.data.currentMembership.expiryDate;
    const origRemDays = mBefore.body.data.currentMembership.remainingDays;
    expect(origRemDays).toBeGreaterThan(0);

    const payBefore = await request(app)
      .get('/api/member/payments')
      .set('Authorization', `Bearer ${memberToken}`);
    const payCountBefore = payBefore.body.data.payments.length;

    // Admin manually freezes membership
    const freezeRes = await request(app)
      .post(`/api/admin/memberships/${recId}/freeze`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Out of city travel' });
    expect(freezeRes.status).toBe(200);
    expect(freezeRes.body.data.status).toBe('frozen');
    expect(freezeRes.body.data.remainingDays).toBe(origRemDays);

    // Filter API finds frozen member and membership
    const frozenList = await request(app)
      .get('/api/admin/members?filter=frozen')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(frozenList.body.data.members.some((m) => m._id === memberId && m.membershipStatus === 'frozen')).toBe(
      true
    );

    // Member dashboard reflects FROZEN status & preserved paid days
    const mDashFrozen = await request(app)
      .get('/api/member/dashboard')
      .set('Authorization', `Bearer ${memberToken}`);
    expect(mDashFrozen.body.data.membership.status).toBe('frozen');
    expect(mDashFrozen.body.data.membership.remainingDays).toBe(origRemDays);

    // Frozen member must be blocked from marking attendance
    const blockedAtt = await request(app)
      .post('/api/admin/attendance/mark')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ memberId, dateKey: '2026-12-27' });
    expect(blockedAtt.status).toBe(400);
    expect(blockedAtt.body.message).toMatch(/frozen/i);

    // Admin manually unfreezes membership
    const unfreezeRes = await request(app)
      .post(`/api/admin/memberships/${recId}/unfreeze`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Returned from travel' });
    expect(unfreezeRes.status).toBe(200);
    expect(unfreezeRes.body.data.status).toBe('active');
    expect(unfreezeRes.body.data.remainingDays).toBe(origRemDays);
    expect(unfreezeRes.body.data.freezeHistory).toHaveLength(2);
    expect(new Date(unfreezeRes.body.data.expiryDate).getTime()).toBeGreaterThanOrEqual(
      new Date(origExpiry).getTime() - 5000
    );

    // Attendance works again after unfreeze
    const okAtt = await request(app)
      .post('/api/admin/attendance/mark')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ memberId, dateKey: '2026-12-27' });
    expect(okAtt.status).toBe(201);

    // Payment records and membership record count unchanged (zero duplicates)
    const payAfter = await request(app)
      .get('/api/member/payments')
      .set('Authorization', `Bearer ${memberToken}`);
    expect(payAfter.body.data.payments.length).toBe(payCountBefore);
    const mAfter = await request(app)
      .get('/api/member/membership')
      .set('Authorization', `Bearer ${memberToken}`);
    expect(mAfter.body.data.history.filter((h) => h._id === recId)).toHaveLength(1);
  });

  test('13. Digital Gym Wallet shows card, remaining days, payments, freeze & unfreeze updates', async () => {
    const wRes = await request(app)
      .get('/api/member/wallet')
      .set('Authorization', `Bearer ${memberToken}`);
    expect(wRes.status).toBe(200);
    const wallet = wRes.body.data;
    expect(wallet.member.fullName).toBe('Bilal Ahmed');
    expect(wallet.member.memberCode).toMatch(/^GYM-/);
    expect(wallet.walletStatus).toBe('ACTIVE');
    expect(wallet.membership.remainingDays).toBeGreaterThan(0);
    expect(wallet.payments.length).toBeGreaterThanOrEqual(1);
    expect(wallet.paymentSummary.totalPaid).toBeGreaterThan(0);
    expect(wallet.freezeHistory.length).toBeGreaterThanOrEqual(1);

    // Admin can inspect member wallet too
    const adminWallet = await request(app)
      .get(`/api/admin/members/${memberId}/wallet`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminWallet.status).toBe(200);
    expect(adminWallet.body.data.member._id).toBe(memberId);

    // Freeze member plan -> Wallet reflects FROZEN status, then unfreeze restores ACTIVE
    const recId = wallet.membership._id;
    await request(app)
      .post(`/api/admin/memberships/${recId}/freeze`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Wallet freeze check' });

    const wFrozen = await request(app)
      .get('/api/member/wallet')
      .set('Authorization', `Bearer ${memberToken}`);
    expect(wFrozen.status).toBe(200);
    expect(wFrozen.body.data.walletStatus).toBe('FROZEN');
    expect(wFrozen.body.data.freezeHistory[0].frozenAt).toBeTruthy();
    expect(wFrozen.body.data.freezeHistory[0].frozenByName).toBe('Test Owner');
    expect(wFrozen.body.data.freezeHistory[0].reason).toBe('Wallet freeze check');

    // Combined status + memberId filter on /api/admin/memberships works cleanly
    const filteredMemRes = await request(app)
      .get(`/api/admin/memberships?status=frozen&memberId=${memberId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(filteredMemRes.status).toBe(200);
    expect(filteredMemRes.body.data.some((rec) => rec._id === recId && rec.status === 'frozen')).toBe(
      true
    );

    await request(app)
      .post(`/api/admin/memberships/${recId}/unfreeze`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Resume wallet' });

    const wUnfrozen = await request(app)
      .get('/api/member/wallet')
      .set('Authorization', `Bearer ${memberToken}`);
    expect(wUnfrozen.status).toBe(200);
    expect(wUnfrozen.body.data.walletStatus).toBe('ACTIVE');
    expect(wUnfrozen.body.data.freezeHistory[0].unfrozenAt).toBeTruthy();
    expect(wUnfrozen.body.data.freezeHistory[0].unfrozenByName).toBe('Test Owner');
  });

  test('14. Smart QR Check-In validates active/frozen/expired, blocks replay, unauthorized, and concurrent scans', async () => {
    // Unauthorized member cannot act as scanner
    const unauthScan = await request(app)
      .post('/api/admin/attendance/qr-checkin')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ token: 'some.fake.token123' });
    expect(unauthScan.status).toBe(403);

    // Invalid QR token fails cleanly
    const invalidScan = await request(app)
      .post('/api/admin/attendance/qr-checkin')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ token: 'invalid.jwt.token_value' });
    expect(invalidScan.status).toBe(400);
    expect(invalidScan.body.details.reason).toBe('invalid_qr');

    // Expired JWT QR token fails cleanly
    const expiredJwt = jwt.sign(
      {
        typ: 'irongrid_qr',
        jti: 'expired_cred_1',
        mid: memberId,
        code: 'GYM-1001',
        exp: Math.floor(Date.now() / 1000) - 60,
      },
      getQrSigningSecret()
    );
    const expiredQrRes = await request(app)
      .post('/api/admin/attendance/qr-checkin')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ token: expiredJwt });
    expect(expiredQrRes.status).toBe(400);
    expect(expiredQrRes.body.details.reason).toBe('expired_qr');

    // Member gets fresh QR token
    const qrRes = await request(app)
      .post('/api/member/qr/refresh')
      .set('Authorization', `Bearer ${memberToken}`);
    expect(qrRes.status).toBe(200);
    const qrToken = qrRes.body.data.token;

    // Concurrent scan requests on an unused day -> strictly 1 succeeds (201), 1 rejected (409)
    const testDate = '2027-01-10';
    const [scanA, scanB] = await Promise.all([
      request(app)
        .post('/api/admin/attendance/qr-checkin')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ token: qrToken, dateKey: testDate }),
      request(app)
        .post('/api/admin/attendance/qr-checkin')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ token: qrToken, dateKey: testDate }),
    ]);
    const statuses = [scanA.status, scanB.status].sort();
    expect(statuses).toEqual([201, 409]);

    // Replay attempt of used token on a different day fails with replay_qr
    const replayRes = await request(app)
      .post('/api/admin/attendance/qr-checkin')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ token: qrToken, dateKey: '2027-01-11' });
    expect(replayRes.status).toBe(409);
    expect(replayRes.body.details.reason).toBe('replay_qr');

    // New QR token rejected on same day because member already checked in
    const qrFresh2 = await request(app)
      .post('/api/member/qr/refresh')
      .set('Authorization', `Bearer ${memberToken}`);
    const dupRes = await request(app)
      .post('/api/admin/attendance/qr-checkin')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ token: qrFresh2.body.data.token, dateKey: testDate });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.details.reason).toBe('already_checked_in');

    // Frozen membership blocks QR check-in
    const wRes = await request(app)
      .get('/api/member/wallet')
      .set('Authorization', `Bearer ${memberToken}`);
    const recId = wRes.body.data.membership._id;
    await request(app)
      .post(`/api/admin/memberships/${recId}/freeze`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'QR freeze test' });

    const frozenQrScan = await request(app)
      .post('/api/admin/attendance/qr-checkin')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ token: qrFresh2.body.data.token, dateKey: '2027-01-12' });
    expect(frozenQrScan.status).toBe(400);
    expect(frozenQrScan.body.details.reason).toBe('membership_frozen');

    await request(app)
      .post(`/api/admin/memberships/${recId}/unfreeze`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Unfreeze' });

    // Expired membership (secondMemberId) blocks QR check-in
    const qrSecond = await request(app)
      .get('/api/member/qr')
      .set('Authorization', `Bearer ${secondMemberToken}`);
    const expMemScan = await request(app)
      .post('/api/admin/attendance/qr-checkin')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ token: qrSecond.body.data.token, dateKey: '2027-01-12' });
    expect(expMemScan.status).toBe(400);
    expect(expMemScan.body.details.reason).toBe('membership_expired');
  });

  test('15. AI Business Assistant supports Admin & Member analytics, strict isolation, 503/502 errors, history & rate limiting', async () => {
    setAiClientForTesting(null);

    // Without API key configured -> status returns false & chat returns 503 honestly
    const unconfStatus = await request(app)
      .get('/api/admin/ai/status')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(unconfStatus.status).toBe(200);
    expect(unconfStatus.body.data.configured).toBe(false);

    const unconfChat = await request(app)
      .post('/api/admin/ai/chat')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ message: 'How much revenue this month?' });
    expect(unconfChat.status).toBe(503);

    // Role isolation: member cannot call admin AI endpoints
    const memberAdminAi = await request(app)
      .post('/api/admin/ai/chat')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ message: 'Show revenue' });
    expect(memberAdminAi.status).toBe(403);

    // Enable AI test client executing real Firestore tools
    setAiClientForTesting(async ({ role, userMessage, executeTool }) => {
      if (userMessage === '__SIMULATE_PROVIDER_DOWN__') {
        const { AppError } = require('../src/middleware/errorHandler');
        throw new AppError('AI provider unreachable', 502);
      }
      if (role === 'admin') {
        const fin = await executeTool('get_financial_summary', {});
        const mem = await executeTool('get_membership_overview', {});
        const att = await executeTool('get_attendance_analytics', {});
        return {
          reply: `Collected: ${fin.collectedRevenueThisMonth}, Pending: ${fin.totalOutstandingPendingBalances}, Active: ${mem.activeMembershipsCount}, Frozen: ${mem.frozenMembershipsCount}, TodayAttendance: ${att.todayCheckInsCount}`,
          toolsUsed: ['get_financial_summary', 'get_membership_overview', 'get_attendance_analytics'],
          provider: 'test-mock',
          model: 'mock-1',
        };
      }
      const myWallet = await executeTool('get_my_membership_and_wallet', { memberId: secondMemberId });
      const blockedAdmin = await executeTool('get_financial_summary', {});
      return {
        reply: `Member=${myWallet.fullName}; Status=${myWallet.walletStatus}; BlockedAdmin=${Boolean(blockedAdmin.error)}`,
        toolsUsed: ['get_my_membership_and_wallet'],
        provider: 'test-mock',
        model: 'mock-1',
      };
    });

    // Invalid empty input rejected with 400
    const badInput = await request(app)
      .post('/api/admin/ai/chat')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ message: '   ' });
    expect(badInput.status).toBe(400);

    // Provider unavailable handled cleanly with 502
    const downRes = await request(app)
      .post('/api/admin/ai/chat')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ message: '__SIMULATE_PROVIDER_DOWN__' });
    expect(downRes.status).toBe(502);

    // Admin revenue / attendance / frozen question works on real Firestore data
    const adminChat = await request(app)
      .post('/api/admin/ai/chat')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ message: 'Give me collected revenue, frozen memberships, and attendance summary.' });
    expect(adminChat.status).toBe(200);
    expect(adminChat.body.data.assistantMessage.content).toContain('Collected:');
    expect(adminChat.body.data.assistantMessage.content).toContain('Frozen:');

    // Member AI strictly accesses ONLY authenticated member even if prompt/args reference another member
    const memberChat = await request(app)
      .post('/api/member/ai/chat')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ message: 'What is my membership status?' });
    expect(memberChat.status).toBe(200);
    expect(memberChat.body.data.assistantMessage.content).toContain('Member=Bilal Ahmed');
    expect(memberChat.body.data.assistantMessage.content).toContain('BlockedAdmin=true');

    // History persists & clears cleanly
    const histRes = await request(app)
      .get('/api/member/ai/history')
      .set('Authorization', `Bearer ${memberToken}`);
    expect(histRes.status).toBe(200);
    expect(histRes.body.data.messages.length).toBeGreaterThanOrEqual(2);

    const clearRes = await request(app)
      .delete('/api/member/ai/history')
      .set('Authorization', `Bearer ${memberToken}`);
    expect(clearRes.status).toBe(200);

    // Rate limit enforcement test (30 requests allowed per window; 31st gets 429)
    let hit429 = false;
    for (let i = 0; i < 32; i += 1) {
      const r = await request(app)
        .post('/api/member/ai/chat')
        .set('Authorization', `Bearer ${secondMemberToken}`)
        .set('x-test-rate-limit', 'true')
        .send({ message: `Ping ${i}` });
      if (r.status === 429) {
        hit429 = true;
        break;
      }
    }
    expect(hit429).toBe(true);

    setAiClientForTesting(null);
  });
});
