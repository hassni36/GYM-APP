# Testing & Quality Assurance Documentation

## 1. Backend Unit & End-to-End Firestore Tests

Run all backend tests (runs against `FIRESTORE_EMULATOR_HOST` if set, or the faithful transactional `inMemoryFirestore` engine):
```bash
cd backend
npm test
```

### Unit Suite (`backend/tests/unit.test.js`)
- Health (`/api/health`) & Public Config (`/api/auth/public-config`)
- JWT Authentication & RBAC isolation (`401` unauthenticated, `403` member calling admin route)
- Payment balance & status computation (`paid`, `partially_paid`, `unpaid`, `overdue`)
- WhatsApp phone normalization, dynamic variable template rendering, and `wa.me` Click-to-Chat URL builder
- Bulk WhatsApp consent enforcement & honest Click-to-Chat fallback status (`opened_fallback`, never falsely marked `sent`)
- Meta WhatsApp Cloud API delivery/read webhook status updates
- CSV and PDF (`%PDF`) report generation

### Full-Flow Integration Suite (`backend/tests/integration.test.js`)
1. Health check reports `Firebase Cloud Firestore` & `firestoreConnected: true`
2. Admin login & RBAC enforcement
3. Member creation with atomic `GYM-XXXX` ID counter, atomic membership + payment creation, and member RBAC isolation
4. Dynamic user self-registration toggle (`registrationEnabled`)
5. Member payment confirmation request (must remain pending until Admin verifies & updates auditHistory)
6. Attendance check-in with atomic duplicate prevention (`409 Conflict` on same-day repeat)
7. Strictly scoped Workout & Diet plans per assigned member
8. WhatsApp unpaid member filtering, Click-to-Chat fallback, and webhook `delivered` tracking
9. Automatic membership expiry sync & CSV/PDF report exports
10. Admin broadcast notifications & member inbox read tracking

## 2. Mobile App Verification

```bash
cd mobile
npm run typecheck
npx expo doctor
npx expo export --platform android
```
