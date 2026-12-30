const {
  env,
  isAiConfigured,
  getActiveAiProviderInfo,
} = require('../config/env');
const {
  COLLECTIONS,
  listAll,
  getById,
  getByIds,
  createDoc,
  batchDeleteByQuery,
  toDate,
} = require('../db/firestoreRepo');
const { AppError } = require('../middleware/errorHandler');
const { formatDateKey, recordAudit } = require('../utils/helpers');
const {
  syncExpiredMemberships,
  computeMembershipRemainingDays,
  getEffectiveMembershipStatus,
} = require('./membershipService');
const { getMemberWalletData } = require('./walletService');
const { ensureSystemDefaults } = require('../utils/seedDefaults');

let testAiClient = null;

function setAiClientForTesting(fn) {
  testAiClient = typeof fn === 'function' ? fn : null;
}

function getAiStatus() {
  if (testAiClient && process.env.NODE_ENV === 'test') {
    return { configured: true, provider: 'test-mock', model: 'mock-model', mode: 'read_only' };
  }
  return {
    ...getActiveAiProviderInfo(),
    mode: 'read_only',
  };
}

function startOfMonth(date = new Date()) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1, 0, 0, 0, 0));
}

function startOfPreviousMonth(date = new Date()) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, 1, 0, 0, 0, 0));
}

// ------------------------- ADMIN READ-ONLY TOOLS -------------------------

async function toolAdminMembershipOverview() {
  await syncExpiredMemberships();
  const now = new Date();
  const in7Days = new Date(now.getTime() + 7 * 86400000);
  const in30Days = new Date(now.getTime() + 30 * 86400000);

  const [members, memberships, renewals] = await Promise.all([
    listAll(COLLECTIONS.MEMBERS),
    listAll(COLLECTIONS.MEMBERSHIPS),
    listAll(COLLECTIONS.RENEWAL_REQUESTS, [['status', '==', 'pending']]),
  ]);

  const memById = new Map(memberships.map((m) => [String(m._id), m]));
  let activeCount = 0;
  let frozenCount = 0;
  let expiredCount = 0;
  let noMembershipCount = 0;

  const expiringSoon7Days = [];
  const expiringSoon30Days = [];
  const frozenMembers = [];

  for (const m of members) {
    if (m.status !== 'active' && !m.currentMembership) continue;
    const cm = m.currentMembership ? memById.get(String(m.currentMembership)) : null;
    if (!cm) {
      noMembershipCount += 1;
      continue;
    }
    const eff = getEffectiveMembershipStatus(cm, now);
    const remDays = computeMembershipRemainingDays(cm, now);
    if (eff === 'frozen') {
      frozenCount += 1;
      frozenMembers.push({
        memberCode: m.memberCode,
        fullName: m.fullName,
        packageName: cm.packageName,
        preservedDays: remDays,
        frozenAt: cm.frozenAt ? toDate(cm.frozenAt)?.toISOString() : null,
        freezeReason: cm.freezeReason || '',
      });
    } else if (eff === 'active') {
      activeCount += 1;
      const exp = toDate(cm.expiryDate);
      if (exp && exp <= in30Days) {
        const item = {
          memberCode: m.memberCode,
          fullName: m.fullName,
          packageName: cm.packageName,
          expiryDate: exp.toISOString(),
          remainingDays: remDays,
        };
        expiringSoon30Days.push(item);
        if (exp <= in7Days) expiringSoon7Days.push(item);
      }
    } else {
      expiredCount += 1;
    }
  }

  expiringSoon7Days.sort((a, b) => a.remainingDays - b.remainingDays);
  expiringSoon30Days.sort((a, b) => a.remainingDays - b.remainingDays);

  return {
    totalMembers: members.length,
    activeMembersProfileCount: members.filter((m) => m.status === 'active').length,
    activeMembershipsCount: activeCount,
    frozenMembershipsCount: frozenCount,
    expiredMembershipsCount: expiredCount,
    noMembershipCount,
    pendingRenewalRequestsCount: renewals.filter((r) => r.requestType === 'renewal').length,
    pendingPaymentConfirmationsCount: renewals.filter((r) => r.requestType === 'payment_confirmation').length,
    expiringWithin7Days: expiringSoon7Days.slice(0, 25),
    expiringWithin30DaysCount: expiringSoon30Days.length,
    expiringWithin30Days: expiringSoon30Days.slice(0, 25),
    frozenMembers: frozenMembers.slice(0, 25),
  };
}

