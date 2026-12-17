const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { attachGracefulShutdown } = require('../scripts/serverLifecycle');

const PORT = parseInt(process.env.DB_VIEWER_PORT || process.env.PORT || '5175', 10);
const ROOT = path.resolve(__dirname);
const DEFAULT_DB_PATH = path.resolve(__dirname, '../backend/db/vaxchain.sqlite');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml'
};

const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="14" fill="#0f766e"/>
  <ellipse cx="32" cy="20" rx="16" ry="6" fill="none" stroke="#ffffff" stroke-width="4"/>
  <path d="M16 20v24c0 3.3 7.2 6 16 6s16-2.7 16-6V20" fill="none" stroke="#ffffff" stroke-width="4"/>
  <path d="M16 32c0 3.3 7.2 6 16 6s16-2.7 16-6" fill="none" stroke="#fef08a" stroke-width="3.5"/>
</svg>`;

function getDbPath() {
  return process.env.VAXCHAIN_DB_PATH ? path.resolve(process.env.VAXCHAIN_DB_PATH) : DEFAULT_DB_PATH;
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function createDbHandle(dbPath) {
  if (!fs.existsSync(dbPath)) {
    throw new HttpError(503, `File database belum tersedia di: ${dbPath}. Pastikan backend sudah berjalan atau jalankan npm run seed.`);
  }
  const conn = new DatabaseSync(dbPath);
  conn.exec('PRAGMA busy_timeout = 5000;');
  conn.exec('PRAGMA foreign_keys = ON;');
  return conn;
}

function withDb(dbPath, fn) {
  const conn = createDbHandle(dbPath);
  try {
    return fn(conn);
  } finally {
    conn.close();
  }
}

function quoteId(identifier) {
  return `"${String(identifier).replaceAll('"', '""')}"`;
}

function getValidTableNames(conn) {
  const rows = conn
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all();
  return rows.map((r) => r.name);
}

function assertValidTable(conn, tableName) {
  const validTables = getValidTableNames(conn);
  if (!validTables.includes(tableName)) {
    throw new HttpError(404, `Tabel tidak ditemukan: ${tableName}`);
  }
  return tableName;
}

function getTableColumns(conn, tableName) {
  assertValidTable(conn, tableName);
  return conn.prepare(`PRAGMA table_info(${quoteId(tableName)})`).all();
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new HttpError(413, 'Ukuran payload melebihi batas 2 MB.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new HttpError(400, 'Format JSON pada request body tidak valid.'));
      }
    });
    req.on('error', (err) => reject(err));
  });
}

function buildSearchWhere(columns, searchText) {
  const term = String(searchText || '').trim();
  if (!term || columns.length === 0) {
    return { clause: '', params: [] };
  }
  const like = `%${term}%`;
  const parts = columns.map((c) => `CAST(${quoteId(c.name)} AS TEXT) LIKE ?`);
  return {
    clause: `WHERE (${parts.join(' OR ')})`,
    params: columns.map(() => like)
  };
}

function handleGetMeta(dbPath) {
  if (!fs.existsSync(dbPath)) {
    return { dbPath, exists: false, tables: [] };
  }
  return withDb(dbPath, (conn) => {
    const names = getValidTableNames(conn);
    const tables = names.map((name) => {
      const count = conn.prepare(`SELECT COUNT(*) AS cnt FROM ${quoteId(name)}`).get().cnt;
      return { name, rowCount: Number(count) };
    });
    return { dbPath, exists: true, tables };
  });
}

