const { env } = require('./config/env');
const { ensureBackendInitialized } = require('./db/bootstrap');
const { createApp } = require('./app');

async function startServer() {
  await ensureBackendInitialized();

  const app = createApp();
  app.listen(env.port, '0.0.0.0', () => {
    console.log(`Fitness Freak Gym API (Firestore) running on http://0.0.0.0:${env.port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