async function toolAdminFinancialSummary() {
  const now = new Date();
  const curMonthStart = startOfMonth(now);
  const prevMonthStart = startOfPreviousMonth(now);

  const [payments, members] = await Promise.all([
    listAll(COLLECTIONS.PAYMENTS),
    listAll(COLLECTIONS.MEMBERS),
  ]);
  const memberMap = new Map(members.map((m) => [String(m._id), m]));

  let collectedThisMonth = 0;
  let collectedLastMonth = 0;
  let totalCollectedAllTime = 0;
  let totalOutstandingPending = 0;
  const collectedByMethod = { cash: 0, bank_transfer: 0, other: 0 };
  const memberPendingMap = new Map();

  for (const p of payments) {
    const paid = Math.max(0, Number(p.paidAmount || 0));
    const rem = Math.max(0, Number(p.remainingAmount || 0));
    const pDate = toDate(p.paymentDate || p.createdAt);

    // Strictly count collected cash/transfer amounts (never unpaid invoices) as revenue
    if (paid > 0) {
      totalCollectedAllTime += paid;
      const methodKey = collectedByMethod[p.paymentMethod] !== undefined ? p.paymentMethod : 'other';
      collectedByMethod[methodKey] += paid;

      if (pDate && pDate >= curMonthStart) {
        collectedThisMonth += paid;
      } else if (pDate && pDate >= prevMonthStart && pDate < curMonthStart) {
        collectedLastMonth += paid;
      }
    }

    if (rem > 0 && p.status !== 'refunded') {
      totalOutstandingPending += rem;
      const mId = String(p.member || '');
      const m = memberMap.get(mId);
      const prev = memberPendingMap.get(mId) || {
        memberCode: m?.memberCode || 'N/A',
        fullName: m?.fullName || 'Member',
        outstandingAmount: 0,
        paidSoFar: 0,
      };
      prev.outstandingAmount += rem;
      prev.paidSoFar += paid;
      memberPendingMap.set(mId, prev);
    }
  }

  const monthDiff = collectedThisMonth - collectedLastMonth;
  const monthPct =
    collectedLastMonth > 0 ? Math.round((monthDiff / collectedLastMonth) * 1000) / 10 : null;

  const membersWithPendingPayments = Array.from(memberPendingMap.values())
    .sort((a, b) => b.outstandingAmount - a.outstandingAmount)
    .slice(0, 25);

  return {
    note: 'collectedRevenue reflects verified paidAmount only; outstandingPendingBalances reflects unpaid remainingAmount.',
    collectedRevenueThisMonth: collectedThisMonth,
    collectedRevenueLastMonth: collectedLastMonth,
    monthOverMonthDelta: monthDiff,
    monthOverMonthChangePercent: monthPct,
    totalCollectedRevenueAllTime: totalCollectedAllTime,
    collectedByMethod,
    totalOutstandingPendingBalances: totalOutstandingPending,
    membersWithPendingBalancesCount: memberPendingMap.size,
    membersWithPendingBalances: membersWithPendingPayments,
  };
}

