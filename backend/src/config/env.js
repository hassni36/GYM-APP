require('dotenv').config();

const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || 'development',
  corsOrigin: process.env.CORS_ORIGIN || '*',
  firebase: {
    serviceAccountJson: process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '',
    serviceAccountBase64: process.env.FIREBASE_SERVICE_ACCOUNT_BASE64 || '',
    projectId: process.env.FIREBASE_PROJECT_ID || '',
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL || '',
    privateKey: (process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n'),
    serviceAccountPath: process.env.FIREBASE_SERVICE_ACCOUNT_PATH || '',
    emulatorHost: process.env.FIRESTORE_EMULATOR_HOST || '',
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET || '',
  },
  jwtSecret: process.env.JWT_SECRET || 'dev_only_insecure_secret_change_in_production',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  qrSigningSecret: process.env.QR_SIGNING_SECRET || '',
  qrTtlSeconds: Math.max(30, Number(process.env.QR_TTL_SECONDS) || 120),
  cronSecret: process.env.CRON_SECRET || '',
  ai: {
    provider: (process.env.AI_PROVIDER || 'auto').toLowerCase(),
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    geminiModel: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
    openaiApiKey: process.env.OPENAI_API_KEY || '',
    groqApiKey: process.env.GROQ_API_KEY || '',
    openaiBaseUrl: process.env.OPENAI_BASE_URL || '',
    openaiModel: process.env.OPENAI_MODEL || '',
  },
  email: {
    from: process.env.EMAIL_FROM || 'Fitness Freak <no-reply@fitnessfreak.com>',
    resendApiKey: process.env.RESEND_API_KEY || '',
    smtpHost: process.env.SMTP_HOST || '',
    smtpPort: Number(process.env.SMTP_PORT) || 587,
    smtpSecure: process.env.SMTP_SECURE === 'true',
    smtpUser: process.env.SMTP_USER || '',
    smtpPass: process.env.SMTP_PASS || '',
  },
  whatsapp: {
    apiVersion: process.env.WHATSAPP_API_VERSION || 'v21.0',
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || '',
    businessAccountId: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID || '',
    accessToken: process.env.WHATSAPP_ACCESS_TOKEN || '',
    verifyToken: process.env.WHATSAPP_VERIFY_TOKEN || 'gym_whatsapp_webhook_verify_token',
    appSecret: process.env.WHATSAPP_APP_SECRET || '',
    rateLimitMs: Number(process.env.WHATSAPP_RATE_LIMIT_MS) || 350,
  },
  expoAccessToken: process.env.EXPO_ACCESS_TOKEN || '',
};

function isWhatsAppConfigured() {
  return Boolean(env.whatsapp.phoneNumberId && env.whatsapp.accessToken);
}

function isFirebaseConfigured() {
  return Boolean(
    env.firebase.serviceAccountJson ||
      env.firebase.serviceAccountBase64 ||
      (env.firebase.projectId && env.firebase.clientEmail && env.firebase.privateKey) ||
      env.firebase.serviceAccountPath ||
      process.env.GOOGLE_APPLICATION_CREDENTIALS ||
      env.firebase.emulatorHost
  );
}

function isEmailConfigured() {
  return Boolean(
    env.email.resendApiKey ||
      (env.email.smtpHost && env.email.smtpUser && env.email.smtpPass)
  );
}

function isStorageConfigured() {
  return Boolean(env.firebase.storageBucket);
}

function getActiveAiProviderInfo() {
  const pref = env.ai.provider;
  if ((pref === 'gemini' || pref === 'auto') && env.ai.geminiApiKey) {
    return { configured: true, provider: 'gemini', model: env.ai.geminiModel || 'gemini-3.5-flash-lite' };
  }
  if ((pref === 'openai' || pref === 'auto') && env.ai.openaiApiKey) {
    return { configured: true, provider: 'openai', model: env.ai.openaiModel || 'gpt-4o-mini' };
  }
  if ((pref === 'groq' || pref === 'auto') && env.ai.groqApiKey) {
    return { configured: true, provider: 'groq', model: env.ai.openaiModel || 'llama-3.3-70b-versatile' };
  }
  return { configured: false, provider: null, model: null };
}

function isAiConfigured() {
  return getActiveAiProviderInfo().configured;
}

module.exports = {
  env,
  isWhatsAppConfigured,
  isFirebaseConfigured,
  isEmailConfigured,
  isStorageConfigured,
  isAiConfigured,
  getActiveAiProviderInfo,
};
