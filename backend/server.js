const express = require('express');
const cors = require('cors');
const path = require('path');
const { db, initDb } = require('./config/database');
const { seedDatabase } = require('./seeders/seed_initial_data');

const authRoutes = require('./routes/authRoutes');
const inventoryRoutes = require('./routes/inventoryRoutes');
const inboundRoutes = require('./routes/inboundRoutes');
const outboundRoutes = require('./routes/outboundRoutes');

const app = express();
const PORT = process.env.BACKEND_PORT || 3000;

// Enable CORS for frontend clients (including dev server port 5173 and file:// origins)
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Request logger
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    const duration = Date.now() - start;
    if (process.env.NODE_ENV !== 'test') {
      console.log(`[API] ${req.method} ${req.originalUrl} - ${res.statusCode} (${duration}ms)`);
    }
  });
  next();
});

// Auto-seed if database is empty or not yet initialized
initDb();
const userCount = db.prepare('SELECT COUNT(*) as cnt FROM users').get().cnt;
if (userCount === 0) {
  console.log('[Server] Database is empty, executing initial seed...');
  seedDatabase();
}

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    service: 'vaxchain-backend-api',
    uptime: process.uptime(),
    timestamp: new Date().toISOString()
  });
});

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/inbound', inboundRoutes);
app.use('/api/outbound', outboundRoutes);

// Global Error Handler
app.use((err, req, res, next) => {
  console.error('[Server Error]', err);
  res.status(500).json({
    success: false,
    message: 'Terjadi kesalahan internal pada server.',
    error: process.env.NODE_ENV === 'development' ? err.message : undefined
  });
});

let serverInstance = null;
if (require.main === module) {
  serverInstance = app.listen(PORT, () => {
    console.log('='.repeat(60));
    console.log('  🛡️  VAXCHAIN ID - EXPRESS REST API BACKEND');
    console.log(`  🌐 Port:        ${PORT}`);
    console.log(`  🔗 Healthcheck: http://localhost:${PORT}/api/health`);
    console.log(`  🔑 Auth Login:  http://localhost:${PORT}/api/auth/login`);
    console.log('='.repeat(60));
  });
}

module.exports = { app, serverInstance };