async function toolAdminAttendanceAnalytics({ inactiveDaysThreshold = 7 } = {}) {
  const daysBack = Math.max(3, Math.min(60, Number(inactiveDaysThreshold) || 7));
  const now = new Date();
  const todayKey = formatDateKey(now);
  const monthPrefix = todayKey.slice(0, 7);
  const thirtyDaysAgoKey = formatDateKey(new Date(now.getTime() - 30 * 86400000));
  const thresholdKey = formatDateKey(new Date(now.getTime() - daysBack * 86400000));

  const [recentAttendance, members, memberships, scanLogs] = await Promise.all([
    listAll(COLLECTIONS.ATTENDANCE, [['dateKey', '>=', thirtyDaysAgoKey]], null, 3000),
    listAll(COLLECTIONS.MEMBERS, [['status', '==', 'active']]),
    listAll(COLLECTIONS.MEMBERSHIPS),
    listAll(COLLECTIONS.QR_SCAN_LOGS, [['dateKey', '==', todayKey]], null, 300),
  ]);

  const memById = new Map(memberships.map((m) => [String(m._id), m]));
  const memberById = new Map(members.map((m) => [String(m._id), m]));

  const todayRecords = recentAttendance.filter((a) => a.dateKey === todayKey);
  const todayQrCount = todayRecords.filter((a) => a.source === 'qr').length;
  const todayManualCount = todayRecords.length - todayQrCount;

  const dailyCounts = new Map();
  const latestVisitByMember = new Map();

  for (const a of recentAttendance) {
    const dk = String(a.dateKey || '');
    const cur = dailyCounts.get(dk) || { dateKey: dk, total: 0, qr: 0, manual: 0 };
    cur.total += 1;
    if (a.source === 'qr') cur.qr += 1;
    else cur.manual += 1;
    dailyCounts.set(dk, cur);

    const mId = String(a.member || '');
    const prevDate = latestVisitByMember.get(mId);
    if (!prevDate || dk > prevDate) {
      latestVisitByMember.set(mId, dk);
    }
  }

  const last7DaysTrend = [];
  for (let i = 6; i >= 0; i -= 1) {
    const k = formatDateKey(new Date(now.getTime() - i * 86400000));
    last7DaysTrend.push(dailyCounts.get(k) || { dateKey: k, total: 0, qr: 0, manual: 0 });
  }

  const inactiveActiveMembers = [];
  for (const m of members) {
    const cm = m.currentMembership ? memById.get(String(m.currentMembership)) : null;
    if (!cm || getEffectiveMembershipStatus(cm, now) !== 'active') continue;
    const lastVisit = latestVisitByMember.get(String(m._id)) || null;
    if (!lastVisit || lastVisit < thresholdKey) {
      inactiveActiveMembers.push({
        memberCode: m.memberCode,
        fullName: m.fullName,
        lastCheckInDate: lastVisit || 'No check-in in last 30 days',
        packageName: cm.packageName,
      });
    }
  }

  return {
    todayKey,
    todayCheckInsCount: todayRecords.length,
    todayQrCheckIns: todayQrCount,
    todayManualCheckIns: todayManualCount,
    todayRejectedQrScans: scanLogs.filter((l) => l.result === 'rejected').length,
    todayPresentMembers: todayRecords.slice(0, 30).map((r) => {
      const m = memberById.get(String(r.member));
      return {
        memberCode: m?.memberCode || '',
        fullName: m?.fullName || 'Member',
        source: r.source || 'manual',
      };
    }),
    monthCheckInsCount: recentAttendance.filter((a) => String(a.dateKey).startsWith(monthPrefix)).length,
    last7DaysTrend,
    inactiveDaysThreshold: daysBack,
    inactiveActiveMembersCount: inactiveActiveMembers.length,
    inactiveActiveMembers: inactiveActiveMembers.slice(0, 25),
  };
}

async function toolAdminGrowthAndRenewals() {
  const now = new Date();
  const curMonthStart = startOfMonth(now);
  const prevMonthStart = startOfPreviousMonth(now);

  const [members, memberships] = await Promise.all([
    listAll(COLLECTIONS.MEMBERS),
    listAll(COLLECTIONS.MEMBERSHIPS),
  ]);

  let newMembersThisMonth = 0;
  let newMembersLastMonth = 0;
  for (const m of members) {
    const joined = toDate(m.registrationDate || m.createdAt);
    if (!joined) continue;
    if (joined >= curMonthStart) newMembersThisMonth += 1;
    else if (joined >= prevMonthStart && joined < curMonthStart) newMembersLastMonth += 1;
  }

  // Group memberships per member to identify renewals vs initial assignments
  const countByMember = new Map();
  let membershipsStartedThisMonth = 0;
  let renewalsThisMonth = 0;
  for (const rec of memberships) {
    const k = String(rec.member);
    countByMember.set(k, (countByMember.get(k) || 0) + 1);
  }
  const sortedRecs = [...memberships].sort(
    (a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0)
  );
  const seenFirst = new Set();
  for (const rec of sortedRecs) {
    const mId = String(rec.member);
    const isRenewal = seenFirst.has(mId);
    seenFirst.add(mId);
    const dt = toDate(rec.createdAt || rec.startDate);
    if (dt && dt >= curMonthStart) {
      membershipsStartedThisMonth += 1;
      if (isRenewal) renewalsThisMonth += 1;
    }
  }

  return {
    newMembersThisMonth,
    newMembersLastMonth,
    membershipsStartedThisMonth,
    renewalsThisMonth,
    membersWithMultipleCycles: Array.from(countByMember.values()).filter((c) => c > 1).length,
  };
}

