export type UserRole = 'admin' | 'member';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  memberId?: string | null;
}

export interface FreezeHistoryEntry {
  action: 'freeze' | 'unfreeze';
  timestamp: string;
  adminId?: string | null;
  adminName?: string;
  adminEmail?: string;
  reason?: string;
  remainingDaysAtAction?: number;
  frozenDurationMs?: number;
  previousExpiryDate?: string | null;
  newExpiryDate?: string | null;
}

export interface MembershipRecord {
  _id: string;
  packageName: string;
  durationDays: number;
  price: number;
  startDate: string;
  expiryDate: string;
  status: 'active' | 'frozen' | 'expired' | 'cancelled';
  remainingDays?: number;
  frozenAt?: string | null;
  frozenByName?: string;
  freezeReason?: string;
  frozenRemainingDays?: number;
  totalFrozenMs?: number;
  freezeHistory?: FreezeHistoryEntry[];
}

export interface PaymentSummary {
  totalFee: number;
  totalPaid: number;
  remainingBalance: number;
  paymentStatus: 'paid' | 'unpaid' | 'partially_paid' | 'overdue';
}

export interface MemberItem {
  _id: string;
  memberCode: string;
  fullName: string;
  profilePicture?: string;
  phone: string;
  whatsappNumber?: string;
  whatsappConsent: boolean;
  email: string;
  age?: number | null;
  gender: 'male' | 'female' | 'other' | 'prefer_not_to_say';
  address?: string;
  registrationDate: string;
  status: 'active' | 'inactive';
  membershipStatus?: string;
  isExpiringSoon?: boolean;
  currentMembership?: MembershipRecord | null;
  paymentSummary?: PaymentSummary;
  emergencyContact?: {
    name?: string;
    phone?: string;
    relation?: string;
  };
  notes?: string;
}

export interface MembershipPackage {
  _id: string;
  name: string;
  description: string;
  durationDays: number;
  price: number;
  features: string[];
  isDefault: boolean;
  isActive: boolean;
}

export interface PaymentRecord {
  _id: string;
  receiptNumber: string;
  member: {
    _id: string;
    memberCode: string;
    fullName: string;
    phone?: string;
    whatsappNumber?: string;
  };
  membershipRecord?: {
    _id: string;
    packageName: string;
  } | null;
  totalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  method: 'cash' | 'bank_transfer' | 'other';
  status: 'paid' | 'unpaid' | 'partially_paid' | 'overdue';
  paymentDate: string;
  notes?: string;
  auditHistory?: Array<{
    editedAt: string;
    previousPaidAmount: number;
    newPaidAmount: number;
    previousStatus: string;
    newStatus: string;
    reason: string;
  }>;
}

export interface WorkoutExercise {
  _id?: string;
  name: string;
  description?: string;
  sets: number;
  reps: string;
  restSeconds: number;
  instructions?: string;
  imageUrl?: string;
}

export interface WorkoutDay {
  _id?: string;
  dayName: string;
  focus?: string;
  exercises: WorkoutExercise[];
}

export interface WorkoutPlan {
  _id: string;
  title: string;
  description: string;
  goal: string;
  difficulty: 'beginner' | 'intermediate' | 'advanced';
  durationWeeks: number;
  days: WorkoutDay[];
  assignedMembers: Array<{ _id: string; memberCode: string; fullName: string } | string>;
}

export interface MealItem {
  _id?: string;
  name: string;
  portion?: string;
  calories: number;
  proteinGrams: number;
  notes?: string;
  imageUrl?: string;
}

export interface DietPlan {
  _id: string;
  title: string;
  description: string;
  goal: string;
  dailyCaloriesTarget: number;
  breakfast: MealItem[];
  lunch: MealItem[];
  dinner: MealItem[];
  snacks: MealItem[];
  nutritionInstructions: string;
  assignedMembers: Array<{ _id: string; memberCode: string; fullName: string } | string>;
}

export interface WhatsAppMemberRow {
  _id: string;
  memberCode: string;
  fullName: string;
  phone: string;
  whatsappNumber: string;
  whatsappConsent: boolean;
  membershipStatus: string;
  expiryDate?: string | null;
  packageName: string;
  isExpiringSoon: boolean;
  paymentStatus: string;
  totalFee: number;
  remainingFee: number;
}

export interface WhatsAppTemplate {
  _id: string;
  key: string;
  name: string;
  category: string;
  bodyText: string;
  variables: string[];
  isApprovedMetaTemplate: boolean;
}

export interface NotificationItem {
  _id: string;
  title: string;
  body: string;
  category: string;
  isRead: boolean;
  createdAt: string;
}

export type WalletStatus = 'ACTIVE' | 'FROZEN' | 'EXPIRED' | 'PENDING';

export interface WalletPaymentItem {
  _id: string;
  amount: number;
  paidAmount: number;
  remainingAmount: number;
  paymentDate: string;
  paymentMethod: string;
  status: string;
  receiptNumber?: string;
  transactionReference?: string;
  membershipRecord?: string | null;
  membershipPackageName?: string;
  notes?: string;
}

export interface WalletFreezeHistoryItem {
  membershipId: string;
  packageName: string;
  action: 'frozen' | 'freeze_cycle';
  frozenAt: string | null;
  frozenByName?: string | null;
  reason?: string;
  unfrozenAt?: string | null;
  unfrozenByName?: string | null;
  preservedDays: number;
  resumedDays?: number | null;
}

export interface WalletData {
  member: {
    _id: string;
    memberCode: string;
    fullName: string;
    profilePicture?: string;
    status: string;
    joinDate: string;
  };
  card: {
    brandName: string;
    logoUrl?: string;
    memberCode: string;
    fullName: string;
    profilePicture?: string;
    packageName: string;
    walletStatus: WalletStatus;
    startDate?: string | null;
    expiryDate?: string | null;
    remainingDays: number;
  };
  membership: {
    _id: string;
    packageName: string;
    price: number;
    durationDays: number;
    startDate: string;
    expiryDate: string;
    remainingDays: number;
    status: string;
    walletStatus: WalletStatus;
    frozenAt?: string | null;
    freezeReason?: string;
    frozenRemainingDays?: number | null;
  } | null;
  walletStatus: WalletStatus;
  hasPendingRenewal: boolean;
  hasPendingPaymentConfirmation: boolean;
  paymentSummary: PaymentSummary;
  payments: WalletPaymentItem[];
  freezeHistory: WalletFreezeHistoryItem[];
  gym: {
    gymName: string;
    logoUrl?: string;
    currencySymbol: string;
    phone?: string;
    whatsappNumber?: string;
  };
}

export interface QrCredentialData {
  token: string;
  credentialId: string;
  memberId: string;
  memberCode: string;
  walletStatus: WalletStatus;
  remainingDays: number;
  issuedAt: string;
  expiresAt: string;
  ttlSeconds: number;
}

export interface AiStatusData {
  configured: boolean;
  provider: string | null;
  model: string | null;
  mode: 'read_only';
}

export interface AiMessageItem {
  _id: string;
  sender: 'user' | 'assistant';
  content: string;
  toolsUsed?: string[];
  createdAt: string;
}
