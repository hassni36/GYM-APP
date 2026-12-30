const express = require('express');
const { z } = require('zod');
const {
  COLLECTIONS,
  col,
  listAll,
  getById,
  getByIds,
  createDoc,
  updateDoc,
  deleteDoc,
} = require('../db/firestoreRepo');
const { requireAuth, requireRole } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const { notifyMemberById } = require('../services/pushNotificationService');
const { recordAudit } = require('../utils/helpers');

const router = express.Router();
router.use(requireAuth, requireRole('admin'));

const exerciseSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional().default(''),
  sets: z.number().int().min(1).default(3),
  reps: z.string().min(1).default('10-12'),
  restSeconds: z.number().int().min(0).default(60),
  instructions: z.string().optional().default(''),
  imageUrl: z.string().optional().default(''),
});

const workoutPlanSchema = z.object({
  title: z.string().min(2),
  description: z.string().optional().default(''),
  goal: z.string().optional().default('General Fitness'),
  difficulty: z.enum(['beginner', 'intermediate', 'advanced']).optional().default('intermediate'),
  durationWeeks: z.number().int().min(1).optional().default(4),
  days: z
    .array(
      z.object({
        dayName: z.string().min(1),
        focus: z.string().optional().default(''),
        exercises: z.array(exerciseSchema).default([]),
      })
    )
    .default([]),
  assignedMembers: z.array(z.string()).optional().default([]),
});

const mealItemSchema = z.object({
  name: z.string().min(1),
  portion: z.string().optional().default(''),
  calories: z.number().min(0).optional().default(0),
  proteinGrams: z.number().min(0).optional().default(0),
  notes: z.string().optional().default(''),
  imageUrl: z.string().optional().default(''),
});

const dietPlanSchema = z.object({
  title: z.string().min(2),
  description: z.string().optional().default(''),
  goal: z.string().optional().default('Lean Muscle'),
  dailyCaloriesTarget: z.number().min(0).optional().default(2200),
  breakfast: z.array(mealItemSchema).optional().default([]),
  lunch: z.array(mealItemSchema).optional().default([]),
  dinner: z.array(mealItemSchema).optional().default([]),
  snacks: z.array(mealItemSchema).optional().default([]),
  nutritionInstructions: z.string().optional().default(''),
  assignedMembers: z.array(z.string()).optional().default([]),
});

async function syncMemberPlanField(field, planId, memberIds) {
  const targetSet = new Set((memberIds || []).map(String));
  const membersSnap = await col(COLLECTIONS.MEMBERS).get();

  for (const doc of membersSnap.docs) {
    const data = doc.data();
    const list = Array.isArray(data[field]) ? data[field].map(String) : [];
    const hasPlan = list.includes(planId);
    const shouldHave = targetSet.has(doc.id);

    if (hasPlan && !shouldHave) {
      await updateDoc(COLLECTIONS.MEMBERS, doc.id, {
        [field]: list.filter((id) => id !== planId),
      });
    } else if (!hasPlan && shouldHave) {
      await updateDoc(COLLECTIONS.MEMBERS, doc.id, {
        [field]: [...list, planId],
      });
    }
  }
}

async function populatePlanMembers(plans) {
  const allMemberIds = plans.flatMap((p) => p.assignedMembers || []);
  const memberMap = await getByIds(COLLECTIONS.MEMBERS, allMemberIds);
  return plans.map((p) => ({
    ...p,
    assignedMembers: (p.assignedMembers || [])
      .map((id) => {
        const m = memberMap.get(String(id));
        return m ? { _id: m._id, memberCode: m.memberCode, fullName: m.fullName } : null;
      })
      .filter(Boolean),
  }));
}

// WORKOUT PLANS
router.get(
  '/workouts',
  asyncHandler(async (_req, res) => {
    const plans = await listAll(COLLECTIONS.WORKOUT_PLANS);
    plans.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const populated = await populatePlanMembers(plans);
    res.json({ success: true, data: populated });
  })
);

router.post(
  '/workouts',
  validateBody(workoutPlanSchema),
  asyncHandler(async (req, res) => {
    const plan = await createDoc(COLLECTIONS.WORKOUT_PLANS, {
      ...req.body,
      isActive: true,
      createdBy: String(req.user._id),
    });

    if (req.body.assignedMembers?.length) {
      await syncMemberPlanField('assignedWorkoutPlans', plan._id, req.body.assignedMembers);
      for (const mId of req.body.assignedMembers) {
        await notifyMemberById({
          memberId: mId,
          title: 'New Workout Plan Assigned',
          body: `Your trainer assigned "${plan.title}" to your workout schedule.`,
          category: 'workout',
          createdBy: req.user._id,
        });
      }
    }

    await recordAudit({
      req,
      action: 'workout.create',
      entityType: 'WorkoutPlan',
      entityId: plan._id,
      summary: `Created workout plan "${plan.title}"`,
    });

    const [populated] = await populatePlanMembers([plan]);
    res.status(201).json({ success: true, data: populated });
  })
);