const ADMIN_TOOLS = [
  {
    name: 'get_membership_overview',
    description:
      'Get real-time gym membership counts (active, frozen, expired, pending renewals) plus members expiring within 7 or 30 days and frozen membership details.',
    parameters: { type: 'object', properties: {} },
    execute: toolAdminMembershipOverview,
  },
  {
    name: 'get_financial_summary',
    description:
      'Get verified collected revenue for this month vs last month (sum of paidAmount only), payment method breakdown, and separate outstanding unpaid/pending member balances.',
    parameters: { type: 'object', properties: {} },
    execute: toolAdminFinancialSummary,
  },
  {
    name: 'get_attendance_analytics',
    description:
      'Get today attendance (QR vs manual), monthly check-in count, 7-day daily trend, and active members who have not checked in recently.',
    parameters: {
      type: 'object',
      properties: {
        inactiveDaysThreshold: {
          type: 'number',
          description: 'Number of days without check-in to classify active members as inactive (default 7).',
        },
      },
    },
    execute: toolAdminAttendanceAnalytics,
  },
  {
    name: 'get_member_growth_and_renewals',
    description:
      'Get new member registrations this month vs last month and membership renewal counts for monthly performance reporting.',
    parameters: { type: 'object', properties: {} },
    execute: toolAdminGrowthAndRenewals,
  },
];

// ------------------------- MEMBER READ-ONLY SCOPED TOOLS -------------------------

async function toolMemberMembershipAndWallet(_args, scopedContext) {
  const wallet = await getMemberWalletData(scopedContext.memberId);
  return {
    memberCode: wallet.member.memberCode,
    fullName: wallet.member.fullName,
    walletStatus: wallet.walletStatus,
    currentMembership: wallet.membership,
    paymentSummary: wallet.paymentSummary,
    hasPendingRenewal: wallet.hasPendingRenewal,
    hasPendingPaymentConfirmation: wallet.hasPendingPaymentConfirmation,
    recentPayments: wallet.payments.slice(0, 10),
    freezeHistory: wallet.freezeHistory.slice(0, 10),
  };
}

async function toolMemberAttendanceSummary(_args, scopedContext) {
  const now = new Date();
  const todayKey = formatDateKey(now);
  const monthPrefix = todayKey.slice(0, 7);
  const sevenDaysAgoKey = formatDateKey(new Date(now.getTime() - 7 * 86400000));

  const records = await listAll(COLLECTIONS.ATTENDANCE, [
    ['member', '==', String(scopedContext.memberId)],
  ]);
  records.sort((a, b) => new Date(b.checkInTime || 0) - new Date(a.checkInTime || 0));

  return {
    todayKey,
    presentToday: records.some((r) => r.dateKey === todayKey),
    visitsThisMonth: records.filter((r) => String(r.dateKey || '').startsWith(monthPrefix)).length,
    visitsLast7Days: records.filter((r) => String(r.dateKey || '') >= sevenDaysAgoKey).length,
    totalVisits: records.length,
    recentAttendance: records.slice(0, 15).map((r) => ({
      dateKey: r.dateKey,
      source: r.source || 'manual',
      status: r.status || 'present',
      checkInTime: r.checkInTime,
    })),
  };
}

async function toolMemberWorkoutAndDietPlans(_args, scopedContext) {
  const member = await getById(COLLECTIONS.MEMBERS, scopedContext.memberId);
  if (!member) throw new AppError('Member record not found', 404);

  const [wMap, dMap] = await Promise.all([
    getByIds(COLLECTIONS.WORKOUT_PLANS, member.assignedWorkoutPlans || []),
    getByIds(COLLECTIONS.DIET_PLANS, member.assignedDietPlans || []),
  ]);

  const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const todayWeekday = weekdays[new Date().getUTCDay()];

  const workoutPlans = (member.assignedWorkoutPlans || [])
    .map((id) => wMap.get(String(id)))
    .filter(Boolean)
    .map((p) => {
      const days = Array.isArray(p.days) ? p.days : [];
      const matchedDay =
        days.find((d) => String(d.dayName || '').toLowerCase().includes(todayWeekday.toLowerCase())) ||
        days[0] ||
        null;
      return {
        title: p.title,
        goal: p.goal,
        difficulty: p.difficulty,
        daysPerWeek: p.daysPerWeek,
        notes: p.notes || '',
        todaySuggestedDay: matchedDay,
        days,
      };
    });

  const dietPlans = (member.assignedDietPlans || [])
    .map((id) => dMap.get(String(id)))
    .filter(Boolean)
    .map((p) => ({
      title: p.title,
      goal: p.goal,
      dailyCaloriesTarget: p.dailyCaloriesTarget,
      notes: p.notes || '',
      meals: Array.isArray(p.meals) ? p.meals : [],
    }));

  return {
    todayWeekday,
    workoutPlans,
    dietPlans,
  };
}

