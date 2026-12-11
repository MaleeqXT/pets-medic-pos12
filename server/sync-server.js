'use strict';
// Pets Medic online sync server.
//
// Each branch PC sends the rows of its own books that are new or changed since its last send;
// the owner's Admin PC fetches them and keeps a live copy of every branch. The server only
// stores and passes on rows: it never adds up money, never changes an entry, and cannot post
// anything into anyone's books. Every branch keeps working on its own PC when the internet is off.
//
// Keys: every branch PC has its own key (it can only send as that branch) and the Admin has one
// key that can read every branch. Keys live in data/config.json; only a hash of the key that was
// sent is compared, in constant time.
//
// Run:   node sync-server.js init ST QR BH KT    makes data/config.json with new keys (prints them once)
//        node sync-server.js                     starts the server (port from config, default 8787)
// Put it behind HTTPS (Caddy does this in two lines, see README.md). The app refuses plain http
// except on this computer (localhost), so the books never travel unencrypted.

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');

const MAX_BODY = 40 * 1024 * 1024; // 40 MB after unzipping; the app sends far smaller batches
const PULL_LIMIT = 5000;
const CODE_RE = /^[A-Z0-9](?:[A-Z0-9]|-(?=[A-Z0-9])){0,7}$/;

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const sameKey = (given, stored) => {
  if (!given || !stored) return false;
  return crypto.timingSafeEqual(sha(given), sha(stored));
};
const newKey = () => crypto.randomBytes(24).toString('base64url');

