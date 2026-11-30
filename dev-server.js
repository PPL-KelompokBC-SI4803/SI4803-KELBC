const { startFrontendServer } = require('./frontend/server');

const PORT = parseInt(process.env.FRONTEND_PORT || process.env.PORT || '5173', 10);

startFrontendServer(PORT).catch((err) => {
  console.error('[DevServer Fatal]', err);
  process.exit(1);
});