async function toolMemberGymContactAndPolicies() {
  const settings = await ensureSystemDefaults();
  return {
    gymName: settings.gymName,
    phone: settings.phone,
    whatsappNumber: settings.whatsappNumber,
    email: settings.email,
    address: settings.address,
    timings: settings.timings,
    currencySymbol: settings.currencySymbol,
    howToFreezeMembership:
      'Membership freezes are manually controlled by the gym admin so your remaining paid days stay preserved until manually unfrozen. Contact gym management via the WhatsApp button in More -> Gym WhatsApp.',
    howToRenewMembership:
      'Open the Fees & Plan tab in your app and submit a Membership Renewal Request, or message the gym on WhatsApp.',
  };
}

const MEMBER_TOOLS = [
  {
    name: 'get_my_membership_and_wallet',
    description:
      'Get ONLY the authenticated member own membership status (ACTIVE/FROZEN/EXPIRED/PENDING), expiry date, remaining paid days, freeze history, total paid, and pending balance.',
    parameters: { type: 'object', properties: {} },
    execute: toolMemberMembershipAndWallet,
  },
  {
    name: 'get_my_attendance_summary',
    description:
      'Get ONLY the authenticated member own gym check-in history, monthly visits, and whether they checked in today.',
    parameters: { type: 'object', properties: {} },
    execute: toolMemberAttendanceSummary,
  },
  {
    name: 'get_my_workout_and_diet_plans',
    description:
      'Get ONLY the authenticated member own assigned workout plans (including exercises & today schedule) and diet plans.',
    parameters: { type: 'object', properties: {} },
    execute: toolMemberWorkoutAndDietPlans,
  },
  {
    name: 'get_gym_contact_and_policies',
    description:
      'Get gym contact details, timings, WhatsApp number, and how the member can request a freeze or renewal.',
    parameters: { type: 'object', properties: {} },
    execute: toolMemberGymContactAndPolicies,
  },
];

// ------------------------- PROVIDER ADAPTERS -------------------------

function buildSystemInstruction(role, memberName = '') {
  if (role === 'admin') {
    return [
      'You are the Fitness Freak Gym Business Assistant for Gym Administrators.',
      'You operate strictly in READ-ONLY mode using the provided server-side tools backed by live Cloud Firestore records.',
      'RULES:',
      '1. Never invent, guess, or extrapolate member counts, financial totals, attendance dates, or member names. Always call the appropriate tool(s) first.',
      '2. Distinguish clearly between collected revenue (verified paidAmount) and outstanding/pending unpaid balances. Never add unpaid balances into collected revenue.',
      '3. If the user asks to perform a mutation (freeze, unfreeze, delete, modify payment/attendance/settings), explain politely that the AI Assistant is read-only and guide them to the corresponding Admin screen.',
      '4. Present numbers, currency, member IDs (GYM-XXXX), and actionable summaries cleanly and concisely.',
    ].join('\n');
  }

  return [
    `You are the Fitness Freak Personal Fitness & Membership Assistant for gym member ${memberName || 'the authenticated member'}.`,
    'You operate strictly in READ-ONLY mode and can ONLY access this single member’s own records via the provided scoped tools.',
    'STRICT PRIVACY & SAFETY RULES:',
    '1. Never reveal, estimate, or discuss any other member’s profile, attendance, workouts, or payments, and never disclose gym-wide revenue or admin analytics.',
    '2. If the user asks about another member or overall gym revenue/reports, politely refuse due to privacy and offer to help with their own membership, attendance, workout, or diet.',
    '3. Never fabricate membership dates, remaining days, exercises, or meals. Always call your tools to check actual records.',
    '4. You may provide helpful general fitness, exercise form, hydration, and nutrition guidance, tailored safely to their assigned plans when relevant.',
    '5. You cannot directly freeze/unfreeze memberships or modify payments; explain the in-app or WhatsApp process instead.',
  ].join('\n');
}

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const FREE_TIER_GEMINI_FALLBACKS = [
  'gemini-3.5-flash-lite',
  'gemini-2.5-flash-lite',
  'gemini-3-flash-preview',
];

function isGeminiModelUnavailableError(status, json) {
  if (status === 404) return true;
  const msg = String(json?.error?.message || '').toLowerCase();
  return (
    msg.includes('no longer available') ||
    msg.includes('not found') ||
    msg.includes('not supported') ||
    msg.includes('deprecated') ||
    msg.includes('is not available')
  );
}

