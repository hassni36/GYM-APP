const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');
const {
  env,
  isFirebaseConfigured,
  isEmailConfigured,
  isStorageConfigured,
  isWhatsAppConfigured,
  isAiConfigured,
} = require('./config/env');
const { getDB } = require('./config/db');
const { ensureBackendInitialized } = require('./db/bootstrap');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');
const { createDistributedRateLimit } = require('./middleware/rateLimitFirestore');
const { syncExpiredMemberships } = require('./services/membershipService');

const authRoutes = require('./routes/authRoutes');
const adminDashboardRoutes = require('./routes/adminDashboardRoutes');
const adminMemberRoutes = require('./routes/adminMemberRoutes');
const adminMembershipRoutes = require('./routes/adminMembershipRoutes');
const adminPaymentRoutes = require('./routes/adminPaymentRoutes');
const adminAttendanceRoutes = require('./routes/adminAttendanceRoutes');
const adminPlanRoutes = require('./routes/adminPlanRoutes');
const adminWhatsAppRoutes = require('./routes/adminWhatsAppRoutes');
const adminOtherRoutes = require('./routes/adminOtherRoutes');
const memberRoutes = require('./routes/memberRoutes');
const webhookRoutes = require('./routes/webhookRoutes');
const { createAiRouter } = require('./routes/aiRoutes');

function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(helmet());

  const allowedOrigins =
    env.corsOrigin === '*'
      ? []
      : env.corsOrigin
          .split(',')
          .map((o) => o.trim())
          .filter(Boolean);

  app.use(
    cors({
      origin: (origin, callback) => {
        // Allow native mobile / curl / server-to-server requests with no browser Origin
        if (!origin) return callback(null, true);
        if (env.corsOrigin === '*' || allowedOrigins.includes(origin)) {
          return callback(null, true);
        }
        return callback(new Error('CORS origin not allowed'));
      },
      credentials: allowedOrigins.length > 0,
    })
  );

  app.use(
    express.json({
      limit: '4mb',
      verify: (req, _res, buf) => {
        req.rawBody = buf.toString('utf8');
      },
    })
  );

  if (env.nodeEnv !== 'test') {
    app.use(morgan('combined'));
  }

  const memAuthLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: env.nodeEnv === 'test' ? 1000 : 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Too many authentication attempts. Try again later.' },
  });

  const distributedAuthLimiter = createDistributedRateLimit({
    prefix: 'auth_global',
    windowMs: 15 * 60 * 1000,
    max: 120,
    message: 'Too many authentication attempts. Try again later.',
  });

  // Ensure Firestore is initialized even when Vercel Express invokes src/app.js directly
  if (env.nodeEnv !== 'test') {
    app.use((_req, _res, next) => {
      ensureBackendInitialized().then(() => next()).catch(next);
    });
  }

  const sendServiceInfo = (_req, res) => {
    res.json({
      success: true,
      service: 'Fitness Freak Gym Management API',
      status: 'running',
      database: 'Firebase Cloud Firestore',
      healthEndpoint: '/api/health',
      timestamp: new Date().toISOString(),
    });
  };

  app.get('/', sendServiceInfo);
  app.get('/api', sendServiceInfo);

  const sendHealth = async (_req, res) => {
    let firestoreConnected = false;
    try {
      const db = getDB();
      await db.collection('gymSettings').limit(1).get();
      firestoreConnected = true;
    } catch {
      firestoreConnected = false;
    }

    res.json({
      success: true,
      service: 'Gym Management API',
      database: 'Firebase Cloud Firestore',
      firebaseConfigured: isFirebaseConfigured(),
      firestoreConnected,
      integrations: {
        emailOtpConfigured: isEmailConfigured(),
        storageConfigured: isStorageConfigured(),
        whatsappCloudApiConfigured: isWhatsAppConfigured(),
        aiAssistantConfigured: isAiConfigured(),
      },
      timestamp: new Date().toISOString(),
    });
  };

  app.get('/health', sendHealth);
  app.get('/api/health', sendHealth);

  // Scheduled maintenance endpoint (Vercel Cron or manual authorized trigger)
  app.get('/api/cron/sync', async (req, res, next) => {
    try {
      if (env.cronSecret) {
        const auth = req.headers.authorization || '';
        if (auth !== `Bearer ${env.cronSecret}`) {
          return res.status(401).json({ success: false, message: 'Unauthorized cron trigger' });
        }
      }
      const result = await syncExpiredMemberships({ force: true });
      return res.json({ success: true, data: result });
    } catch (err) {
      return next(err);
    }
  });

  app.use('/api/auth', memAuthLimiter, distributedAuthLimiter, authRoutes);
  app.use('/api/admin/dashboard', adminDashboardRoutes);
  app.use('/api/admin/members', adminMemberRoutes);
  app.use('/api/admin/memberships', adminMembershipRoutes);
  app.use('/api/admin/payments', adminPaymentRoutes);
  app.use('/api/admin/attendance', adminAttendanceRoutes);
  app.use('/api/admin/plans', adminPlanRoutes);
  app.use('/api/admin/whatsapp', adminWhatsAppRoutes);
  app.use('/api/admin/ai', createAiRouter('admin'));
  app.use('/api/admin', adminOtherRoutes);
  app.use('/api/member/ai', createAiRouter('member'));
  app.use('/api/member', memberRoutes);
  app.use('/api/webhooks', webhookRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

const defaultApp = createApp();
defaultApp.createApp = createApp;

// Export Express app function as default for Vercel Express runtime while keeping `{ createApp }` import intact
module.exports = defaultApp;
