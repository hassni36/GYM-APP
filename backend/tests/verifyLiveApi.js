/**
 * Live Production API End-to-End Verification Script
 * Usage:
 *   LIVE_API_URL=https://your-live-domain/api ADMIN_EMAIL=... ADMIN_PASSWORD=... node tests/verifyLiveApi.js
 */
const assert = require('assert');

const BASE_URL = (process.env.LIVE_API_URL || '').replace(/\/$/, '');
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || '';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';

if (!BASE_URL || !ADMIN_EMAIL || !ADMIN_PASSWORD) {
  console.error('Usage: LIVE_API_URL=... ADMIN_EMAIL=... ADMIN_PASSWORD=... node tests/verifyLiveApi.js');
  process.exit(1);
}

async function apiFetch(path, { method = 'GET', token = null, body = null } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json };
}

async function run() {
  console.log(`Verifying live API at: ${BASE_URL}`);

  // 1. Health check
  const health = await apiFetch('/health');
  assert.strictEqual(health.status, 200, `Health failed: ${JSON.stringify(health)}`);
  assert.strictEqual(health.json.database, 'Firebase Cloud Firestore');
  assert.strictEqual(health.json.firestoreConnected, true, 'Firestore is not connected!');
  console.log('✓ 1. /health -> Firebase Cloud Firestore connected');

  // 2. Public config
  const pub = await apiFetch('/auth/public-config');
  assert.strictEqual(pub.status, 200);
  console.log(`✓ 2. /auth/public-config -> Gym: ${pub.json.data.gymName}`);

  // 3. Admin login
  const login = await apiFetch('/auth/login', {
    method: 'POST',
    body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
  });
  assert.strictEqual(login.status, 200, `Admin login failed: ${JSON.stringify(login.json)}`);
  const adminToken = login.json.data.token;
  assert(adminToken, 'Missing admin JWT');
  console.log('✓ 3. Admin authentication succeeded');

  // 4. Admin Dashboard
  const dash = await apiFetch('/admin/dashboard', { token: adminToken });
  assert.strictEqual(dash.status, 200);
  console.log(`✓ 4. Admin dashboard loaded (totalMembers=${dash.json.data.stats.totalMembers})`);

  // 5. Packages
  const pkgs = await apiFetch('/admin/memberships/packages', { token: adminToken });
  assert.strictEqual(pkgs.status, 200);
  assert(pkgs.json.data.length >= 1, 'Expected seeded packages');
  const pkgId = pkgs.json.data[0]._id;
  console.log(`✓ 5. Membership packages loaded (${pkgs.json.data.length} packages)`);

  // 6. Create temporary verification member
  const testEmail = `verify_${Date.now()}@irongridtest.com`;
  const testPass = 'VerifyPass@123';
  const createdMember = await apiFetch('/admin/members', {
    method: 'POST',
    token: adminToken,
    body: {
      fullName: 'Live Smoke Verification Member',
      email: testEmail,
      phone: '+923000009999',
      password: testPass,
      packageId: pkgId,
      paidAmount: 1000,
    },
  });
  assert.strictEqual(createdMember.status, 201, `Create member failed: ${JSON.stringify(createdMember.json)}`);
  const memberId = createdMember.json.data._id;
  console.log(`✓ 6. Created member ${createdMember.json.data.memberCode} + linked membership`);

  let workoutId = null;
  try {
    // 7. Payment record
    const pay = await apiFetch('/admin/payments', {
      method: 'POST',
      token: adminToken,
      body: {
        memberId,
        totalAmount: 2000,
        paidAmount: 2000,
        method: 'cash',
        notes: 'Live API smoke test',
      },
    });
    assert.strictEqual(pay.status, 201);
    console.log('✓ 7. Payment recorded in Firestore');

    // 8. Attendance mark + duplicate guard
    const todayKey = new Date().toISOString().slice(0, 10);
    const att1 = await apiFetch('/admin/attendance/mark', {
      method: 'POST',
      token: adminToken,
      body: { memberId, dateKey: todayKey },
    });
    assert.strictEqual(att1.status, 201);
    const att2 = await apiFetch('/admin/attendance/mark', {
      method: 'POST',
      token: adminToken,
      body: { memberId, dateKey: todayKey },
    });
    assert.strictEqual(att2.status, 409, 'Expected 409 duplicate attendance guard');
    console.log('✓ 8. Attendance marked & duplicate check-in blocked (409)');

    // 9. Workout plan create & assign
    const wp = await apiFetch('/admin/plans/workouts', {
      method: 'POST',
      token: adminToken,
      body: {
        title: 'Live Verification Workout',
        days: [{ dayName: 'Day 1', exercises: [{ name: 'Pushups', sets: 3, reps: '15' }] }],
        assignedMembers: [memberId],
      },
    });
    assert.strictEqual(wp.status, 201);
    workoutId = wp.json.data._id;
    console.log('✓ 9. Workout plan created & assigned');

    // 10. Member login & RBAC verification
    const mLogin = await apiFetch('/auth/login', {
      method: 'POST',
      body: { email: testEmail, password: testPass },
    });
    assert.strictEqual(mLogin.status, 200);
    const memberToken = mLogin.json.data.token;

    const mDash = await apiFetch('/member/dashboard', { token: memberToken });
    assert.strictEqual(mDash.status, 200);
    assert.strictEqual(mDash.json.data.workoutPlansCount, 1);

    const forbidden = await apiFetch('/admin/members', { token: memberToken });
    assert.strictEqual(forbidden.status, 403);
    console.log('✓ 10. Member login, member dashboard, and RBAC 403 isolation verified');
  } finally {
    if (workoutId) {
      await apiFetch(`/admin/plans/workouts/${workoutId}`, { method: 'DELETE', token: adminToken });
    }
    await apiFetch(`/admin/members/${memberId}?hard=true`, { method: 'DELETE', token: adminToken });
    console.log('✓ Cleanup complete: temporary verification records removed.');
  }

  console.log('\nALL LIVE PRODUCTION API CHECKS PASSED!');
}

run().catch((err) => {
  console.error('LIVE VERIFICATION FAILED:', err);
  process.exit(1);
});
