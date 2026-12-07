const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = parseInt(process.env.FRONTEND_PORT || process.env.PORT || '5173', 10);
const ROOT = path.resolve(__dirname);
const HTML5_QRCODE_BUNDLE = path.resolve(ROOT, '..', 'node_modules', 'html5-qrcode', 'html5-qrcode.min.js');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg'
};

const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="14" fill="#0d9488"/>
  <path d="M22 22l10 22 10-22" fill="none" stroke="#ffffff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="48" cy="18" r="5" fill="#fef08a"/>
</svg>`;

function injectFrontendConfig(html, apiBaseUrl) {
  const scriptTag = `<script>window.__VAXCHAIN_API_BASE__ = ${JSON.stringify(apiBaseUrl)};</script>`;
  if (html.includes('</head>')) {
    return html.replace('</head>', `  ${scriptTag}\n</head>`);
  }
  return `${scriptTag}\n${html}`;
}

function serveFrontendIndex(res, apiBaseUrl) {
  const indexPath = path.join(ROOT, 'index.html');
  fs.readFile(indexPath, 'utf8', (readErr, html) => {
    if (readErr) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('500 Kesalahan Server');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(injectFrontendConfig(html, apiBaseUrl));
  });
}

function createFrontendHttpServer(options = {}) {
  const defaultApiBase =
    process.env.API_BASE_URL ||
    (process.env.BACKEND_PORT ? `http://localhost:${process.env.BACKEND_PORT}/api` : 'http://localhost:3000/api');
  const apiBaseUrl = options.apiBaseUrl || defaultApiBase;

  return http.createServer((req, res) => {
    const parsed = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    let pathname = decodeURIComponent(parsed.pathname);

    if (pathname === '/favicon.ico' || pathname === '/favicon.svg') {
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=3600' });
      res.end(FAVICON_SVG);
      return;
    }

    if (pathname === '/vendor/html5-qrcode.min.js') {
      fs.readFile(HTML5_QRCODE_BUNDLE, (readErr, bundle) => {
        if (readErr) {
          console.error('[Frontend Asset]', readErr);
          res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('500 Gagal memuat pemindai barcode');
          return;
        }
        res.writeHead(200, { 'Content-Type': MIME_TYPES['.js'], 'Cache-Control': 'no-store' });
        res.end(bundle);
      });
      return;
    }

    if (pathname === '/' || pathname === '' || pathname === '/index.html') {
      serveFrontendIndex(res, apiBaseUrl);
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
        // If requesting an asset extension that doesn't exist, return 404 cleanly
        const reqExt = path.extname(pathname).toLowerCase();
        if (reqExt && reqExt !== '.html') {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end(`404 Berkas tidak ditemukan: ${pathname}`);
          return;
        }
        serveFrontendIndex(res, apiBaseUrl);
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

function startFrontendServer(port = PORT, options = {}) {
  return new Promise((resolve, reject) => {
    const server = createFrontendHttpServer(options);
    server.listen(port, '::', () => {
      const actualPort = server.address()?.port ?? port;
      console.log('='.repeat(62));
      console.log('  VAXCHAIN ID - PORTAL OPERASIONAL VAKSIN');
      console.log(`  Reachable URL:  http://localhost:${actualPort}`);
      console.log('='.repeat(62));
      resolve(server);
    });
    server.on('error', (err) => {
      if (err.code === 'EAFNOSUPPORT' || err.code === 'EINVAL') {
        const fallback = createFrontendHttpServer(options);
        fallback.listen(port, '0.0.0.0', () => {
          const actualPort = fallback.address()?.port ?? port;
          console.log(`  FRONTEND listening on http://localhost:${actualPort} (0.0.0.0)`);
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

  startFrontendServer(PORT)
    .then((server) => {
      activeServer = server;
      if (closing) gracefulClose();
    })
    .catch((err) => {
      console.error('[Frontend Fatal]', err);
      process.exit(1);
    });
}

module.exports = { startFrontendServer };
