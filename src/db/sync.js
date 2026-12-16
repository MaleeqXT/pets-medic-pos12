'use strict';
// Online sync: the three clinics (and any other branch PC) send their books to the owner's Admin
// whenever there is internet, and keep working on their own PC when there is none.
//
// At a branch PC  collectChanges() finds what is new since the last send:
//                   - entry tables are append-only (a trigger refuses UPDATE), so "every row after
//                     the last one sent" is all there is to send; the last row sent is checked
//                     each time, so a restored backup is noticed and everything is sent again;
//                   - the few editable tables (products, customers, settings, staff…) are small,
//                     so every row is compared with what was sent last time (hash per row).
//                 pushOnce() sends that in batches to the sync server (server/sync-server.js).
//                 Sending twice does no harm: the server keeps one copy of each row.
// At the Admin    pullOnce() fetches every other branch's rows and keeps a live copy of each in
//                 userData/branches/<CODE>.sqlite: the same place, and the same shape (with
//                 export_info), as a branch file brought in by hand. So every group report,
//                 the Day book and the explain panel read the live copies without any change.
//
// Nothing here posts into anyone's books. A branch's rows only ever land in that branch's copy.
// PIN hashes are not sent (the copies do not need them).

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const { migrate } = require('./connection');
const branches = require('./branches');

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const NOT_SENT = { users: ['pin_hash'] };
const BATCH_ROWS = 2000;

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const rowHash = (data) => sha(JSON.stringify(data)).slice(0, 20);

// ---------- what is in the database ----------
// Every table of the books, and whether it is append-only (an UPDATE trigger that always refuses).
function tablesOf(db) {
  const triggers = db
    .prepare("SELECT tbl_name, sql FROM sqlite_master WHERE type = 'trigger'")
    .all();
  return db
    .prepare(
      "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all()
    .filter((t) => !/WITHOUT\s+ROWID/i.test(t.sql))
    .map((t) => ({
      name: t.name,
      appendOnly: triggers.some(
        (g) =>
          g.tbl_name === t.name &&
          /BEFORE\s+UPDATE/i.test(g.sql) &&
          /RAISE\s*\(\s*ABORT/i.test(g.sql) &&
          !/\bWHEN\b/i.test(g.sql),
      ),
    }));
}

// The tables and indexes, so the Admin can build an empty copy with the same shape.
function schemaOf(db) {
  const items = db
    .prepare(
      "SELECT type, name, tbl_name AS tbl, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND type IN ('table', 'index') ORDER BY type DESC, name",
    )
    .all();
  const version = db.pragma('user_version', { simple: true });
  return { version, items, sig: sha(JSON.stringify([version, items])).slice(0, 32) };
}

// A row as it travels: blobs as base64, PIN hashes left out.
function encodeRow(table, row) {
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    if (k === '__rid' || (NOT_SENT[table] || []).includes(k)) continue;
    out[k] = Buffer.isBuffer(v) ? { $b: v.toString('base64') } : v;
  }
  return out;
}
const decodeValue = (v) =>
  v && typeof v === 'object' && typeof v.$b === 'string' ? Buffer.from(v.$b, 'base64') : v;

// ---------- at the branch: what to send ----------
// state = what was sent last time ({ epoch, schemaSig, tables }), or null the first time.
// Returns { reset, schema, rows: [[table, rowid, data | null]], next } where next becomes the
// state once the server has taken every row.
function collectChanges(db, state) {
  const schema = schemaOf(db);
  const fresh = !state || !state.epoch || state.schemaSig !== schema.sig;
  const next = { epoch: fresh ? 0 : state.epoch, schemaSig: schema.sig, tables: {} };
  const rows = [];
  for (const t of tablesOf(db)) {
    const prev = fresh ? null : (state.tables || {})[t.name];
    const after = db.prepare(
      `SELECT rowid AS "__rid", * FROM "${t.name}" WHERE rowid > ? ORDER BY rowid`,
    );
    if (t.appendOnly) {
      let last = prev && prev.mode === 'append' ? prev.last : 0;
      let lastHash = last ? prev.lastHash : null;
      if (last) {
        // The last row sent must still be there unchanged; if not (a backup was restored), start over.
        const r = db
          .prepare(`SELECT rowid AS "__rid", * FROM "${t.name}" WHERE rowid = ?`)
          .get(last);
        if (!r || rowHash(encodeRow(t.name, r)) !== lastHash) return collectChanges(db, null);
      }
      for (const r of after.iterate(last)) {
        const data = encodeRow(t.name, r);
        rows.push([t.name, r.__rid, data]);
        last = r.__rid;
        lastHash = rowHash(data);
      }
      next.tables[t.name] = { mode: 'append', last, lastHash };
    } else {
      const old = prev && prev.mode === 'hash' ? prev.hashes : {};
      const hashes = {};
      for (const r of after.iterate(0)) {
        const data = encodeRow(t.name, r);
        const h = rowHash(data);
        hashes[r.__rid] = h;
        if (old[r.__rid] !== h) rows.push([t.name, r.__rid, data]);
      }
      for (const rid of Object.keys(old))
        if (!(rid in hashes)) rows.push([t.name, Number(rid), null]);
      next.tables[t.name] = { mode: 'hash', hashes };
    }
  }
  return { reset: fresh, schema, rows, next };
}

// ---------- talking to the server ----------
class SyncError extends Error {
  constructor(message, { status = 0, offline = false } = {}) {
    super(message);
    this.status = status;
    this.offline = offline;
  }
}

// Plain http only to this computer (testing); everything else must be https.
function checkServer(server) {
  let u;
  try {
    u = new URL(String(server || '').trim());
  } catch {
    throw new SyncError('The server address is not valid (it starts with https://)');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local))
    throw new SyncError(
      'The server address must start with https:// so the books travel encrypted',
    );
  return u.origin;
}