async function probeGeminiModels() {
  const apiKey = env.ai.geminiApiKey;
  if (!apiKey) {
    return { checked: false, reason: 'GEMINI_API_KEY not configured' };
  }
  const configuredModel = env.ai.geminiModel || DEFAULT_GEMINI_MODEL;
  try {
    const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=100', {
      headers: { 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(10000),
    });
    const json = await resp.json().catch(() => null);
    if (!resp.ok) {
      return {
        checked: true,
        ok: false,
        httpStatus: resp.status,
        error: json?.error?.message || 'Unable to list models',
      };
    }
    const availableGenerateModels = (json?.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => String(m.name || '').replace(/^models\//, ''));
    const flashCandidates = availableGenerateModels.filter((id) => id.includes('flash'));
    return {
      checked: true,
      ok: true,
      configuredModel,
      configuredModelListed: availableGenerateModels.includes(configuredModel),
      flashCandidates: flashCandidates.slice(0, 15),
    };
  } catch {
    return { checked: true, ok: false, error: 'Network timeout reaching Gemini API' };
  }
}

async function runGeminiConversationWithModel({
  apiKey,
  model,
  systemInstruction,
  historyMessages,
  userMessage,
  tools,
  toolExecutor,
}) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent`;

  const contents = historyMessages.map((m) => ({
    role: m.sender === 'assistant' ? 'model' : 'user',
    parts: [{ text: String(m.content || '') }],
  }));
  contents.push({ role: 'user', parts: [{ text: userMessage }] });

  const functionDeclarations = tools.map((t) => ({
    name: t.name,
    description: t.description,
    parameters: t.parameters,
  }));

  const toolsUsed = [];

  for (let round = 0; round < 5; round += 1) {
    let resp;
    try {
      resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents,
          ...(functionDeclarations.length > 0 ? { tools: [{ functionDeclarations }] } : {}),
          generationConfig: { temperature: 0.2, maxOutputTokens: 1024 },
        }),
        signal: AbortSignal.timeout(25000),
      });
    } catch {
      throw new AppError('AI provider is currently unreachable. Please try again later.', 502, {
        code: 'AI_PROVIDER_UNAVAILABLE',
      });
    }

    const json = await resp.json().catch(() => null);
    if (resp.status === 429) {
      throw new AppError(
        'Gemini free-tier rate limit or quota exceeded. Please wait a minute and try again.',
        429,
        { code: 'AI_QUOTA_EXCEEDED' }
      );
    }
    if (isGeminiModelUnavailableError(resp.status, json)) {
      throw new AppError(
        json?.error?.message || `Gemini model ${model} is unavailable for this project.`,
        503,
        { code: 'AI_MODEL_UNAVAILABLE', model }
      );
    }
    if (resp.status === 401 || resp.status === 403) {
      throw new AppError(
        'Gemini API key was rejected or lacks permission. Please verify GEMINI_API_KEY on the server.',
        503,
        { code: 'AI_NOT_AUTHORIZED' }
      );
    }
    if (!resp.ok || !json?.candidates?.length) {
      throw new AppError(
        json?.error?.message || 'AI provider returned an invalid response. Please try again.',
        502,
        { code: 'AI_PROVIDER_UNAVAILABLE' }
      );
    }

    const candidateContent = json.candidates[0]?.content;
    const parts = candidateContent?.parts || [];
    const fnCalls = parts.filter((p) => p.functionCall);

    if (fnCalls.length === 0) {
      const reply = parts
        .map((p) => p.text || '')
        .join('')
        .trim();
      return {
        reply: reply || 'I checked your records, but could not generate a summary. Please rephrase your question.',
        toolsUsed: Array.from(new Set(toolsUsed)),
        provider: 'gemini',
        model,
      };
    }

    contents.push(candidateContent);
    const fnResponseParts = [];
    for (const part of fnCalls) {
      const callName = part.functionCall.name;
      const callArgs = part.functionCall.args || {};
      toolsUsed.push(callName);
      const result = await toolExecutor(callName, callArgs);
      fnResponseParts.push({
        functionResponse: {
          name: callName,
          response: { result },
        },
      });
    }
    contents.push({ role: 'user', parts: fnResponseParts });
  }

  throw new AppError('AI reasoning exceeded tool round limit. Please ask a simpler question.', 502, {
    code: 'AI_PROVIDER_UNAVAILABLE',
  });
}

async function runGeminiConversation({ systemInstruction, historyMessages, userMessage, tools, toolExecutor }) {
  const apiKey = env.ai.geminiApiKey;
  const primaryModel = env.ai.geminiModel || DEFAULT_GEMINI_MODEL;
  const candidateModels = Array.from(new Set([primaryModel, ...FREE_TIER_GEMINI_FALLBACKS]));

  let lastModelError = null;
  for (const model of candidateModels) {
    try {
      return await runGeminiConversationWithModel({
        apiKey,
        model,
        systemInstruction,
        historyMessages,
        userMessage,
        tools,
        toolExecutor,
      });
    } catch (err) {
      if (err?.details?.code === 'AI_MODEL_UNAVAILABLE') {
        lastModelError = err;
        continue;
      }
      throw err;
    }
  }

  throw (
    lastModelError ||
    new AppError(
      'No supported Gemini Free Tier model is currently available for this project.',
      503,
      { code: 'AI_MODEL_UNAVAILABLE' }
    )
  );
}

async function runOpenAiCompatibleConversation({
  provider,
  systemInstruction,
  historyMessages,
  userMessage,
  tools,
  toolExecutor,
}) {
  const isGroq = provider === 'groq';
  const apiKey = isGroq ? env.ai.groqApiKey : env.ai.openaiApiKey;
  const baseUrl = (
    env.ai.openaiBaseUrl ||
    (isGroq ? 'https://api.groq.com/openai/v1' : 'https://api.openai.com/v1')
  ).replace(/\/+$/, '');
  const model = env.ai.openaiModel || (isGroq ? 'llama-3.3-70b-versatile' : 'gpt-4o-mini');

  const messages = [
    { role: 'system', content: systemInstruction },
    ...historyMessages.map((m) => ({
      role: m.sender === 'assistant' ? 'assistant' : 'user',
      content: String(m.content || ''),
    })),
    { role: 'user', content: userMessage },
  ];

  const toolDefs = tools.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));

  const toolsUsed = [];

  for (let round = 0; round < 5; round += 1) {
    let resp;
    try {
      resp = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages,
          tools: toolDefs,
          tool_choice: 'auto',
          temperature: 0.2,
          max_tokens: 1024,
        }),
        signal: AbortSignal.timeout(25000),
      });
    } catch {
      throw new AppError('AI provider is currently unreachable. Please try again later.', 502, {
        code: 'AI_PROVIDER_UNAVAILABLE',
      });
    }

    const json = await resp.json().catch(() => null);
    if (!resp.ok || !json?.choices?.length) {
      throw new AppError(
        json?.error?.message || 'AI provider returned an error. Please try again later.',
        502,
        { code: 'AI_PROVIDER_UNAVAILABLE' }
      );
    }

    const msg = json.choices[0].message;
    const toolCalls = msg?.tool_calls || [];

    if (toolCalls.length === 0) {
      return {
        reply:
          String(msg?.content || '').trim() ||
          'I retrieved the data, but no textual summary was returned.',
        toolsUsed: Array.from(new Set(toolsUsed)),
        provider,
        model,
      };
    }

    messages.push(msg);
    for (const tc of toolCalls) {
      const fnName = tc.function?.name;
      let fnArgs = {};
      try {
        fnArgs = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
      } catch {
        fnArgs = {};
      }
      toolsUsed.push(fnName);
      const result = await toolExecutor(fnName, fnArgs);
      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: JSON.stringify(result),
      });
    }
  }

  throw new AppError('AI reasoning exceeded tool round limit. Please narrow your question.', 502, {
    code: 'AI_PROVIDER_UNAVAILABLE',
  });
}

// ------------------------- CHAT ENTRYPOINT -------------------------

async function processAiChat({ req, role, message }) {
  const cleanMessage = String(message || '').trim();
  if (!cleanMessage) {
    throw new AppError('Message cannot be empty', 400);
  }

  const status = getAiStatus();
  if (!status.configured) {
    throw new AppError(
      'AI Assistant provider is not configured on the server. Set GEMINI_API_KEY, OPENAI_API_KEY, or GROQ_API_KEY in backend environment variables.',
      503,
      { code: 'AI_NOT_CONFIGURED' }
    );
  }

  const userId = String(req.user._id);
  const memberId = role === 'member' ? String(req.user.member || '') : null;
  if (role === 'member' && !memberId) {
    throw new AppError('No member profile linked to this account', 404);
  }

  const scopedContext = { userId, memberId };
  const allowedTools = role === 'admin' ? ADMIN_TOOLS : MEMBER_TOOLS;
  const toolMap = new Map(allowedTools.map((t) => [t.name, t]));

  // Strict server-side allowlisted tool executor prevents cross-role privilege escalation
  async function executeAllowedTool(toolName, args = {}) {
    const tool = toolMap.get(toolName);
    if (!tool) {
      return {
        error: `Access denied: tool "${toolName}" is not permitted for role "${role}".`,
      };
    }
    return tool.execute(args || {}, scopedContext);
  }

  // Load recent conversation context for continuity (single-field userId query avoids index blocks)
  const allUserHistory = await listAll(
    COLLECTIONS.AI_CONVERSATIONS,
    [['userId', '==', userId]],
    null,
    200
  );
  const existingHistory = allUserHistory.filter((m) => m.role === role);
  existingHistory.sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0));
  const recentHistory = existingHistory.slice(-8);

  const systemInstruction = buildSystemInstruction(role, req.user.name || '');

  let aiResult;
  if (testAiClient && process.env.NODE_ENV === 'test') {
    aiResult = await testAiClient({
      role,
      userMessage: cleanMessage,
      historyMessages: recentHistory,
      systemInstruction,
      tools: allowedTools.map((t) => t.name),
      executeTool: executeAllowedTool,
      scopedContext,
    });
  } else if (status.provider === 'gemini') {
    aiResult = await runGeminiConversation({
      systemInstruction,
      historyMessages: recentHistory,
      userMessage: cleanMessage,
      tools: allowedTools,
      toolExecutor: executeAllowedTool,
    });
  } else {
    aiResult = await runOpenAiCompatibleConversation({
      provider: status.provider,
      systemInstruction,
      historyMessages: recentHistory,
      userMessage: cleanMessage,
      tools: allowedTools,
      toolExecutor: executeAllowedTool,
    });
  }

  const now = new Date();
  const userMsgDoc = await createDoc(COLLECTIONS.AI_CONVERSATIONS, {
    userId,
    role,
    memberId,
    sender: 'user',
    content: cleanMessage,
    toolsUsed: [],
    provider: aiResult.provider || status.provider,
    model: aiResult.model || status.model,
    createdAt: now,
  });

  const assistantMsgDoc = await createDoc(COLLECTIONS.AI_CONVERSATIONS, {
    userId,
    role,
    memberId,
    sender: 'assistant',
    content: aiResult.reply,
    toolsUsed: aiResult.toolsUsed || [],
    provider: aiResult.provider || status.provider,
    model: aiResult.model || status.model,
    createdAt: new Date(now.getTime() + 1),
  });

  await recordAudit({
    req,
    action: `ai.${role}.chat`,
    entityType: 'AiConversation',
    entityId: assistantMsgDoc._id,
    summary: `AI ${role} query executed (${(aiResult.toolsUsed || []).join(', ') || 'direct'})`,
    metadata: {
      role,
      toolsUsed: aiResult.toolsUsed || [],
      provider: aiResult.provider || status.provider,
    },
  });

  return {
    userMessage: userMsgDoc,
    assistantMessage: assistantMsgDoc,
    provider: aiResult.provider || status.provider,
    model: aiResult.model || status.model,
  };
}

async function getAiConversationHistory({ userId, role, limit = 40 }) {
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 40));
  const allItems = await listAll(
    COLLECTIONS.AI_CONVERSATIONS,
    [['userId', '==', String(userId)]],
    null,
    300
  );
  const items = allItems.filter((m) => m.role === role);
  items.sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0));
  return items.slice(-safeLimit);
}

async function clearAiConversationHistory({ userId, role }) {
  const allItems = await listAll(COLLECTIONS.AI_CONVERSATIONS, [
    ['userId', '==', String(userId)],
  ]);
  const items = allItems.filter((m) => m.role === role);
  const { col } = require('../db/firestoreRepo');
  if (items.length > 0) {
    const db = require('../config/db').getDB();
    const batch = db.batch();
    for (const item of items) {
      batch.delete(col(COLLECTIONS.AI_CONVERSATIONS).doc(String(item._id)));
    }
    await batch.commit();
  }
  return { deletedCount: items.length };
}

module.exports = {
  getAiStatus,
  probeGeminiModels,
  processAiChat,
  getAiConversationHistory,
  clearAiConversationHistory,
  setAiClientForTesting,
  runGeminiConversation,
  toolAdminMembershipOverview,
  toolAdminFinancialSummary,
  toolAdminAttendanceAnalytics,
  toolAdminGrowthAndRenewals,
  toolMemberMembershipAndWallet,
  toolMemberAttendanceSummary,
  toolMemberWorkoutAndDietPlans,
};
