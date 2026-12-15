const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dbPath = path.join(os.tmpdir(), `vaxchain_pbi_test_${process.pid}_${Date.now()}.sqlite`);
process.env.VAXCHAIN_DB_PATH = dbPath;
process.env.NODE_ENV = 'test';

const { seedDatabase } = require('../../backend/seeders/seed_initial_data');
const { startBackendServer } = require('../../backend/server');
const { db } = require('../../backend/config/database');

async function createPbiTestServer() {
  seedDatabase({ reset: true });
  const server = await startBackendServer(0);
  const baseUrl = `http://127.0.0.1:${server.address().port}/api`;

  async function api(method, urlPath, body = null, token = null, extraHeaders = {}) {
    const headers = { 'Content-Type': 'application/json', ...extraHeaders };
    if (token) headers.Authorization = `Bearer ${token}`;

    const response = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers,
      body: body === null ? undefined : JSON.stringify(body)
    });

    const responseBody = await response.json();
    return { status: response.status, body: responseBody };
  }

  async function login(identifier) {
    const result = await api('POST', '/auth/login', {
      identifier,
      password: 'Password123!'
    });
    if (result.status !== 200) {
      throw new Error(`Login failed for ${identifier}: ${JSON.stringify(result.body)}`);
    }
    return result.body.token;
  }

  async function close() {
    server.closeAllConnections?.();
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    db.close();
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        fs.unlinkSync(dbPath + suffix);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
  }

  return { api, login, db, close };
}

module.exports = { createPbiTestServer };
