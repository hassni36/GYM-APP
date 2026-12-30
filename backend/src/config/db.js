const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const admin = require('firebase-admin');
const { Firestore } = require('@google-cloud/firestore');
const { env } = require('./env');

let firestoreInstance = null;

function loadServiceAccount() {
  if (env.firebase.serviceAccountJson) {
    const parsed = JSON.parse(env.firebase.serviceAccountJson);
    if (parsed.private_key) {
      parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');
    }
    return parsed;
  }

  if (env.firebase.serviceAccountBase64) {
    const decoded = Buffer.from(env.firebase.serviceAccountBase64.trim(), 'base64').toString('utf8');
    const parsed = JSON.parse(decoded);
    if (parsed.private_key) {
      parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');
    }
    return parsed;
  }

  if (env.firebase.projectId && env.firebase.clientEmail && env.firebase.privateKey) {
    return {
      project_id: env.firebase.projectId,
      client_email: env.firebase.clientEmail,
      private_key: env.firebase.privateKey,
      token_uri: 'https://oauth2.googleapis.com/token',
    };
  }

  const filePath = env.firebase.serviceAccountPath || process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (filePath) {
    const resolved = path.isAbsolute(filePath) ? filePath : path.resolve(process.cwd(), filePath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Firebase service account file not found at: ${resolved}`);
    }
    return JSON.parse(fs.readFileSync(resolved, 'utf8'));
  }

  return null;
}

async function detectGoogleClockSkewMs() {
  try {
    const res = await fetch('https://www.googleapis.com', { method: 'HEAD' });
    const dateHeader = res.headers.get('date');
    if (!dateHeader) return 0;
    const serverMs = new Date(dateHeader).getTime();
    if (Number.isNaN(serverMs)) return 0;
    return serverMs - Date.now();
  } catch {
    return 0;
  }
}

function createClockSkewFirestore(sa, skewMs) {
  let cachedToken = null;
  let expiresAtMs = 0;

  async function getAccessToken() {
    const nowAdjusted = Date.now() + skewMs;
    if (cachedToken && nowAdjusted < expiresAtMs - 60000) {
      return cachedToken;
    }

    const iat = Math.floor(nowAdjusted / 1000);
    const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
    const tokenUri = sa.token_uri || 'https://oauth2.googleapis.com/token';
    const unsigned =
      b64({ alg: 'RS256', typ: 'JWT' }) +
      '.' +
      b64({
        iss: sa.client_email,
        scope: 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/cloud-platform',
        aud: tokenUri,
        iat,
        exp: iat + 3600,
      });

    const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');
    const resp = await fetch(tokenUri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${unsigned}.${sig}`,
      }),
    });
    const data = await resp.json();
    if (!resp.ok) {
      throw new Error(data.error_description || data.error || 'Failed to exchange Google OAuth JWT');
    }
    cachedToken = data.access_token;
    expiresAtMs = nowAdjusted + Number(data.expires_in || 3600) * 1000;
    return cachedToken;
  }

  const authClient = {
    getClient: async () => authClient,
    getProjectId: async () => sa.project_id,
    getUniverseDomain: async () => 'googleapis.com',
    getRequestHeaders: async () => ({ Authorization: `Bearer ${await getAccessToken()}` }),
    request: async (opts) => {
      const token = await getAccessToken();
      const res = await fetch(opts.url, {
        method: opts.method || 'GET',
        headers: { ...(opts.headers || {}), Authorization: `Bearer ${token}` },
        body: opts.body ? (typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body)) : undefined,
      });
      return { data: await res.json().catch(() => null), status: res.status, headers: res.headers };
    },
  };

  return new Firestore({
    projectId: sa.project_id,
    authClient,
    preferRest: true,
    ignoreUndefinedProperties: true,
  });
}

async function connectDB(overrideFirestore = null) {
  if (overrideFirestore) {
    firestoreInstance = overrideFirestore;
    return firestoreInstance;
  }

  if (firestoreInstance) {
    return firestoreInstance;
  }

  if (env.firebase.emulatorHost || process.env.FIRESTORE_EMULATOR_HOST) {
    const projectId = env.firebase.projectId || 'irongrid-gym-emulator';
    if (admin.apps.length === 0) {
      admin.initializeApp({ projectId });
    }
    const db = admin.firestore();
    try {
      db.settings({ ignoreUndefinedProperties: true });
    } catch {}
    await db.collection('gymSettings').limit(1).get();
    firestoreInstance = db;
    return firestoreInstance;
  }

  const sa = loadServiceAccount();
  if (!sa) {
    throw new Error(
      'Firebase credentials are not configured. Set FIREBASE_SERVICE_ACCOUNT_JSON, or FIREBASE_PROJECT_ID + FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY, or FIREBASE_SERVICE_ACCOUNT_PATH.'
    );
  }

  const skewMs = await detectGoogleClockSkewMs();
  let db;

  if (Math.abs(skewMs) > 60000) {
    console.warn(
      `Local clock differs from Google UTC by ${Math.round(skewMs / 1000)}s; using clock-compensated Firestore REST transport.`
    );
    db = createClockSkewFirestore(sa, skewMs);
  } else {
    if (admin.apps.length === 0) {
      admin.initializeApp({
        credential: admin.credential.cert(sa),
        projectId: sa.project_id || env.firebase.projectId,
      });
    }
    db = admin.firestore();
    try {
      db.settings({ ignoreUndefinedProperties: true });
    } catch {}
  }

  await db.collection('gymSettings').limit(1).get();
  firestoreInstance = db;
  return firestoreInstance;
}

function getDB() {
  if (!firestoreInstance) {
    if (admin.apps.length > 0) {
      firestoreInstance = admin.firestore();
      return firestoreInstance;
    }
    throw new Error('Firestore not initialized. Call connectDB() first.');
  }
  return firestoreInstance;
}

function setDBForTesting(mockDb) {
  firestoreInstance = mockDb;
}

async function disconnectDB() {
  firestoreInstance = null;
  await Promise.all(admin.apps.map((app) => app.delete().catch(() => {})));
}

async function getServiceAccountAccessToken(scope = 'https://www.googleapis.com/auth/cloud-platform') {
  const sa = loadServiceAccount();
  if (!sa) {
    throw new Error('Firebase service account credentials are not configured.');
  }
  const skewMs = await detectGoogleClockSkewMs();
  const nowAdjusted = Date.now() + skewMs;
  const iat = Math.floor(nowAdjusted / 1000);
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const tokenUri = sa.token_uri || 'https://oauth2.googleapis.com/token';
  const unsigned =
    b64({ alg: 'RS256', typ: 'JWT' }) +
    '.' +
    b64({
      iss: sa.client_email,
      scope,
      aud: tokenUri,
      iat,
      exp: iat + 3600,
    });

  const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');
  const resp = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${sig}`,
    }),
  });
  const data = await resp.json();
  if (!resp.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || 'Failed to obtain Google OAuth token');
  }
  return { accessToken: data.access_token, projectId: sa.project_id };
}

module.exports = {
  admin,
  connectDB,
  getDB,
  setDBForTesting,
  disconnectDB,
  loadServiceAccount,
  getServiceAccountAccessToken,
};
