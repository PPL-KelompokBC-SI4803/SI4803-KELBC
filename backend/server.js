const http = require('http');
const express = require('express');
const cors = require('cors');
const { db, initDb } = require('./config/database');
const { seedDatabase } = require('./seeders/seed_initial_data');
const { AppError, sendError } = require('./services/errors');
const sseHub = require('./services/sseHub');

const authRoutes = require('./routes/authRoutes');
const userRoutes = require('./routes/userRoutes');
const masterRoutes = require('./routes/masterRoutes');
const batchRoutes = require('./routes/batchRoutes');
const coldBoxRoutes = require('./routes/coldBoxRoutes');
const requisitionRoutes = require('./routes/requisitionRoutes');
const purchaseOrderRoutes = require('./routes/purchaseOrderRoutes');
const shipmentRoutes = require('./routes/shipmentRoutes');
const telemetryRoutes = require('./routes/telemetryRoutes');
const facilityUsageRoutes = require('./routes/facilityUsageRoutes');
const notificationRoutes = require('./routes/notificationRoutes');
const eventsRoutes = require('./routes/eventsRoutes');
const simulatorRoutes = require('./routes/simulatorRoutes');

const app = express();
const PORT = parseInt(process.env.BACKEND_PORT || process.env.PORT || '3000', 10);

app.use(
  cors({
    origin: '*',
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Simulator-Key']
  })
);

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));

app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    if (process.env.NODE_ENV !== 'test') {
      const ms = Date.now() - start;
      console.log(`[API] ${req.method} ${req.originalUrl} -> ${res.statusCode} (${ms}ms)`);
    }
  });
  next();
});

function ensureDatabaseReady() {
  initDb();
  const userCount = db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
  if (userCount === 0) {
    console.log('[Backend] Empty database detected, executing initial seed...');
    seedDatabase({ reset: true });
  }
}

app.get('/api/health', (req, res) => {
  const counts = {
    users: db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt,
    vaccines: db.prepare('SELECT COUNT(*) AS cnt FROM vaccines').get().cnt,
    cold_boxes: db.prepare('SELECT COUNT(*) AS cnt FROM cold_boxes').get().cnt
  };
  res.status(200).json({
    success: true,
    status: 'ok',
    service: 'vaxchain-backend-api',
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
    data: counts
  });
});

app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api', masterRoutes);
app.use('/api/batches', batchRoutes);
app.use('/api/cold-boxes', coldBoxRoutes);
app.use('/api/requisitions', requisitionRoutes);
app.use('/api/purchase-orders', purchaseOrderRoutes);
app.use('/api/shipments', shipmentRoutes);
app.use('/api/facility-usage', facilityUsageRoutes);
app.use('/api', telemetryRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/events', eventsRoutes);
app.use('/api/simulator', simulatorRoutes);

app.use('/api', (req, res) => {
  sendError(res, 404, 'ERR_NOT_FOUND', `Layanan tidak ditemukan: ${req.method} ${req.originalUrl}`);
});

// Global Error Handler (handles malformed JSON with 400, AppError with exact status, etc.)
app.use((err, req, res, next) => {
  if (err && (err.type === 'entity.parse.failed' || (err instanceof SyntaxError && err.status === 400 && 'body' in err))) {
    return sendError(
      res,
      400,
      'ERR_INVALID_JSON',
      'Format data permintaan tidak valid. Mohon periksa kembali isian formulir Anda.'
    );
  }

  if (err instanceof AppError) {
    return sendError(res, err.status, err.error_code, err.message, err.details ? { details: err.details } : {});
  }

  if (err && typeof err.message === 'string' && err.message.includes('UNIQUE constraint failed')) {
    return sendError(res, 409, 'ERR_CONFLICT', 'Data dengan kode atau identitas yang sama sudah terdaftar.');
  }

  console.error('[Backend Error]', err);
  return sendError(res, 500, 'ERR_INTERNAL', 'Terjadi kesalahan pada server. Silakan coba lagi.');
});

function startBackendServer(port = PORT) {
  ensureDatabaseReady();
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.listen(port, '::', () => {
      const actualPort = server.address()?.port ?? port;
      console.log('='.repeat(62));
      console.log('  VAXCHAIN ID - MAIN BACKEND API & REAL-TIME HUB');
      console.log(`  Reachable URL:  http://localhost:${actualPort}`);
      console.log(`  Healthcheck:    http://localhost:${actualPort}/api/health`);
      console.log(`  Real-time SSE:  http://localhost:${actualPort}/api/events/stream`);
      console.log('='.repeat(62));
      resolve(server);
    });

    server.on('error', (err) => {
      if (err.code === 'EAFNOSUPPORT' || err.code === 'EINVAL') {
        const fallback = http.createServer(app);
        fallback.listen(port, '0.0.0.0', () => {
          const actualPort = fallback.address()?.port ?? port;
          console.log(`  VAXCHAIN ID BACKEND listening on http://localhost:${actualPort} (0.0.0.0)`);
          resolve(fallback);
        });
        fallback.on('error', reject);
      } else {
        reject(err);
      }
    });
  });
}

if (require.main === module) {
  let activeServer = null;
  let closing = false;
  const gracefulClose = () => {
    if (closing) return;
    closing = true;
    sseHub.closeAllClients();
    if (!activeServer) {
      try {
        db.close();
      } catch (_) {}
      process.exit(0);
      return;
    }
    try {
      if (typeof activeServer.closeAllConnections === 'function') {
        activeServer.closeAllConnections();
      }
    } catch (_) {}
    activeServer.close(() => {
      try {
        db.close();
      } catch (_) {}
      process.exit(0);
    });
    setTimeout(() => {
      try {
        db.close();
      } catch (_) {}
      process.exit(0);
    }, 1000).unref();
  };
  process.on('SIGINT', gracefulClose);
  process.on('SIGTERM', gracefulClose);
  process.on('SIGBREAK', gracefulClose);
  process.on('message', (msg) => {
    if (msg === 'shutdown') gracefulClose();
  });

  startBackendServer(PORT)
    .then((server) => {
      activeServer = server;
      if (closing) gracefulClose();
    })
    .catch((err) => {
      console.error('[Backend Fatal]', err);
      process.exit(1);
    });
}

module.exports = { app, startBackendServer, ensureDatabaseReady };
