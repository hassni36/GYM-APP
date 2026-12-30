const crypto = require('crypto');
const { env, isWhatsAppConfigured } = require('../config/env');
const {
  COLLECTIONS,
  col,
  getById,
  getByIds,
  createDoc,
  updateDoc,
  serializeDoc,
  toDate,
} = require('../db/firestoreRepo');
const { getMemberPaymentSummaryMap } = require('./paymentService');
const { normalizePhoneForWhatsApp } = require('../utils/helpers');

function renderMessageTemplate(bodyText, vars) {
  let rendered = String(bodyText || '');
  const replacements = {
    name: vars.name || 'Member',
    amount: vars.amount ?? '0',
    remaining_amount: vars.remaining_amount ?? '0',
    expiry_date: vars.expiry_date || 'N/A',
    gym_name: vars.gym_name || 'Our Gym',
    custom_message: vars.custom_message || '',
  };

  for (const [key, val] of Object.entries(replacements)) {
    const regex = new RegExp(`{{\\s*${key}\\s*}}`, 'g');
    rendered = rendered.replace(regex, String(val));
  }
  return rendered;
}

function buildClickToChatUrl(phone, message) {
  const normalized = normalizePhoneForWhatsApp(phone);
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
}

async function sendViaCloudApi({ toPhone, renderedMessage, templateDoc, templateParams }) {
  const url = `https://graph.facebook.com/${env.whatsapp.apiVersion}/${env.whatsapp.phoneNumberId}/messages`;

  let payload;
  if (templateDoc && templateDoc.isApprovedMetaTemplate && templateDoc.metaTemplateName) {
    payload = {
      messaging_product: 'whatsapp',
      to: toPhone,
      type: 'template',
      template: {
        name: templateDoc.metaTemplateName,
        language: { code: templateDoc.languageCode || 'en_US' },
        components: templateParams?.length
          ? [
            {
              type: 'body',
              parameters: templateParams.map((val) => ({ type: 'text', text: String(val) })),
            },
          ]
          : [],
      },
    };
  } else {
    payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: toPhone,
      type: 'text',
      text: {
        preview_url: false,
        body: renderedMessage,
      },
    };
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.whatsapp.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const data = await response.json();
  if (!response.ok) {
    const errMsg = data?.error?.message || `WhatsApp API error (${response.status})`;
    throw new Error(errMsg);
  }
  return data?.messages?.[0]?.id || '';
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function dispatchBulkWhatsApp({
  memberIds,
  templateKey = 'custom',
  customMessage = '',
  adminUserId = null,
  forceFallback = false,
}) {
  const settings = await getById(COLLECTIONS.SETTINGS, 'primary');
  const gymName = settings?.gymName || 'Fitness Freak';
  const cooldownMinutes = settings?.whatsappSettings?.cooldownMinutes || 10;
  const cooldownSince = new Date(Date.now() - cooldownMinutes * 60 * 1000);

  let templateDoc = null;
  if (templateKey && templateKey !== 'custom') {
    templateDoc = await getById(COLLECTIONS.WA_TEMPLATES, templateKey);
  }

  const memberMap = await getByIds(COLLECTIONS.MEMBERS, memberIds);
  const members = [...memberMap.values()];

  const membershipIds = members.map((m) => m.currentMembership).filter(Boolean);
  const membershipMap = await getByIds(COLLECTIONS.MEMBERSHIPS, membershipIds);
  const paymentMap = await getMemberPaymentSummaryMap(members.map((m) => m._id));

  const cloudEnabled = isWhatsAppConfigured() && !forceFallback;
  const batchId = `WA-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const results = [];

  for (let i = 0; i < members.length; i += 1) {
    const m = members[i];
    const targetPhoneRaw = m.whatsappNumber || m.phone;
    const normalizedPhone = normalizePhoneForWhatsApp(targetPhoneRaw);
    const paySummary = paymentMap.get(String(m._id)) || {
      totalFee: 0,
      totalPaid: 0,
      remainingBalance: 0,
      paymentStatus: 'paid',
    };

    const currentMembership = m.currentMembership ? membershipMap.get(String(m.currentMembership)) : null;
    const expiryStr = currentMembership?.expiryDate
      ? new Date(currentMembership.expiryDate).toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      })
      : 'N/A';

    const templateVars = {
      name: m.fullName,
      amount: paySummary.totalFee || currentMembership?.price || 0,
      remaining_amount: paySummary.remainingBalance || 0,
      expiry_date: expiryStr,
      gym_name: gymName,
      custom_message: customMessage,
    };

    const rawBody = templateDoc
      ? templateDoc.bodyText
      : customMessage || `Assalam-o-Alaikum {{name}},\n\nMessage from {{gym_name}}.`;
    const renderedMessage = renderMessageTemplate(rawBody, templateVars);

    const msgHash = crypto
      .createHash('sha256')
      .update(`${m._id}:${templateKey}:${renderedMessage}`)
      .digest('hex')
      .slice(0, 16);

    if (!m.whatsappConsent) {
      const log = await createDoc(COLLECTIONS.WA_LOGS, {
        batchId,
        dedupeKey: msgHash,
        member: m._id,
        memberName: m.fullName,
        memberCode: m.memberCode,
        recipientPhone: normalizedPhone || targetPhoneRaw || '',
        templateKey,
        renderedMessage,
        mode: cloudEnabled ? 'cloud_api' : 'click_to_chat',
        metaMessageId: '',
        status: 'failed',
        errorMessage: 'Member has not consented to WhatsApp communication',
        consentVerified: false,
        sentBy: adminUserId ? String(adminUserId) : null,
        statusHistory: [{ status: 'failed', timestamp: new Date(), detail: 'Consent not granted' }],
      });
      results.push({
        memberId: m._id,
        memberName: m.fullName,
        status: 'failed',
        reason: log.errorMessage,
        logId: log._id,
      });
      continue;
    }

    if (!normalizedPhone) {
      const log = await createDoc(COLLECTIONS.WA_LOGS, {
        batchId,
        dedupeKey: msgHash,
        member: m._id,
        memberName: m.fullName,
        memberCode: m.memberCode,
        recipientPhone: '',
        templateKey,
        renderedMessage,
        mode: cloudEnabled ? 'cloud_api' : 'click_to_chat',
        metaMessageId: '',
        status: 'failed',
        errorMessage: 'No valid WhatsApp number on file',
        consentVerified: true,
        sentBy: adminUserId ? String(adminUserId) : null,
        statusHistory: [{ status: 'failed', timestamp: new Date(), detail: 'Missing phone number' }],
      });
      results.push({
        memberId: m._id,
        memberName: m.fullName,
        status: 'failed',
        reason: log.errorMessage,
        logId: log._id,
      });
      continue;
    }

    // Accidental duplicate guard within cooldown window
    const dupSnap = await col(COLLECTIONS.WA_LOGS).where('dedupeKey', '==', msgHash).get();
    const recentDuplicate = dupSnap.docs
      .map(serializeDoc)
      .find(
        (l) =>
          ['sent', 'delivered', 'read'].includes(l.status) &&
          toDate(l.createdAt) >= cooldownSince
      );

    if (recentDuplicate) {
      results.push({
        memberId: m._id,
        memberName: m.fullName,
        status: 'skipped_duplicate',
        reason: `Identical message already sent within last ${cooldownMinutes} minutes`,
        logId: recentDuplicate._id,
      });
      continue;
    }

    if (!cloudEnabled) {
      const clickToChatUrl = buildClickToChatUrl(normalizedPhone, renderedMessage);
      // IMPORTANT: Never falsely mark Click-to-Chat as 'sent'
      const log = await createDoc(COLLECTIONS.WA_LOGS, {
        batchId,
        dedupeKey: msgHash,
        member: m._id,
        memberName: m.fullName,
        memberCode: m.memberCode,
        recipientPhone: normalizedPhone,
        templateKey,
        renderedMessage,
        mode: 'click_to_chat',
        metaMessageId: '',
        status: 'opened_fallback',
        errorMessage: '',
        consentVerified: true,
        sentBy: adminUserId ? String(adminUserId) : null,
        statusHistory: [
          {
            status: 'opened_fallback',
            timestamp: new Date(),
            detail:
              'WhatsApp Cloud API not configured; generated Click-to-Chat URL (requires manual tap to send)',
          },
        ],
      });
      results.push({
        memberId: m._id,
        memberName: m.fullName,
        memberCode: m.memberCode,
        phone: normalizedPhone,
        status: 'opened_fallback',
        mode: 'click_to_chat',
        renderedMessage,
        clickToChatUrl,
        logId: log._id,
      });
      continue;
    }

    if (i > 0 && env.whatsapp.rateLimitMs > 0) {
      await delay(env.whatsapp.rateLimitMs);
    }

    try {
      const templateParams = templateDoc?.variables?.map((v) => templateVars[v] ?? '') || [];
      const metaMessageId = await sendViaCloudApi({
        toPhone: normalizedPhone,
        renderedMessage,
        templateDoc,
        templateParams,
      });
      const log = await createDoc(COLLECTIONS.WA_LOGS, {
        batchId,
        dedupeKey: msgHash,
        member: m._id,
        memberName: m.fullName,
        memberCode: m.memberCode,
        recipientPhone: normalizedPhone,
        templateKey,
        renderedMessage,
        mode: 'cloud_api',
        metaMessageId,
        status: 'sent',
        errorMessage: '',
        consentVerified: true,
        sentBy: adminUserId ? String(adminUserId) : null,
        statusHistory: [
          { status: 'sent', timestamp: new Date(), detail: `Dispatched via Cloud API (${metaMessageId})` },
        ],
      });
      results.push({
        memberId: m._id,
        memberName: m.fullName,
        status: 'sent',
        mode: 'cloud_api',
        metaMessageId,
        logId: log._id,
      });
    } catch (err) {
      const log = await createDoc(COLLECTIONS.WA_LOGS, {
        batchId,
        dedupeKey: msgHash,
        member: m._id,
        memberName: m.fullName,
        memberCode: m.memberCode,
        recipientPhone: normalizedPhone,
        templateKey,
        renderedMessage,
        mode: 'cloud_api',
        metaMessageId: '',
        status: 'failed',
        errorMessage: err.message,
        consentVerified: true,
        sentBy: adminUserId ? String(adminUserId) : null,
        statusHistory: [{ status: 'failed', timestamp: new Date(), detail: err.message }],
      });
      results.push({
        memberId: m._id,
        memberName: m.fullName,
        status: 'failed',
        mode: 'cloud_api',
        reason: err.message,
        logId: log._id,
      });
    }
  }

  return {
    batchId,
    cloudApiConfigured: isWhatsAppConfigured(),
    mode: cloudEnabled ? 'cloud_api' : 'click_to_chat',
    totalRequested: memberIds.length,
    results,
  };
}

async function processWebhookStatuses(payload) {
  const entries = Array.isArray(payload?.entry) ? payload.entry : [];
  let updatedCount = 0;

  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      const statuses = Array.isArray(change?.value?.statuses) ? change.value.statuses : [];
      for (const st of statuses) {
        const metaMessageId = st.id;
        const nextStatus = st.status;
        if (!metaMessageId || !['sent', 'delivered', 'read', 'failed'].includes(nextStatus)) {
          continue;
        }
        const snap = await col(COLLECTIONS.WA_LOGS)
          .where('metaMessageId', '==', metaMessageId)
          .limit(1)
          .get();
        if (snap.empty) continue;

        const doc = snap.docs[0];
        const current = doc.data();
        const errDetail = st.errors?.[0]?.message || st.errors?.[0]?.title || '';
        const history = [
          ...(current.statusHistory || []),
          {
            status: nextStatus,
            timestamp: st.timestamp ? new Date(Number(st.timestamp) * 1000) : new Date(),
            detail: errDetail || `Webhook status update: ${nextStatus}`,
          },
        ];

        await updateDoc(COLLECTIONS.WA_LOGS, doc.id, {
          status: nextStatus,
          ...(errDetail ? { errorMessage: errDetail } : {}),
          statusHistory: history,
        });
        updatedCount += 1;
      }
    }
  }
  return updatedCount;
}

module.exports = {
  renderMessageTemplate,
  buildClickToChatUrl,
  dispatchBulkWhatsApp,
  processWebhookStatuses,
};
