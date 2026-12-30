const { connectDB } = require('../config/db');
const { ensureSystemDefaults, ensureInitialAdmin } = require('../utils/seedDefaults');

let initPromise = null;

/**
 * Lazily initialize Cloud Firestore and default system records once per runtime process.
 */
function ensureBackendInitialized() {
  if (!initPromise) {
    initPromise = (async () => {
      await connectDB();
      await ensureSystemDefaults();
      await ensureInitialAdmin();
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

module.exports = { ensureBackendInitialized };
