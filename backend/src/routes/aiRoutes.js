const express = require('express');
const { z } = require('zod');
const { requireAuth, requireRole } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');
const { asyncHandler } = require('../middleware/errorHandler');
const { createDistributedRateLimit } = require('../middleware/rateLimitFirestore');
const {
  getAiStatus,
  probeGeminiModels,
  processAiChat,
  getAiConversationHistory,
  clearAiConversationHistory,
} = require('../services/aiService');

const ADMIN_SUGGESTIONS = [
  "Give me today's gym summary",
  "What was this month's collected revenue vs last month?",
  'Which memberships are expiring soon or frozen?',
  'Show members with pending fee balances',
  'Which active members have not visited recently?',
];

const MEMBER_SUGGESTIONS = [
  'What is my current membership status and remaining days?',
  'How many times did I visit the gym this month?',
  'What exercises are scheduled in my workout plan today?',
  'Show my current diet plan and daily calorie target',
  'How can I request a membership freeze or renewal?',
];

const chatBodySchema = z.object({
  message: z.string().trim().min(1, 'Please enter a question').max(1500, 'Message is too long (max 1500 chars)'),
});

function createAiRouter(role) {
  const router = express.Router();
  router.use(requireAuth, requireRole(role));

  const aiRateLimiter = createDistributedRateLimit({
    prefix: `ai_${role}`,
    windowMs: 15 * 60 * 1000,
    max: 30,
    message: 'Too many AI assistant requests. Please wait a few minutes before asking again.',
    keyGenerator: (req) => `${role}_${req.user?._id || req.ip || 'unknown'}`,
  });

  router.get(
    '/status',
    asyncHandler(async (req, res) => {
      const probe =
        role === 'admin' && req.query.probe === 'true' ? await probeGeminiModels() : undefined;
      res.json({
        success: true,
        data: {
          ...getAiStatus(),
          role,
          suggestions: role === 'admin' ? ADMIN_SUGGESTIONS : MEMBER_SUGGESTIONS,
          ...(probe ? { probe } : {}),
        },
      });
    })
  );

  router.get(
    '/history',
    asyncHandler(async (req, res) => {
      const limit = Number(req.query.limit) || 40;
      const messages = await getAiConversationHistory({
        userId: req.user._id,
        role,
        limit,
      });
      res.json({
        success: true,
        data: {
          messages,
          status: getAiStatus(),
          suggestions: role === 'admin' ? ADMIN_SUGGESTIONS : MEMBER_SUGGESTIONS,
        },
      });
    })
  );

  router.post(
    '/chat',
    aiRateLimiter,
    validateBody(chatBodySchema),
    asyncHandler(async (req, res) => {
      const result = await processAiChat({
        req,
        role,
        message: req.body.message,
      });
      res.status(200).json({
        success: true,
        data: result,
      });
    })
  );

  router.delete(
    '/history',
    asyncHandler(async (req, res) => {
      const result = await clearAiConversationHistory({
        userId: req.user._id,
        role,
      });
      res.json({
        success: true,
        message: 'Conversation history cleared',
        data: result,
      });
    })
  );

  return router;
}

module.exports = { createAiRouter };