async function call(fetchFn, method, url, key, body) {
  let res;
  try {
    res = await fetchFn(url, {
      method,
      headers: {
        Authorization: `Bearer ${key}`,
        'Accept-Encoding': 'gzip',
        ...(body ? { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' } : {}),
      },
      body: body ? zlib.gzipSync(JSON.stringify(body)) : undefined,
      signal: AbortSignal.timeout(90000),
    });
  } catch (e) {
    throw new SyncError('No internet or the server is not reachable', { offline: true });
  }
  const j = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new SyncError(j.error || `The server answered ${res.status}`, { status: res.status });
  return j;
}

// Sends everything new. Returns { state, sent, reset } (state to keep for next time).
async function pushOnce(
  { db, server, key, state, appVersion, fetchFn = fetch, batchRows = BATCH_ROWS },
  again = false,
) {
  const origin = checkServer(server);
  if (!key) throw new SyncError("This PC's key is not set");
  const c = collectChanges(db, state);
  const me = branches.thisBranch(db);
  const info = branches.branchInfo(db, { appVersion });
  let epoch = c.next.epoch;
  const batches = [];
  for (let i = 0; i < c.rows.length; i += batchRows) batches.push(c.rows.slice(i, i + batchRows));
  if (!batches.length) batches.push([]); // still tells the server "this branch is online"
  for (let i = 0; i < batches.length; i++) {
    const first = i === 0;
    const r = await call(fetchFn, 'POST', `${origin}/v1/push`, key, {
      code: me.code,
      epoch,
      schemaSig: c.schema.sig,
      schemaVersion: c.schema.version,
      reset: c.reset && first,
      schema: c.reset && first ? c.schema.items : undefined,
      info,
      rows: batches[i],
    });
    if (r.reset) {
      // The server has no (or an older) copy of this branch: send everything again, once.
      if (again || c.reset) throw new SyncError('The server would not take this branch');
      return pushOnce({ db, server, key, state: null, appVersion, fetchFn, batchRows }, true);
    }
    epoch = r.epoch;
  }
  c.next.epoch = epoch;
  return { state: c.next, sent: c.rows.length, reset: c.reset };
}

// ---------- at the Admin: live copies ----------
const isoToLocal = (iso) => {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 23)
    .replace('T', ' ');
};

function readSyncInfo(file) {
  if (!fs.existsSync(file)) return null;
  const x = new Database(file, { readonly: true });
  try {
    const has = (t) =>
      x.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
    const info = has('export_info')
      ? JSON.parse(
          x.prepare("SELECT value FROM export_info WHERE key = 'info'").get()?.value || 'null',
        )
      : null;
    const sync = has('sync_info')
      ? JSON.parse(
          x.prepare("SELECT value FROM sync_info WHERE key = 'sync'").get()?.value || 'null',
        )
      : null;
    return { info, sync };
  } catch {
    return null;
  } finally {
    x.close();
  }
}

function applyRows(x, rows) {
  const stmts = new Map();
  const stmt = (sql) => {
    if (!stmts.has(sql)) stmts.set(sql, x.prepare(sql));
    return stmts.get(sql);
  };
  x.transaction(() => {
    for (const [, table, rid, data] of rows) {
      if (!NAME_RE.test(table) || !Number.isInteger(rid))
        throw new Error('bad row from the server');
      if (data == null) {
        stmt(`DELETE FROM "${table}" WHERE rowid = ?`).run(rid);
        continue;
      }
      const cols = Object.keys(data);
      if (!cols.every((c) => NAME_RE.test(c))) throw new Error('bad column from the server');
      stmt(
        `INSERT OR REPLACE INTO "${table}" (rowid${cols.map((c) => `, "${c}"`).join('')}) VALUES (?${', ?'.repeat(cols.length)})`,
      ).run(rid, ...cols.map((c) => decodeValue(data[c])));
    }
  })();
}

function writeInfo(x, b, seq) {
  const info = {
    ...branches.branchInfo(x, { appVersion: b.info?.app, exportedAt: isoToLocal(b.lastSeen) }),
    live: true,
  };
  x.exec('CREATE TABLE IF NOT EXISTS export_info (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  x.exec('CREATE TABLE IF NOT EXISTS sync_info (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  x.prepare("INSERT OR REPLACE INTO export_info (key, value) VALUES ('info', ?)").run(
    JSON.stringify(info),
  );
  x.prepare("INSERT OR REPLACE INTO sync_info (key, value) VALUES ('sync', ?)").run(
    JSON.stringify({ epoch: b.epoch, schemaSig: b.schemaSig, seq, lastSeen: b.lastSeen }),
  );
  return info;
}

async function pullAll(fetchFn, origin, key, code, since, onRows) {
  let seq = since;
  for (;;) {
    const r = await call(fetchFn, 'GET', `${origin}/v1/pull?code=${code}&since=${seq}`, key);
    if (r.rows.length) {
      onRows(r.rows);
      seq = r.rows[r.rows.length - 1][0];
    }
    if (!r.more) return { seq, branch: r.branch };
  }
}

// Builds a branch's live copy from nothing (first time, or after the branch started over).
async function rebuild({ fetchFn, origin, key, b, target }) {
  const tmp = `${target}.building`;
  fs.rmSync(tmp, { force: true });
  let x = new Database(tmp);
  let seq;
  try {
    x.pragma('journal_mode = DELETE');
    x.pragma('foreign_keys = OFF');
    for (const it of b.schema.items) {
      if (!NAME_RE.test(it.name)) throw new Error('bad table name from the server');
      if (it.type === 'table') x.exec(it.sql);
      else x.exec(it.sql.replace(/^CREATE\s+UNIQUE\s+INDEX/i, 'CREATE INDEX'));
    }
    x.pragma(`user_version = ${Number(b.schema.version) || 0}`);
    ({ seq } = await pullAll(fetchFn, origin, key, b.code, 0, (rows) => applyRows(x, rows)));
    writeInfo(x, b, seq);
    x.close();
    x = new Database(tmp);
    migrate(x); // a branch on an older app is brought up to this app's tables
    x.pragma('journal_mode = DELETE');
  } catch (e) {
    x.close();
    fs.rmSync(tmp, { force: true });
    throw /newer than this app/.test(e.message)
      ? new SyncError(`${b.code} runs a newer app version. Update this PC first.`)
      : e;
  }
  x.close();
  if (fs.existsSync(target))
    fs.copyFileSync(target, target.replace(/\.sqlite$/, '.previous.sqlite'));
  fs.renameSync(tmp, target);
  return seq;
}

// Fetches every other branch. Returns one line per branch for the status card.
async function pullOnce({ db, dir, server, key, fetchFn = fetch }) {
  const origin = checkServer(server);
  if (!key) throw new SyncError('The Admin key is not set');
  const me = branches.thisBranch(db);
  const known = db.prepare('SELECT id, code, name FROM branches WHERE code = ?');
  const { branches: list } = await call(fetchFn, 'GET', `${origin}/v1/branches`, key);
  fs.mkdirSync(dir, { recursive: true });
  const out = [];
  for (const b of list) {
    // the head office receives every branch; a branch PC skips its own books
    if (b.code === me.code && !branches.isHeadOffice(db)) continue;
    const k = known.get(b.code);
    const line = {
      code: b.code,
      name: k ? k.name : b.code,
      lastSeen: b.lastSeen,
      rows: 0,
      rebuilt: false,
    };
    out.push(line);
    try {
      if (!k) throw new SyncError("This branch is not in this PC's branch list");
      if (b.info?.branch_id != null && b.info.branch_id !== k.id)
        throw new SyncError("This branch's ID differs from the one registered on this PC");
      const target = path.join(dir, `${b.code}.sqlite`);
      const have = readSyncInfo(target);
      const s = have && have.sync;
      if (!s || s.epoch !== b.epoch || s.schemaSig !== b.schemaSig) {
        // A file brought in by hand that is newer than the online copy wins until the branch catches up.
        const fileAt = have && !s && have.info && have.info.exported_at;
        if (fileAt && fileAt > isoToLocal(b.lastSeen)) {
          line.note = 'the branch file brought in by hand is newer than the online copy';
          continue;
        }
        await rebuild({ fetchFn, origin, key, b, target });
        line.rebuilt = true;
        line.rows = b.lastSeq;
        continue;
      }
      if (s.seq >= b.lastSeq && s.lastSeen === b.lastSeen) continue; // nothing new
      const x = new Database(target);
      try {
        x.pragma('busy_timeout = 5000');
        // Rows arrive table by table, so a bill line can come before its bill: the clinic already
        // checked the links when it saved them; the copy only mirrors them.
        x.pragma('foreign_keys = OFF');
        let seq = s.seq;
        if (s.seq < b.lastSeq) {
          ({ seq } = await pullAll(fetchFn, origin, key, b.code, s.seq, (rows) => {
            applyRows(x, rows);
            line.rows += rows.length;
          }));
        }
        writeInfo(x, b, seq);
      } catch (e) {
        x.close();
        if (e instanceof SyncError) throw e; // no internet: try again next time
        line.rebuildReason = e.message;
        // The copy no longer fits (e.g. an app update changed a table): build it again.
        await rebuild({ fetchFn, origin, key, b, target });
        line.rebuilt = true;
        continue;
      }
      x.close();
    } catch (e) {
      line.error = e.message;
    }
  }
  return out;
}

module.exports = {
  collectChanges,
  pushOnce,
  pullOnce,
  checkServer,
  schemaOf,
  tablesOf,
  SyncError,
  isoToLocal,
};
