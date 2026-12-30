const {
  COLLECTIONS,
  col,
  getById,
  findOneBy,
  createDoc,
  updateDoc,
  upsertDoc,
} = require('../db/firestoreRepo');
const { hashPassword } = require('./helpers');

const DEFAULT_PACKAGES = [
  {
    id: 'pkg_monthly',
    name: 'Monthly Membership',
    description: 'Full gym floor access, locker room, and basic trainer guidance for 30 days.',
    durationDays: 30,
    price: 5000,
    features: ['Full Gym Access', 'Locker Room', 'Workout Tracking'],
    isDefault: true,
    isActive: true,
  },
  {
    id: 'pkg_3months',
    name: '3 Months Membership',
    description: 'Quarterly commitment plan with customized workout & diet assessment.',
    durationDays: 90,
    price: 13500,
    features: ['Full Gym Access', 'Custom Workout Plan', 'Diet Consultation'],
    isDefault: true,
    isActive: true,
  },
  {
    id: 'pkg_6months',
    name: '6 Months Membership',
    description: 'Half-yearly transformation package with priority trainer support.',
    durationDays: 180,
    price: 25000,
    features: ['Full Gym Access', 'Priority Support', 'Monthly Progress Review'],
    isDefault: true,
    isActive: true,
  },
  {
    id: 'pkg_yearly',
    name: 'Yearly Membership',
    description: 'Annual VIP membership with best value and full coaching access.',
    durationDays: 365,
    price: 45000,
    features: ['VIP All-Access', 'Personal Diet & Workout Plans', 'Guest Pass'],
    isDefault: true,
    isActive: true,
  },
];

const DEFAULT_WHATSAPP_TEMPLATES = [
  {
    key: 'fee_reminder',
    name: 'Fee Reminder',
    metaTemplateName: 'gym_fee_reminder',
    languageCode: 'en_US',
    category: 'fee_reminder',
    variables: ['name', 'amount', 'remaining_amount', 'gym_name'],
    isApprovedMetaTemplate: false,
    isDefault: true,
    bodyText: `Assalam-o-Alaikum {{name}},\n\nYour gym membership fee of Rs. {{amount}} is still pending.\n\nYour remaining balance is Rs. {{remaining_amount}}.\n\nKindly clear your pending dues as soon as possible.\n\nThank you!\n\n{{gym_name}}`,
  },
  {
    key: 'expiry_reminder',
    name: 'Membership Expiry Reminder',
    metaTemplateName: 'gym_expiry_reminder',
    languageCode: 'en_US',
    category: 'expiry_reminder',
    variables: ['name', 'expiry_date', 'gym_name'],
    isApprovedMetaTemplate: false,
    isDefault: true,
    bodyText: `Assalam-o-Alaikum {{name}},\n\nYour gym membership is expiring on {{expiry_date}}.\n\nPlease renew your membership to continue enjoying our gym services.\n\nThank you!\n\n{{gym_name}}`,
  },
  {
    key: 'payment_confirmation',
    name: 'Payment Confirmation',
    metaTemplateName: 'gym_payment_confirmation',
    languageCode: 'en_US',
    category: 'payment_confirmation',
    variables: ['name', 'amount', 'remaining_amount', 'gym_name'],
    isApprovedMetaTemplate: false,
    isDefault: true,
    bodyText: `Assalam-o-Alaikum {{name}},\n\nWe have successfully received your payment of Rs. {{amount}}.\n\nYour remaining balance is Rs. {{remaining_amount}}.\n\nThank you for being a member of {{gym_name}}.`,
  },
  {
    key: 'general_announcement',
    name: 'General Announcement',
    metaTemplateName: 'gym_general_announcement',
    languageCode: 'en_US',
    category: 'general_announcement',
    variables: ['name', 'custom_message', 'gym_name'],
    isApprovedMetaTemplate: false,
    isDefault: true,
    bodyText: `Assalam-o-Alaikum {{name}},\n\n{{custom_message}}\n\nRegards,\n{{gym_name}}`,
  },
];

const DEFAULT_SETTINGS = {
  singletonKey: 'primary',
  gymName: 'Fitness Freak',
  logoUrl: '',
  address: 'Main Boulevard, Phase 2',
  phone: '+923001234567',
  whatsappNumber: '+923001234567',
  email: 'support@fitnessfreak.com',
  timings: 'Mon-Sat: 6:00 AM - 11:00 PM | Sun: 8:00 AM - 6:00 PM',
  currencySymbol: 'Rs.',
  registrationEnabled: true,
  expiryWarningDays: 7,
  autoMarkOverdueDays: 7,
  notificationSettings: {
    pushEnabled: true,
    sendExpiryAlerts: true,
    sendPaymentConfirmations: true,
    sendPlanUpdates: true,
  },
  whatsappSettings: {
    autoReminderEnabled: false,
    useApprovedMetaTemplates: false,
    cooldownMinutes: 10,
  },
};

async function ensureSystemDefaults() {
  let settings = await getById(COLLECTIONS.SETTINGS, 'primary');
  if (!settings) {
    settings = await upsertDoc(COLLECTIONS.SETTINGS, 'primary', DEFAULT_SETTINGS);
  }

  // Seed default packages if collection is empty
  const existingPkgs = await col(COLLECTIONS.PACKAGES).limit(1).get();
  if (existingPkgs.empty) {
    for (const pkg of DEFAULT_PACKAGES) {
      const { id, ...rest } = pkg;
      await upsertDoc(COLLECTIONS.PACKAGES, id, rest);
    }
  }

  // Ensure default WhatsApp templates exist (keyed by template.key)
  for (const tpl of DEFAULT_WHATSAPP_TEMPLATES) {
    const existing = await getById(COLLECTIONS.WA_TEMPLATES, tpl.key);
    if (!existing) {
      await upsertDoc(COLLECTIONS.WA_TEMPLATES, tpl.key, tpl);
    }
  }

  return settings;
}

async function ensureInitialAdmin() {
  const adminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const adminPassword = (process.env.ADMIN_PASSWORD || '').trim();
  if (!adminEmail || !adminPassword) return null;

  const existing = await findOneBy(COLLECTIONS.USERS, 'email', adminEmail);
  if (existing) return existing;

  const adminName = process.env.ADMIN_NAME || 'Gym Owner';
  const adminPhone = process.env.ADMIN_PHONE || '+923001234567';
  const passwordHash = await hashPassword(adminPassword);

  const adminUser = await createDoc(COLLECTIONS.USERS, {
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
  return adminUser;
}

module.exports = {
  ensureSystemDefaults,
  ensureInitialAdmin,
  DEFAULT_PACKAGES,
  DEFAULT_WHATSAPP_TEMPLATES,
  DEFAULT_SETTINGS,
};
