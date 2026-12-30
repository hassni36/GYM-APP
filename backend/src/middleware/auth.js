const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { env } = require('../config/env');
const { COLLECTIONS, getById } = require('../db/firestoreRepo');

function signToken(user) {
  const userId = String(user._id || user.id);
  return jwt.sign(
    {
      sub: userId,
      role: user.role,
      memberId: user.member ? String(user.member) : null,
      tv: Number(user.tokenVersion || 0),
      jti: crypto.randomUUID(),
    },
    env.jwtSecret,
    { expiresIn: env.jwtExpiresIn }
  );
}

async function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }
    const token = authHeader.slice(7).trim();
    const decoded = jwt.verify(token, env.jwtSecret);

    if (decoded.jti) {
      const revoked = await getById(COLLECTIONS.REVOKED_TOKENS, decoded.jti);
      if (revoked) {
        return res.status(401).json({ success: false, message: 'Session has been logged out' });
      }
    }

    const user = await getById(COLLECTIONS.USERS, decoded.sub);
    if (!user || !user.isActive) {
      return res.status(401).json({ success: false, message: 'Account is inactive or not found' });
    }

    if (decoded.tv !== undefined && Number(decoded.tv) !== Number(user.tokenVersion || 0)) {
      return res.status(401).json({ success: false, message: 'Session expired. Please sign in again.' });
    }

    req.user = user;
    req.authTokenPayload = decoded;
    next();
  } catch (_err) {
    return res.status(401).json({ success: false, message: 'Invalid or expired token' });
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: insufficient role permissions',
      });
    }
    next();
  };
}

module.exports = { signToken, requireAuth, requireRole };