function openStore(file) {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS branches (
      code TEXT PRIMARY KEY,
      epoch INTEGER NOT NULL,
      schema_sig TEXT NOT NULL,
      schema TEXT NOT NULL,
      info TEXT,
      last_seen TEXT
    );
    CREATE TABLE IF NOT EXISTS rows (
      code TEXT NOT NULL,
      tbl TEXT NOT NULL,
      rid INTEGER NOT NULL,
      data TEXT,
      seq INTEGER NOT NULL,
      PRIMARY KEY (code, tbl, rid)
    );
    CREATE INDEX IF NOT EXISTS rows_by_seq ON rows (code, seq);
    CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL);
    INSERT OR IGNORE INTO meta (k, v) VALUES ('seq', 0);
  `);
  return db;
}

// The server itself, without the command line: used by the tests too.
function createSyncServer({ dataDir, config }) {
  fs.mkdirSync(dataDir, { recursive: true });
  const store = openStore(path.join(dataDir, 'sync.sqlite'));
  const q = {
    branch: store.prepare('SELECT * FROM branches WHERE code = ?'),
    allBranches: store.prepare('SELECT * FROM branches ORDER BY code'),
    nextSeq: store.prepare("UPDATE meta SET v = v + 1 WHERE k = 'seq' RETURNING v"),
    upsert: store.prepare(
      'INSERT INTO rows (code, tbl, rid, data, seq) VALUES (?, ?, ?, ?, ?) ' +
        'ON CONFLICT (code, tbl, rid) DO UPDATE SET data = excluded.data, seq = excluded.seq',
    ),
    wipe: store.prepare('DELETE FROM rows WHERE code = ?'),
    saveBranch: store.prepare(
      'INSERT INTO branches (code, epoch, schema_sig, schema, info, last_seen) VALUES (@code, @epoch, @schema_sig, @schema, @info, @last_seen) ' +
        'ON CONFLICT (code) DO UPDATE SET epoch = @epoch, schema_sig = @schema_sig, schema = @schema, info = @info, last_seen = @last_seen',
    ),
    seen: store.prepare('UPDATE branches SET info = ?, last_seen = ? WHERE code = ?'),
    pull: store.prepare(
      'SELECT seq, tbl, rid, data FROM rows WHERE code = ? AND seq > ? ORDER BY seq LIMIT ?',
    ),
    maxSeq: store.prepare('SELECT max(seq) m FROM rows WHERE code = ?'),
  };

  const branchOfKey = (key) =>
    Object.entries(config.branches || {}).find(([, k]) => sameKey(key, k))?.[0] || null;
  const isAdmin = (key) => sameKey(key, config.admin);

  // A branch sends rows. Returns { ok, epoch } or { reset: true } when the branch must start over
  // (first contact, a new app version changed the tables, or the server lost its copy).
  const push = store.transaction((code, body) => {
    const now = new Date().toISOString();
    const info = JSON.stringify(body.info || {});
    let b = q.branch.get(code);
    if (body.reset) {
      if (!Array.isArray(body.schema) || !body.schemaSig) throw httpError(400, 'schema missing');
      q.wipe.run(code);
      b = {
        code,
        epoch: (b ? b.epoch : 0) + 1,
        schema_sig: body.schemaSig,
        schema: JSON.stringify({ version: body.schemaVersion || 0, items: body.schema }),
        info,
        last_seen: now,
      };
      q.saveBranch.run(b);
    } else if (!b || b.epoch !== body.epoch || b.schema_sig !== body.schemaSig) {
      return { reset: true };
    }
    for (const r of body.rows || []) {
      if (!Array.isArray(r) || typeof r[0] !== 'string' || !Number.isInteger(r[1]))
        throw httpError(400, 'bad row');
      const seq = q.nextSeq.get().v;
      q.upsert.run(code, r[0], r[1], r[2] == null ? null : JSON.stringify(r[2]), seq);
    }
    q.seen.run(info, now, code);
    return { ok: true, epoch: b.epoch, received: (body.rows || []).length };
  });

  function branchView(b) {
    return {
      code: b.code,
      epoch: b.epoch,
      schemaSig: b.schema_sig,
      schema: JSON.parse(b.schema),
      info: b.info ? JSON.parse(b.info) : {},
      lastSeen: b.last_seen,
      lastSeq: q.maxSeq.get(b.code).m || 0,
    };
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const key = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (req.method === 'GET' && url.pathname === '/v1/health') return send(res, 200, { ok: true });

    if (req.method === 'POST' && url.pathname === '/v1/push') {
      const code = branchOfKey(key);
      if (!code) throw httpError(401, 'This key is not a branch key');
      const body = await readJson(req);
      if (body.code !== code)
        throw httpError(403, `This key belongs to branch ${code}, not ${body.code}`);
      return send(res, 200, push(code, body));
    }

    if (req.method === 'GET' && url.pathname === '/v1/branches') {
      if (!isAdmin(key)) throw httpError(401, 'Admin key needed');
      return send(res, 200, { branches: q.allBranches.all().map(branchView) });
    }

    if (req.method === 'GET' && url.pathname === '/v1/pull') {
      if (!isAdmin(key)) throw httpError(401, 'Admin key needed');
      const code = String(url.searchParams.get('code') || '');
      if (!CODE_RE.test(code)) throw httpError(400, 'branch code missing');
      const b = q.branch.get(code);
      if (!b) throw httpError(404, 'No data from that branch yet');
      const since = Math.max(0, Number(url.searchParams.get('since')) || 0);
      const limit = Math.min(
        PULL_LIMIT,
        Math.max(1, Number(url.searchParams.get('limit')) || PULL_LIMIT),
      );
      const rows = q.pull
        .all(code, since, limit)
        .map((r) => [r.seq, r.tbl, r.rid, r.data == null ? null : JSON.parse(r.data)]);
      return send(res, 200, { branch: branchView(b), rows, more: rows.length === limit }, req);
    }
    throw httpError(404, 'Not found');
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) =>
      send(res, e.status || 500, { error: e.status ? e.message : 'Server error' }),
    );
  });
  server.on('close', () => store.close());
  return server;
}

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let stream = req;
    if (/gzip/i.test(req.headers['content-encoding'] || '')) stream = req.pipe(zlib.createGunzip());
    const parts = [];
    let size = 0;
    stream.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(httpError(413, 'Too much in one send'));
        req.destroy();
      } else parts.push(c);
    });
    stream.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}'));
      } catch {
        reject(httpError(400, 'Not JSON'));
      }
    });
    stream.on('error', () => reject(httpError(400, 'Could not read the send')));
  });
}

function send(res, status, obj, req) {
  let body = Buffer.from(JSON.stringify(obj));
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  if (req && body.length > 2048 && /gzip/.test(req.headers['accept-encoding'] || '')) {
    body = zlib.gzipSync(body);
    headers['Content-Encoding'] = 'gzip';
  }
  res.writeHead(status, headers);
  res.end(body);
}

// ---------- command line ----------
if (require.main === module) {
  const dataDir = path.join(__dirname, 'data');
  const cfgFile = path.join(dataDir, 'config.json');
  const [cmd, ...codes] = process.argv.slice(2);
  if (cmd === 'init') {
    if (fs.existsSync(cfgFile)) {
      console.error(
        'data/config.json already exists. Delete it first to make new keys (every PC then needs its new key).',
      );
      process.exit(1);
    }
    const list = (codes.length ? codes : ['ST', 'QR', 'BH', 'KT']).map((c) => c.toUpperCase());
    if (!list.every((c) => CODE_RE.test(c)))
      throw new Error('Branch codes use letters, digits, and internal dashes, e.g. ST or AH-39899');
    const config = {
      port: 8787,
      admin: newKey(),
      branches: Object.fromEntries(list.map((c) => [c, newKey()])),
    };
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(cfgFile, JSON.stringify(config, null, 2), { mode: 0o600 });
    console.log('Keys made. Type each one into that PC: Admin → Settings → This PC → Online sync.');
    console.log('Keep this list private; anyone with the Admin key can read every branch.\n');
    console.log(`Admin (owner's PC, "receive all branches"): ${config.admin}`);
    for (const [c, k] of Object.entries(config.branches))
      console.log(`Branch ${c.padEnd(3)} ("this PC sends"):           ${k}`);
  } else {
    if (!fs.existsSync(cfgFile)) {
      console.error('No data/config.json yet. Run: node sync-server.js init ST QR BH KT');
      process.exit(1);
    }
    const config = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
    const port = Number(process.env.PORT) || config.port || 8787;
    createSyncServer({ dataDir, config }).listen(port, '127.0.0.1', () =>
      console.log(
        `Pets Medic sync server on 127.0.0.1:${port} (put HTTPS in front, see README.md)`,
      ),
    );
  }
}

module.exports = { createSyncServer, newKey };
