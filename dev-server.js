const http = require('http');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');

let PORT = parseInt(process.env.PORT, 10) || 5173;
const ROOT = path.resolve(__dirname);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf'
};

const sseClients = new Set();

const liveReloadScript = `
<script>
(() => {
  try {
    const es = new EventSource('/dev-live-reload');
    es.onmessage = (e) => {
      if (e.data === 'reload') {
        console.log('[DevServer] File changed, reloading...');
        window.location.reload();
      }
    };
  } catch (err) {}
})();
</script>
`;

function notifyReload() {
  for (const client of Array.from(sseClients)) {
    try {
      client.write('data: reload\n\n', (err) => {
        if (err) sseClients.delete(client);
      });
    } catch (e) {
      sseClients.delete(client);
    }
  }
}

process.on('uncaughtException', (err) => {
  if (err.code === 'ECONNRESET' || err.code === 'EPIPE' || err.code === 'ERR_STREAM_DESTROYED') return;
  console.warn('[DevServer] Warning:', err.message);
});

// Watch directory for hot reload
let debounceTimer = null;
try {
  fs.watch(ROOT, { recursive: true }, (eventType, filename) => {
    if (!filename) return;
    const lower = filename.toLowerCase();
    if (
      lower.includes('.git') ||
      lower.includes('.chrome_test_profile') ||
      lower.includes('node_modules') ||
      lower.endsWith('.tmp') ||
      lower.startsWith('~$')
    ) {
      return;
    }
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      console.log(`[DevServer] Change detected: ${filename} -> Reloading browser...`);
      notifyReload();
    }, 150);
  });
} catch (err) {
  console.warn('[DevServer] fs.watch error:', err.message);
}

const server = http.createServer((req, res) => {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  let pathname = decodeURIComponent(parsedUrl.pathname);

  // Live reload SSE endpoint
  if (pathname === '/dev-live-reload') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'Access-Control-Allow-Origin': '*'
    });
    res.write(': connected\n\n');
    sseClients.add(res);

    res.on('error', () => { sseClients.delete(res); });
    req.on('close', () => {
      sseClients.delete(res);
    });
    return;
  }

  // Route to file
  if (pathname === '/' || pathname === '') {
    pathname = '/index.html';
  }

  const filePath = path.join(ROOT, pathname);

  // Security: prevent path traversal outside root
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('403 Forbidden');
    return;
  }

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`404 Not Found: ${pathname}`);
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    if (ext === '.html') {
      fs.readFile(filePath, 'utf8', (readErr, content) => {
        if (readErr) {
          res.writeHead(500, { 'Content-Type': 'text/plain' });
          res.end('500 Internal Server Error');
          return;
        }

        // Inject live reload script
        const injected = content.includes('</body>')
          ? content.replace('</body>', `${liveReloadScript}</body>`)
          : content + liveReloadScript;

        res.writeHead(200, {
          'Content-Type': contentType,
          'Cache-Control': 'no-store'
        });
        res.end(injected);
      });
    } else {
      res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': 'no-store'
      });
      fs.createReadStream(filePath).pipe(res);
    }
  });
});

function startServer(port) {
  server.listen(port, () => {
    const url = `http://localhost:${port}`;
    console.log('\n======================================================');
    console.log('  🚀 VaxChain ID - Development Server Active');
    console.log(`  🌐 Local:   ${url}`);
    console.log(`  🌐 Network: http://127.0.0.1:${port}`);
    console.log('  ⚡ Live Reload: Aktif (Auto-reload saat file diubah)');
    console.log('======================================================\n');

    // Buka browser secara otomatis
    const openCmd = process.platform === 'win32' ? `start ${url}` : process.platform === 'darwin' ? `open ${url}` : `xdg-open ${url}`;
    exec(openCmd, (e) => {
      if (e) console.log(`Buka tautan ini di browser: ${url}`);
    });
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.log(`Port ${port} sedang digunakan, mencoba port ${port + 1}...`);
      startServer(port + 1);
    } else {
      console.error('Server error:', err);
    }
  });
}

startServer(PORT);
