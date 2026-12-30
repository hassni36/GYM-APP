const crypto = require('crypto');
const { COLLECTIONS, col, runTransaction } = require('../db/firestoreRepo');

/**
 * Distributed Firestore-backed rate limiter suitable for Vercel serverless instances.
 * Falls back cleanly in test environments where limits should not block rapid test cases.
 */
function createDistributedRateLimit({
  prefix = 'auth',
  windowMs = 15 * 60 * 1000,
  max = 120,
  message = 'Too many requests. Please try again later.',
  keyGenerator = null,
} = {}) {
  return async (req, res, next) => {
    if (process.env.NODE_ENV === 'test' && req.headers['x-test-rate-limit'] !== 'true') {
      return next();
    }

    try {
      const rawIp = req.ip || req.headers['x-forwarded-for'] || 'unknown';
      const customKey = typeof keyGenerator === 'function' ? keyGenerator(req) : null;
      const keySource = `${prefix}:${customKey || String(rawIp).split(',')[0].trim()}`;
      const docId = crypto.createHash('sha256').update(keySource).digest('hex').slice(0, 24);
      const ref = col(COLLECTIONS.RATE_LIMITS).doc(docId);
      const now = Date.now();

      const result = await runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const data = snap.exists ? snap.data() : null;

        if (!data || !data.resetAtMs || now > Number(data.resetAtMs)) {
          tx.set(ref, {
            prefix,
            count: 1,
            resetAtMs: now + windowMs,
            updatedAt: new Date(now),
          });
          return { allowed: true, remaining: max - 1, resetAtMs: now + windowMs };
        }

        const nextCount = Number(data.count || 0) + 1;
        if (nextCount > max) {
          return { allowed: false, remaining: 0, resetAtMs: Number(data.resetAtMs) };
        }

        tx.update(ref, { count: nextCount, updatedAt: new Date(now) });
        return { allowed: true, remaining: Math.max(0, max - nextCount), resetAtMs: Number(data.resetAtMs) };
      });

      res.setHeader('X-RateLimit-Limit', String(max));
      res.setHeader('X-RateLimit-Remaining', String(result.remaining));

      if (!result.allowed) {
        const retrySec = Math.max(1, Math.ceil((result.resetAtMs - now) / 1000));
        res.setHeader('Retry-After', String(retrySec));
        return res.status(429).json({ success: false, message });
      }
      return next();
    } catch {
      // Fail open on transient rate-limit store error so availability is preserved
      return next();
    }
  };
}

module.exports = { createDistributedRateLimit };
