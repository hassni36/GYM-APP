const express = require('express');
const crypto = require('crypto');
const { env, isWhatsAppConfigured } = require('../config/env');
const { asyncHandler } = require('../middleware/errorHandler');
const { processWebhookStatuses } = require('../services/whatsappService');

const router = express.Router();

// Meta WhatsApp Cloud API Webhook Verification
router.get('/whatsapp', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && token === env.whatsapp.verifyToken) {
    return res.status(200).send(challenge);
  }
  return res.status(403).send('Forbidden');
});

// Meta WhatsApp Cloud API Delivery/Read Status Webhook
router.post(
  '/whatsapp',
  asyncHandler(async (req, res) => {
    if (process.env.NODE_ENV === 'production' && isWhatsAppConfigured() && !env.whatsapp.appSecret) {
      return res.status(503).json({
        success: false,
        message: 'WHATSAPP_APP_SECRET must be configured in production when WhatsApp Cloud API is enabled.',
      });
    }

    if (env.whatsapp.appSecret) {
      const signature = String(req.headers['x-hub-signature-256'] || '');
      const raw = req.rawBody || JSON.stringify(req.body);
      const expected =
        'sha256=' +
        crypto.createHmac('sha256', env.whatsapp.appSecret).update(raw).digest('hex');

      const sigBuf = Buffer.from(signature);
      const expBuf = Buffer.from(expected);
      if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        return res.status(403).json({ success: false, message: 'Invalid webhook signature' });
      }
    }

    const updatedCount = await processWebhookStatuses(req.body);
    res.status(200).json({ success: true, updatedCount });
  })
);

module.exports = router;