router.put(
  '/workouts/:id',
  validateBody(workoutPlanSchema.partial()),
  asyncHandler(async (req, res) => {
    const existing = await getById(COLLECTIONS.WORKOUT_PLANS, req.params.id);
    if (!existing) throw new AppError('Workout plan not found', 404);
    const plan = await updateDoc(COLLECTIONS.WORKOUT_PLANS, req.params.id, req.body);
    if (req.body.assignedMembers) {
      await syncMemberPlanField('assignedWorkoutPlans', plan._id, req.body.assignedMembers);
    }
    const [populated] = await populatePlanMembers([plan]);
    res.json({ success: true, data: populated });
  })
);

router.post(
  '/workouts/:id/assign',
  validateBody(z.object({ memberIds: z.array(z.string()) })),
  asyncHandler(async (req, res) => {
    const plan = await getById(COLLECTIONS.WORKOUT_PLANS, req.params.id);
    if (!plan) throw new AppError('Workout plan not found', 404);
    const prevSet = new Set((plan.assignedMembers || []).map(String));
    const updated = await updateDoc(COLLECTIONS.WORKOUT_PLANS, plan._id, {
      assignedMembers: req.body.memberIds,
    });
    await syncMemberPlanField('assignedWorkoutPlans', plan._id, req.body.memberIds);

    for (const mId of req.body.memberIds) {
      if (!prevSet.has(String(mId))) {
        await notifyMemberById({
          memberId: mId,
          title: 'Workout Plan Updated',
          body: `You have been assigned workout plan "${plan.title}".`,
          category: 'workout',
          createdBy: req.user._id,
        });
      }
    }

    const [populated] = await populatePlanMembers([updated]);
    res.json({ success: true, data: populated });
  })
);

router.delete(
  '/workouts/:id',
  asyncHandler(async (req, res) => {
    const existing = await getById(COLLECTIONS.WORKOUT_PLANS, req.params.id);
    if (!existing) throw new AppError('Workout plan not found', 404);
    await deleteDoc(COLLECTIONS.WORKOUT_PLANS, req.params.id);
    await syncMemberPlanField('assignedWorkoutPlans', req.params.id, []);
    res.json({ success: true, message: 'Workout plan deleted' });
  })
);

// DIET PLANS
router.get(
  '/diets',
  asyncHandler(async (_req, res) => {
    const plans = await listAll(COLLECTIONS.DIET_PLANS);
    plans.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const populated = await populatePlanMembers(plans);
    res.json({ success: true, data: populated });
  })
);

router.post(
  '/diets',
  validateBody(dietPlanSchema),
  asyncHandler(async (req, res) => {
    const plan = await createDoc(COLLECTIONS.DIET_PLANS, {
      ...req.body,
      isActive: true,
      createdBy: String(req.user._id),
    });

    if (req.body.assignedMembers?.length) {
      await syncMemberPlanField('assignedDietPlans', plan._id, req.body.assignedMembers);
      for (const mId of req.body.assignedMembers) {
        await notifyMemberById({
          memberId: mId,
          title: 'New Diet Plan Assigned',
          body: `Your nutrition plan "${plan.title}" is now ready in your panel.`,
          category: 'diet',
          createdBy: req.user._id,
        });
      }
    }

    const [populated] = await populatePlanMembers([plan]);
    res.status(201).json({ success: true, data: populated });
  })
);

router.put(
  '/diets/:id',
  validateBody(dietPlanSchema.partial()),
  asyncHandler(async (req, res) => {
    const existing = await getById(COLLECTIONS.DIET_PLANS, req.params.id);
    if (!existing) throw new AppError('Diet plan not found', 404);
    const plan = await updateDoc(COLLECTIONS.DIET_PLANS, req.params.id, req.body);
    if (req.body.assignedMembers) {
      await syncMemberPlanField('assignedDietPlans', plan._id, req.body.assignedMembers);
    }
    const [populated] = await populatePlanMembers([plan]);
    res.json({ success: true, data: populated });
  })
);

router.post(
  '/diets/:id/assign',
  validateBody(z.object({ memberIds: z.array(z.string()) })),
  asyncHandler(async (req, res) => {
    const plan = await getById(COLLECTIONS.DIET_PLANS, req.params.id);
    if (!plan) throw new AppError('Diet plan not found', 404);
    const prevSet = new Set((plan.assignedMembers || []).map(String));
    const updated = await updateDoc(COLLECTIONS.DIET_PLANS, plan._id, {
      assignedMembers: req.body.memberIds,
    });
    await syncMemberPlanField('assignedDietPlans', plan._id, req.body.memberIds);

    for (const mId of req.body.memberIds) {
      if (!prevSet.has(String(mId))) {
        await notifyMemberById({
          memberId: mId,
          title: 'Diet Plan Updated',
          body: `Diet plan "${plan.title}" has been assigned to you.`,
          category: 'diet',
          createdBy: req.user._id,
        });
      }
    }

    const [populated] = await populatePlanMembers([updated]);
    res.json({ success: true, data: populated });
  })
);

router.delete(
  '/diets/:id',
  asyncHandler(async (req, res) => {
    const existing = await getById(COLLECTIONS.DIET_PLANS, req.params.id);
    if (!existing) throw new AppError('Diet plan not found', 404);
    await deleteDoc(COLLECTIONS.DIET_PLANS, req.params.id);
    await syncMemberPlanField('assignedDietPlans', req.params.id, []);
    res.json({ success: true, message: 'Diet plan deleted' });
  })
);

module.exports = router;