function handleGetTableDetails(dbPath, tableName, searchParams) {
  return withDb(dbPath, (conn) => {
    const columns = getTableColumns(conn, tableName);
    const indexes = conn.prepare(`PRAGMA index_list(${quoteId(tableName)})`).all();
    const foreignKeys = conn.prepare(`PRAGMA foreign_key_list(${quoteId(tableName)})`).all();

    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(searchParams.get('limit') || '50', 10) || 50));
    const offset = (page - 1) * limit;
    const search = searchParams.get('search') || '';
    const { clause, params } = buildSearchWhere(columns, search);

    const total = conn
      .prepare(`SELECT COUNT(*) AS cnt FROM ${quoteId(tableName)} ${clause}`)
      .get(...params).cnt;

    const pkCols = columns.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk);
    const orderExpr = pkCols.length > 0 ? pkCols.map((c) => quoteId(c.name)).join(', ') : 'rowid';

    const rows = conn
      .prepare(
        `SELECT rowid AS __rowid__, * FROM ${quoteId(tableName)} ${clause} ORDER BY ${orderExpr} LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset);

    return {
      table: tableName,
      columns,
      indexes,
      foreignKeys,
      primaryKeys: pkCols.map((c) => c.name),
      rows,
      total: Number(total),
      page,
      limit
    };
  });
}

function handleInsertRow(dbPath, tableName, body) {
  const data = body && typeof body.data === 'object' && body.data !== null ? body.data : null;
  if (!data) throw new HttpError(400, 'Payload harus menyertakan objek "data".');

  return withDb(dbPath, (conn) => {
    const columns = getTableColumns(conn, tableName);
    const validColNames = new Set(columns.map((c) => c.name));
    const entries = Object.entries(data).filter(([col]) => validColNames.has(col));

    if (entries.length === 0) {
      const result = conn.prepare(`INSERT INTO ${quoteId(tableName)} DEFAULT VALUES`).run();
      return { changes: Number(result.changes), lastInsertRowid: Number(result.lastInsertRowid) };
    }

    const colSql = entries.map(([col]) => quoteId(col)).join(', ');
    const placeholders = entries.map(() => '?').join(', ');
    const values = entries.map(([, val]) => val);
    const result = conn
      .prepare(`INSERT INTO ${quoteId(tableName)} (${colSql}) VALUES (${placeholders})`)
      .run(...values);
    return { changes: Number(result.changes), lastInsertRowid: Number(result.lastInsertRowid) };
  });
}

function buildRowLocator(columns, locator) {
  const validColNames = new Set(columns.map((c) => c.name));
  const pkCols = columns.filter((c) => c.pk > 0).map((c) => c.name);

  if (locator && locator.pk && typeof locator.pk === 'object' && pkCols.length > 0) {
    const pairs = pkCols.filter((c) => c in locator.pk).map((c) => [c, locator.pk[c]]);
    if (pairs.length === pkCols.length) {
      return {
        whereSql: pairs.map(([c]) => `${quoteId(c)} = ?`).join(' AND '),
        whereParams: pairs.map(([, v]) => v)
      };
    }
  }

  if (locator && locator.rowid !== undefined && locator.rowid !== null) {
    return { whereSql: 'rowid = ?', whereParams: [locator.rowid] };
  }

  if (locator && locator.where && typeof locator.where === 'object') {
    const pairs = Object.entries(locator.where).filter(([c]) => validColNames.has(c));
    if (pairs.length > 0) {
      return {
        whereSql: pairs.map(([c]) => `${quoteId(c)} = ?`).join(' AND '),
        whereParams: pairs.map(([, v]) => v)
      };
    }
  }

  throw new HttpError(400, 'Penanda baris (pk atau rowid) wajib disertakan.');
}

function handleUpdateRow(dbPath, tableName, body) {
  const data = body && typeof body.data === 'object' && body.data !== null ? body.data : null;
  if (!data) throw new HttpError(400, 'Payload harus menyertakan objek "data".');

  return withDb(dbPath, (conn) => {
    const columns = getTableColumns(conn, tableName);
    const validColNames = new Set(columns.map((c) => c.name));
    const updates = Object.entries(data).filter(([col]) => validColNames.has(col));
    if (updates.length === 0) {
      throw new HttpError(400, 'Tidak ada kolom valid yang diperbarui.');
    }

    const { whereSql, whereParams } = buildRowLocator(columns, body);
    const setSql = updates.map(([col]) => `${quoteId(col)} = ?`).join(', ');
    const setParams = updates.map(([, val]) => val);

    const result = conn
      .prepare(`UPDATE ${quoteId(tableName)} SET ${setSql} WHERE ${whereSql}`)
      .run(...setParams, ...whereParams);
    return { changes: Number(result.changes) };
  });
}

function handleDeleteRow(dbPath, tableName, body) {
  return withDb(dbPath, (conn) => {
    const columns = getTableColumns(conn, tableName);
    const { whereSql, whereParams } = buildRowLocator(columns, body);
    const result = conn
      .prepare(`DELETE FROM ${quoteId(tableName)} WHERE ${whereSql}`)
      .run(...whereParams);
    return { changes: Number(result.changes) };
  });
}

function handleRunQuery(dbPath, body) {
  const rawSql = String(body?.sql || '').trim();
  if (!rawSql) {
    throw new HttpError(400, 'Query SQL tidak boleh kosong.');
  }

  const trimmed = rawSql.replace(/;+\s*$/, '');
  const startedAt = performance.now();

  return withDb(dbPath, (conn) => {
    try {
      const stmt = conn.prepare(trimmed);
      const cols = stmt.columns();
      if (cols.length > 0) {
        const rows = stmt.all();
        const durationMs = Number((performance.now() - startedAt).toFixed(2));
        return {
          mode: 'rows',
          columns: cols.map((c) => c.name),
          rows,
          rowCount: rows.length,
          durationMs
        };
      }
      const info = stmt.run();
      const durationMs = Number((performance.now() - startedAt).toFixed(2));
      return {
        mode: 'exec',
        changes: Number(info.changes ?? 0),
        lastInsertRowid: Number(info.lastInsertRowid ?? 0),
        durationMs
      };
    } catch (err) {
      if (String(err.message || '').includes('more than one statement')) {
        conn.exec(rawSql);
        const durationMs = Number((performance.now() - startedAt).toFixed(2));
        return {
          mode: 'exec',
          changes: 0,
          lastInsertRowid: 0,
          multiStatement: true,
          durationMs
        };
      }
      throw new HttpError(400, err.message || 'Query SQLite gagal dijalankan.');
    }
  });
}

async function routeApiRequest(req, res, pathname, searchParams, dbPath) {
  if (req.method === 'GET' && pathname === '/api/meta') {
    return sendJson(res, 200, { success: true, data: handleGetMeta(dbPath) });
  }

  if (req.method === 'POST' && pathname === '/api/query') {
    const body = await readJsonBody(req);
    return sendJson(res, 200, { success: true, data: handleRunQuery(dbPath, body) });
  }

  const tableMatch = /^\/api\/tables\/([^/]+)$/.exec(pathname);
  if (req.method === 'GET' && tableMatch) {
    const tableName = decodeURIComponent(tableMatch[1]);
    return sendJson(res, 200, { success: true, data: handleGetTableDetails(dbPath, tableName, searchParams) });
  }

  const rowsMatch = /^\/api\/tables\/([^/]+)\/rows$/.exec(pathname);
  if (rowsMatch) {
    const tableName = decodeURIComponent(rowsMatch[1]);
    const body = await readJsonBody(req);
    if (req.method === 'POST') {
      return sendJson(res, 201, { success: true, data: handleInsertRow(dbPath, tableName, body) });
    }
    if (req.method === 'PATCH') {
      return sendJson(res, 200, { success: true, data: handleUpdateRow(dbPath, tableName, body) });
    }
    if (req.method === 'DELETE') {
      return sendJson(res, 200, { success: true, data: handleDeleteRow(dbPath, tableName, body) });
    }
  }

  throw new HttpError(404, `Endpoint API tidak ditemukan: ${req.method} ${pathname}`);
}

function serveStaticFile(res, pathname) {
  const relPath = pathname === '/' || pathname === '' || pathname === '/index.html' ? 'index.html' : pathname.replace(/^\/+/, '');
  const filePath = path.resolve(ROOT, relPath);
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('403 Dilarang');
    return;
  }
  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Berkas tidak ditemukan');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store'
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

function createDbViewerServer(options = {}) {
  const dbPath = options.dbPath ? path.resolve(options.dbPath) : getDbPath();

  return http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'no-referrer');

    const parsed = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = decodeURIComponent(parsed.pathname);

    if (pathname === '/favicon.ico' || pathname === '/favicon.svg') {
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=3600' });
      res.end(FAVICON_SVG);
      return;
    }

    if (pathname.startsWith('/api/')) {
      try {
        await routeApiRequest(req, res, pathname, parsed.searchParams, dbPath);
      } catch (err) {
        const status = err instanceof HttpError ? err.status : 500;
        sendJson(res, status, { success: false, message: err.message || 'Kesalahan internal SQLite Viewer.' });
      }
      return;
    }

    serveStaticFile(res, pathname);
  });
}

function startDbViewerServer(port = PORT, options = {}) {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DB_VIEWER !== '1') {
    return Promise.reject(new Error('DB Viewer dinonaktifkan pada NODE_ENV=production.'));
  }
  return new Promise((resolve, reject) => {
    const server = createDbViewerServer(options);
    server.listen(port, '::', () => {
      const actualPort = server.address()?.port ?? port;
      console.log('='.repeat(62));
      console.log('  VAXCHAIN ID - SQLITE DATABASE VIEWER (LOCAL DEV)');
      console.log(`  Reachable URL:  http://localhost:${actualPort}`);
      console.log(`  SQLite File:    ${options.dbPath || getDbPath()}`);
      console.log('='.repeat(62));
      resolve(server);
    });
    server.on('error', (err) => {
      if (err.code === 'EAFNOSUPPORT' || err.code === 'EINVAL') {
        const fallback = createDbViewerServer(options);
        fallback.listen(port, '0.0.0.0', () => {
          const actualPort = fallback.address()?.port ?? port;
          console.log(`  DB-VIEWER listening on http://localhost:${actualPort} (0.0.0.0)`);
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
  attachGracefulShutdown(() => startDbViewerServer(PORT), { label: 'DB-Viewer' });
}

module.exports = { createDbViewerServer, startDbViewerServer };
