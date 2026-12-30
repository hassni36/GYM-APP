/**
 * Optional MongoDB JSON Export -> Firebase Cloud Firestore Migration Utility.
 *
 * Usage:
 *   1. Export MongoDB collections to JSON arrays in `./mongo-export/<collection>.json`
 *   2. Configure Firebase credentials in `backend/.env`
 *   3. Run: `npm run migrate:mongo`
 */
const fs = require('fs');
const path = require('path');
const { connectDB, disconnectDB, getDB } = require('../config/db');
const { COLLECTIONS } = require('../db/firestoreRepo');

const FILE_TO_COLLECTION = {
  'users.json': COLLECTIONS.USERS,
  'admins.json': COLLECTIONS.ADMINS,
  'members.json': COLLECTIONS.MEMBERS,
  'membershippackages.json': COLLECTIONS.PACKAGES,
  'membershiprecords.json': COLLECTIONS.MEMBERSHIPS,
  'payments.json': COLLECTIONS.PAYMENTS,
  'attendances.json': COLLECTIONS.ATTENDANCE,
  'workoutplans.json': COLLECTIONS.WORKOUT_PLANS,
  'dietplans.json': COLLECTIONS.DIET_PLANS,
  'notifications.json': COLLECTIONS.NOTIFICATIONS,
  'whatsapptemplates.json': COLLECTIONS.WA_TEMPLATES,
  'whatsapplogs.json': COLLECTIONS.WA_LOGS,
  'renewalrequests.json': COLLECTIONS.RENEWAL_REQUESTS,
  'gymsettings.json': COLLECTIONS.SETTINGS,
  'auditlogs.json': COLLECTIONS.AUDIT_LOGS,
};

function normalizeId(val) {
  if (!val) return val;
  if (typeof val === 'object' && val.$oid) return String(val.$oid);
  if (typeof val === 'object' && val.$date) return new Date(val.$date);
  if (Array.isArray(val)) return val.map(normalizeId);
  if (typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (k === '__v') continue;
      out[k] = normalizeId(v);
    }
    return out;
  }
  return val;
}

async function migrate() {
  const exportDir = process.env.MONGO_EXPORT_DIR || path.resolve(process.cwd(), 'mongo-export');
  if (!fs.existsSync(exportDir)) {
    console.log(`No export folder found at ${exportDir}. Place JSON exports there to migrate.`);
    return;
  }

  await connectDB();
  const db = getDB();

  for (const [fileName, targetCol] of Object.entries(FILE_TO_COLLECTION)) {
    const fullPath = path.join(exportDir, fileName);
    if (!fs.existsSync(fullPath)) continue;

    const raw = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
    const docs = Array.isArray(raw) ? raw : [];
    console.log(`Migrating ${docs.length} docs from ${fileName} -> ${targetCol}`);

    for (let i = 0; i < docs.length; i += 400) {
      const batch = db.batch();
      for (const item of docs.slice(i, i + 400)) {
        const cleaned = normalizeId(item);
        const docId =
          targetCol === COLLECTIONS.SETTINGS
            ? 'primary'
            : targetCol === COLLECTIONS.WA_TEMPLATES && cleaned.key
            ? String(cleaned.key)
            : targetCol === COLLECTIONS.ATTENDANCE && cleaned.member && cleaned.dateKey
            ? `${cleaned.member}_${cleaned.dateKey}`
            : String(cleaned._id || db.collection(targetCol).doc().id);
        delete cleaned._id;
        batch.set(db.collection(targetCol).doc(docId), cleaned, { merge: true });
      }
      await batch.commit();
    }
  }

  await disconnectDB();
  console.log('Migration complete.');
}

migrate().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
