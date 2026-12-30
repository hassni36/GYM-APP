const { createApp } = require('../src/app');
const { ensureBackendInitialized } = require('../src/db/bootstrap');

const app = createApp();

module.exports = async (req, res) => {
  await ensureBackendInitialized();
  return app(req, res);
};
