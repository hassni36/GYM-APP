const { env } = require('../config/env');
const {
  COLLECTIONS,
  col,
  getById,
  createDoc,
  updateDoc,
  serializeDoc,
} = require('../db/firestoreRepo');

async function sendExpoPushMessages(messages) {
  if (!messages || messages.length === 0) return [];
  const valid = messages.filter(
    (m) =>
      typeof m.to === 'string' &&
      (m.to.startsWith('ExponentPushToken[') || m.to.startsWith('ExpoPushToken['))
  );
  if (valid.length === 0) return [];

  const headers = {
    Accept: 'application/json',
    'Accept-encoding': 'gzip, deflate',
    'Content-Type': 'application/json',
  };
  if (env.expoAccessToken) {
    headers.Authorization = `Bearer ${env.expoAccessToken}`;
  }

  try {
    const response = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers,
      body: JSON.stringify(valid),
    });
    const data = await response.json();
    return Array.isArray(data?.data) ? data.data : [];
  } catch (_err) {
    return [];
  }
}

async function pruneInvalidPushTokens(invalidByUserMap) {
  for (const [userId, badTokens] of invalidByUserMap.entries()) {
    if (!badTokens.size) continue;
    try {
      const user = await getById(COLLECTIONS.USERS, userId);
      if (!user || !Array.isArray(user.pushTokens)) continue;
      const filtered = user.pushTokens.filter((t) => !badTokens.has(t));
      if (filtered.length !== user.pushTokens.length) {
        await updateDoc(COLLECTIONS.USERS, userId, { pushTokens: filtered });
      }
    } catch {
      // Non-fatal cleanup error
    }
  }
}

async function createAndDispatchNotifications({
  recipientUsers,
  title,
  body,
  category = 'announcement',
  createdBy = null,
  metadata = {},
  sendPush = true,
}) {
  if (!recipientUsers || recipientUsers.length === 0) return [];

  const created = [];
  for (const u of recipientUsers) {
    const doc = await createDoc(COLLECTIONS.NOTIFICATIONS, {
      recipientUser: String(u._id || u.id),
      recipientMember: u.member ? String(u.member) : null,
      title,
      body,
      category,
      isRead: false,
      readAt: null,
      pushSent: false,
      pushTicketId: '',
      pushError: '',
      createdBy: createdBy ? String(createdBy) : null,
      metadata,
    });
    created.push(doc);
  }

  if (sendPush) {
    const pushPayloads = [];
    const ticketUserIndex = [];
    recipientUsers.forEach((u, idx) => {
      const allowPush = u.pushEnabled !== false;
      if (allowPush && Array.isArray(u.pushTokens) && u.pushTokens.length > 0) {
        u.pushTokens.forEach((token) => {
          pushPayloads.push({
            to: token,
            sound: 'default',
            title,
            body,
            data: { category, notificationId: created[idx]._id, ...metadata },
          });
          ticketUserIndex.push({ idx, userId: String(u._id || u.id), token });
        });
      }
    });

    if (pushPayloads.length > 0) {
      const tickets = await sendExpoPushMessages(pushPayloads);
      const invalidByUser = new Map();

      for (let i = 0; i < tickets.length; i += 1) {
        const t = tickets[i];
        const refInfo = ticketUserIndex[i];
        const notif = refInfo ? created[refInfo.idx] : null;
        if (!notif || !t) continue;

        if (t.status === 'ok') {
          await updateDoc(COLLECTIONS.NOTIFICATIONS, notif._id, {
            pushSent: true,
            pushTicketId: t.id || '',
          });
        } else if (t.status === 'error') {
          const errCode = t.details?.error || t.message || 'Push delivery failed';
          await updateDoc(COLLECTIONS.NOTIFICATIONS, notif._id, {
            pushError: String(errCode),
          });
          if (t.details?.error === 'DeviceNotRegistered') {
            if (!invalidByUser.has(refInfo.userId)) {
              invalidByUser.set(refInfo.userId, new Set());
            }
            invalidByUser.get(refInfo.userId).add(refInfo.token);
          }
        }
      }

      if (invalidByUser.size > 0) {
        await pruneInvalidPushTokens(invalidByUser);
      }
    }
  }

  return created;
}

async function notifyMemberById({ memberId, title, body, category, createdBy = null, metadata = {} }) {
  const snap = await col(COLLECTIONS.USERS)
    .where('member', '==', String(memberId))
    .where('isActive', '==', true)
    .limit(1)
    .get();
  if (snap.empty) return [];
  const user = serializeDoc(snap.docs[0]);
  return createAndDispatchNotifications({
    recipientUsers: [user],
    title,
    body,
    category,
    createdBy,
    metadata,
  });
}

module.exports = {
  sendExpoPushMessages,
  createAndDispatchNotifications,
  notifyMemberById,
};
