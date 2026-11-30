const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = parseInt(process.env.SIMULATOR_PORT || process.env.PORT || '5174', 10);
const ROOT = path.resolve(__dirname);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/svg+xml',
  '.png': 'image/png'
};

const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="14" fill="#0f766e"/>
  <path d="M32 14v24M24 30a8 8 0 1 0 16 0V20a8 8 0 1 0-16 0v10z" fill="none" stroke="#ffffff" stroke-width="4" stroke-linecap="round"/>
  <circle cx="32" cy="44" r="6" fill="#fef08a"/>
</svg>`;

function injectSimulatorConfig(html, simConfig) {
  const scriptTag = `<script>window.__VAXCHAIN_SIM_CONFIG__ = ${JSON.stringify(simConfig)};</script>`;
  if (html.includes('</head>')) {
    return html.replace('</head>', `  ${scriptTag}\n</head>`);
  }
  return `${scriptTag}\n${html}`;
}

function serveSimulatorIndex(res, simConfig) {
  const indexPath = path.join(ROOT, 'index.html');
  fs.readFile(indexPath, 'utf8', (readErr, html) => {
    if (readErr) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Tidak Ditemukan');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(injectSimulatorConfig(html, simConfig));
  });
}

function createSimulatorHttpServer(options = {}) {
  const defaultApiBase =
    process.env.API_BASE_URL ||
    (process.env.BACKEND_PORT ? `http://localhost:${process.env.BACKEND_PORT}/api` : 'http://localhost:3000/api');
  const simConfig = {
    API_BASE_URL: options.apiBaseUrl || defaultApiBase,
    SIMULATOR_KEY: options.simulatorKey || process.env.SIMULATOR_API_KEY || 'vaxchain-sim-dev-key-2026'
  };

  return http.createServer((req, res) => {
    const parsed = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    let pathname = decodeURIComponent(parsed.pathname);

    if (pathname === '/favicon.ico' || pathname === '/favicon.svg') {
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=3600' });
      res.end(FAVICON_SVG);
      return;
    }

    if (pathname === '/' || pathname === '' || pathname === '/index.html') {
      serveSimulatorIndex(res, simConfig);
      return;
    }

    const filePath = path.resolve(ROOT, '.' + pathname);
    if (!filePath.startsWith(ROOT)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('403 Dilarang');
      return;
    }

    fs.stat(filePath, (err, stats) => {
      if (err || !stats.isFile()) {
        // SPA fallback
        serveSimulatorIndex(res, simConfig);
        return;
      }

      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store'
      });
      fs.createReadStream(filePath).pipe(res);
    });
  });
}

function startSimulatorServer(port = PORT, options = {}) {
  return new Promise((resolve, reject) => {
    const server = createSimulatorHttpServer(options);
    server.listen(port, '::', () => {
      const actualPort = server.address()?.port ?? port;
      console.log('='.repeat(62));
      console.log('  VAXCHAIN ID - PENGATUR SIMULASI SUHU KOTAK PENDINGIN');
      console.log(`  Reachable URL:  http://localhost:${actualPort}`);
      console.log('='.repeat(62));
      resolve(server);
    });
    server.on('error', (err) => {
      if (err.code === 'EAFNOSUPPORT' || err.code === 'EINVAL') {
        const fallback = createSimulatorHttpServer(options);
        fallback.listen(port, '0.0.0.0', () => {
          const actualPort = fallback.address()?.port ?? port;
          console.log(`  SIMULATOR listening on http://localhost:${actualPort} (0.0.0.0)`);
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
    if (!activeServer) {
      process.exit(0);
      return;
    }
    try {
      if (typeof activeServer.closeAllConnections === 'function') {
        activeServer.closeAllConnections();
      }
    } catch (_) {}
    activeServer.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1000).unref();
  };
  process.on('SIGINT', gracefulClose);
  process.on('SIGTERM', gracefulClose);
  process.on('SIGBREAK', gracefulClose);
  process.on('message', (msg) => {
    if (msg === 'shutdown') gracefulClose();
  });

  startSimulatorServer(PORT)
    .then((server) => {
      activeServer = server;
      if (closing) gracefulClose();
    })
    .catch((err) => {
      console.error('[Simulator Fatal]', err);
      process.exit(1);
    });
}

module.exports = { startSimulatorServer };
