# IronGrid Gym Management System (React Native + Expo + Node.js + Firebase Firestore)

A full-stack, production-oriented Gym Management Mobile Application with two role-isolated panels sharing a centralized Express backend and **Firebase Cloud Firestore** database:

1. **Admin Panel** (Gym Owner / Management) — Sidebar/Drawer navigation on mobile & fixed sidebar on tablets.
2. **User Panel** (Gym Members) — Bottom Tab navigation with dark charcoal & vibrant green fitness UI.

---

## Project Structure

```text
Gym App/
├── backend/                  # Node.js + Express + Firebase Admin SDK REST API
│   ├── src/
│   │   ├── config/           # Environment & Firebase Admin initialization
│   │   ├── db/               # Cloud Firestore repository & atomic transaction helpers
│   │   ├── middleware/       # JWT auth, RBAC role guards, Zod validation, error handler
│   │   ├── routes/           # Auth, Admin, Member, and WhatsApp Webhook endpoints
│   │   ├── services/         # Membership expiry, Payments, WhatsApp Cloud API, Push, Reports
│   │   └── utils/            # Helpers, defaults seeding, CLI seed & Mongo migration script
│   ├── tests/                # Unit & full-flow Jest + Supertest + Firestore tests
│   ├── api/index.js          # Vercel serverless Express entrypoint
│   ├── vercel.json           # Vercel Hobby ($0/mo, no credit card) routing & cron config
│   └── .env.example
├── mobile/                   # React Native + Expo + TypeScript App
│   ├── assets/               # App icon, adaptive icon, splash icon
│   ├── src/
│   │   ├── api/              # Axios client & production API resolver
│   │   ├── components/       # Reusable dark-theme cards, buttons, charts, badges, modals, uploader
│   │   ├── context/          # AuthContext + SecureStore + Expo Push registration
│   │   ├── navigation/       # Role-guarded RootNavigator, AdminNavigator, UserNavigator
│   │   ├── screens/          # Auth, Admin (13 screens incl. Audit Logs), User (5 tabbed modules)
│   │   ├── theme/            # Black/charcoal/green design tokens
│   │   └── types/            # TypeScript interfaces
│   ├── app.json
│   ├── eas.json
│   └── .env.example
├── firebase.json             # Firestore rules & indexes manifest
├── firestore.rules           # Production Cloud Firestore security rules
├── firestore.indexes.json    # Composite Firestore indexes
├── storage.rules             # Firebase Cloud Storage security rules
└── docs/
    ├── DATABASE_SCHEMA.md
    └── TESTING.md
```

---

## 1. Firebase Cloud Firestore Setup

1. Create a Firebase project at https://console.firebase.google.com and enable **Cloud Firestore** in Production mode.
2. Deploy Firestore rules and indexes (using Firebase CLI):
   ```bash
   npm install -g firebase-tools
   firebase login
   firebase use <your-firebase-project-id>
   firebase deploy --only firestore:rules,firestore:indexes
   ```
3. In **Project Settings -> Service Accounts**, click **Generate new private key** to download the JSON credentials (never commit this file).

---

## 2. Backend Setup & Free Always-On Deployment ($0/mo)

### Local Backend Setup
1. Install dependencies:
   ```bash
   cd backend
   npm install
   ```
2. Copy `backend/.env.example` to `backend/.env` and configure:
   - `FIREBASE_SERVICE_ACCOUNT_JSON` (single-line JSON string) **or** `FIREBASE_SERVICE_ACCOUNT_BASE64` **or** `FIREBASE_SERVICE_ACCOUNT_PATH`
   - `JWT_SECRET` (64+ random hex chars)
   - `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME`, `ADMIN_PHONE`
   - Optional Meta WhatsApp Cloud API credentials (`WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`)
3. Seed default packages, templates, gym settings, and initial Admin user:
   ```bash
   npm run seed
   ```
   *(Optional)* Seed 3 sample members, plans, and attendance:
   ```bash
   node src/utils/seed.js --demo
   ```
4. Start server:
   ```bash
   npm start
   ```

### Deploy Backend to Vercel (`https://irongrid-gym-api.vercel.app`)
`backend/api/index.js` and `backend/vercel.json` run the Express API as a Vercel Serverless Function with automatic HTTPS and a daily `/api/cron/sync` maintenance job. Configure all production secrets (`FIREBASE_SERVICE_ACCOUNT_BASE64`, `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, plus optional `RESEND_API_KEY`/`SMTP_*`, `FIREBASE_STORAGE_BUCKET`, `CORS_ORIGIN`, `EXPO_ACCESS_TOKEN`, `WHATSAPP_*`) in Vercel Environment Variables and run `npx vercel --prod` from `backend/`.

### Firestore Backups & Point-in-Time Recovery (PITR)
Enable automated Firestore backups in **Google Cloud Console -> Firestore -> Backups**:
1. Turn on **Point-in-time recovery (PITR)** (retain 7 days of continuous recovery window) — requires Blaze plan.
2. Create a daily scheduled Firestore backup (e.g., retention `30d`) or weekly Cloud Storage export (`gcloud firestore export gs://<backup-bucket>`).
3. To restore from PITR/backup, restore into a staging database first (`gcloud firestore databases restore`), verify integrity, and swap/migrate cleanly without overwriting live collections blindly.

---

## 3. Mobile App Setup & Production Android APK Build

1. Set the live HTTPS backend URL in `mobile/.env` (or `mobile/app.json` -> `expo.extra.apiUrl` and `mobile/eas.json` -> `build.production.env.EXPO_PUBLIC_API_URL`):
   ```env
   EXPO_PUBLIC_API_URL=https://your-live-domain/api
   ```
2. Install mobile dependencies & verify:
   ```bash
   cd mobile
   npm install
   npm run typecheck
   npx expo export --platform android
   ```
3. Build an installable production Android APK via EAS (`eas.json` configures `"buildType": "apk"` for both `preview` and `production`):
   ```bash
   cd mobile
   eas init
   eas build --platform android --profile production
   ```
