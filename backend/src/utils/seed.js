require('dotenv').config();
const { connectDB, disconnectDB } = require('../config/db');
const {
  COLLECTIONS,
  col,
  findOneBy,
  listAll,
  createDoc,
  updateDoc,
  upsertDoc,
} = require('../db/firestoreRepo');
const { ensureSystemDefaults } = require('./seedDefaults');
const { assignOrRenewMembership } = require('../services/membershipService');
const { hashPassword, generateUniqueMemberCode, formatDateKey } = require('./helpers');

async function seed() {
  await connectDB();
  await ensureSystemDefaults();

  const adminEmail = (process.env.ADMIN_EMAIL || 'admin@irongridgym.com').toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD || 'Admin@12345';
  const adminName = process.env.ADMIN_NAME || 'Hamza Malik (Owner)';
  const adminPhone = process.env.ADMIN_PHONE || '+923001234567';

  let adminUser = await findOneBy(COLLECTIONS.USERS, 'email', adminEmail);
  if (!adminUser) {
    const passwordHash = await hashPassword(adminPassword);
    adminUser = await createDoc(COLLECTIONS.USERS, {
      name: adminName,
      email: adminEmail,
      phone: adminPhone,
      passwordHash,
      role: 'admin',
      member: null,
      adminProfile: null,
      isActive: true,
      pushTokens: [],
      passwordResetCode: null,
      passwordResetExpiresAt: null,
      lastLoginAt: null,
    });

    const adminProfile = await upsertDoc(COLLECTIONS.ADMINS, adminUser._id, {
      user: adminUser._id,
      fullName: adminName,
      title: 'Gym Owner & Head Coach',
      phone: adminPhone,
      email: adminEmail,
      avatarUrl: '',
      permissions: ['all'],
    });
    await updateDoc(COLLECTIONS.USERS, adminUser._id, { adminProfile: adminProfile._id });
    console.log(`Admin account created in Firestore: ${adminEmail}`);
  } else {
    console.log(`Admin account already exists in Firestore: ${adminEmail}`);
  }

  if (process.argv.includes('--demo')) {
    const existingMembers = await col(COLLECTIONS.MEMBERS).limit(1).get();
    if (existingMembers.empty) {
      const packages = await listAll(COLLECTIONS.PACKAGES);
      packages.sort((a, b) => Number(a.durationDays || 0) - Number(b.durationDays || 0));
      const monthlyPkg = packages[0];
      const quarterlyPkg = packages[1] || packages[0];

      const demoMembers = [
        {
          fullName: 'Ali Raza',
          email: 'ali.raza@example.com',
          phone: '+923211112233',
          whatsappNumber: '+923211112233',
          gender: 'male',
          age: 26,
          address: 'Gulberg III, Lahore',
          pkg: monthlyPkg,
          paid: monthlyPkg.price,
        },
        {
          fullName: 'Usman Tariq',
          email: 'usman.tariq@example.com',
          phone: '+923334445566',
          whatsappNumber: '+923334445566',
          gender: 'male',
          age: 29,
          address: 'DHA Phase 5, Lahore',
          pkg: quarterlyPkg,
          paid: 5000,
        },
        {
          fullName: 'Ayesha Khan',
          email: 'ayesha.khan@example.com',
          phone: '+923007778899',
          whatsappNumber: '+923007778899',
          gender: 'female',
          age: 24,
          address: 'Model Town, Lahore',
          pkg: monthlyPkg,
          paid: 0,
        },
      ];

      const memberPasswordHash = await hashPassword('Member@123');
      const createdMembers = [];

      for (const dm of demoMembers) {
        const memberCode = await generateUniqueMemberCode();
        const m = await createDoc(COLLECTIONS.MEMBERS, {
          memberCode,
          user: null,
          fullName: dm.fullName,
          email: dm.email,
          phone: dm.phone,
          whatsappNumber: dm.whatsappNumber,
          whatsappConsent: true,
          whatsappConsentUpdatedAt: new Date(),
          profilePicture: '',
          gender: dm.gender,
          age: dm.age,
          address: dm.address,
          registrationDate: new Date(),
          emergencyContact: { name: '', phone: '', relation: '' },
          status: 'active',
          currentMembership: null,
          assignedWorkoutPlans: [],
          assignedDietPlans: [],
          notificationPreferences: {
            pushEnabled: true,
            expiryAlerts: true,
            paymentReminders: true,
            announcements: true,
          },
          notes: '',
        });

        const u = await createDoc(COLLECTIONS.USERS, {
          name: dm.fullName,
          email: dm.email,
          phone: dm.phone,
          passwordHash: memberPasswordHash,
          role: 'member',
          member: m._id,
          adminProfile: null,
          isActive: true,
          pushTokens: [],
        });

        await updateDoc(COLLECTIONS.MEMBERS, m._id, { user: u._id });

        await assignOrRenewMembership({
          memberId: m._id,
          packageId: dm.pkg._id,
          paidAmount: dm.paid,
          paymentMethod: 'cash',
          adminUserId: adminUser._id,
        });

        const dateKey = formatDateKey(new Date());
        await upsertDoc(COLLECTIONS.ATTENDANCE, `${m._id}_${dateKey}`, {
          member: m._id,
          dateKey,
          checkInTime: new Date(),
          status: 'present',
          markedBy: adminUser._id,
          notes: '',
        });

        createdMembers.push(m);
      }

      const memberIds = createdMembers.map((m) => m._id);
      const wp = await createDoc(COLLECTIONS.WORKOUT_PLANS, {
        title: 'Hypertrophy Push / Pull / Legs',
        description: '4-week progressive overload program for lean muscle growth.',
        goal: 'Muscle Gain',
        difficulty: 'intermediate',
        durationWeeks: 4,
        assignedMembers: memberIds,
        createdBy: adminUser._id,
        isActive: true,
        days: [
          {
            dayName: 'Day 1 - Push',
            focus: 'Chest, Shoulders, Triceps',
            exercises: [
              {
                name: 'Incline Dumbbell Press',
                sets: 4,
                reps: '8-10',
                restSeconds: 90,
                instructions: 'Control eccentric for 3 seconds, press explosively.',
              },
              {
                name: 'Lateral Raises',
                sets: 3,
                reps: '12-15',
                restSeconds: 45,
                instructions: 'Lead with elbows, avoid swinging torso.',
              },
            ],
          },
          {
            dayName: 'Day 2 - Pull',
            focus: 'Back & Biceps',
            exercises: [
              {
                name: 'Lat Pulldown',
                sets: 4,
                reps: '10-12',
                restSeconds: 75,
                instructions: 'Pull bar to upper chest with depressed shoulders.',
              },
            ],
          },
        ],
      });

      const dp = await createDoc(COLLECTIONS.DIET_PLANS, {
        title: 'Clean Lean Mass 2400 kcal',
        description: 'Balanced high-protein whole-food meal template.',
        goal: 'Lean Muscle',
        dailyCaloriesTarget: 2400,
        assignedMembers: memberIds,
        createdBy: adminUser._id,
        isActive: true,
        breakfast: [{ name: '4 Egg Whites + 2 Whole Eggs & Oats', portion: '1 Bowl', calories: 520, proteinGrams: 34 }],
        lunch: [{ name: 'Grilled Chicken Breast + Brown Rice', portion: '200g + 150g', calories: 680, proteinGrams: 48 }],
        dinner: [{ name: 'Baked Salmon / Lean Beef + Steamed Veggies', portion: '200g', calories: 620, proteinGrams: 42 }],
        snacks: [{ name: 'Greek Yogurt + Almonds', portion: '1 Cup + 15g', calories: 260, proteinGrams: 18 }],
        nutritionInstructions: 'Drink 3.5L water daily. Avoid sugary beverages.',
      });

      for (const id of memberIds) {
        await updateDoc(COLLECTIONS.MEMBERS, id, {
          assignedWorkoutPlans: [wp._id],
          assignedDietPlans: [dp._id],
        });
      }
      console.log('Seeded 3 demo members, plans, and attendance records in Firestore (--demo).');
    }
  }

  await disconnectDB();
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
