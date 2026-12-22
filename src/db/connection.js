// Opens the local SQLite file and brings its schema up to date.
// Before migrating a database that already has data, a timestamped backup copy is made.

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const { MIGRATIONS } = require('./migrations');
const restore = require('./restore');

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// Writes everything waiting in the -wal file into the main .sqlite file and empties the -wal.
// On 2026-12-08 a whole day's work had lived only in the -wal file and the main file came up
// empty after a close, so the app now does this on open, after every backup and on close.
// Never throws: a busy database is tried again at the next moment.
function checkpoint(db) {
  if (!db || !db.open || db.memory) return null;
  try {
    return db.pragma('wal_checkpoint(TRUNCATE)')[0];
  } catch {
    return null;
  }
}

// Closes the database the safe way: flush the -wal into the main file first.
function closeDatabase(db) {
  if (!db || !db.open) return;
  checkpoint(db);
  db.close();
}

// One-click backup: a consistent copy of the live DB (safe while it is open).
function backupDatabase(db, backupDir, label = 'backup') {
  fs.mkdirSync(backupDir, { recursive: true });
  // Two backups in the same second (e.g. a refused import, then a fixed one) get -2, -3…
  const base = path.join(backupDir, `petsmedic_${label}_${stamp()}`);
  let file = `${base}.sqlite`;
  for (let n = 2; fs.existsSync(file); n++) file = `${base}-${n}.sqlite`;
  db.prepare('VACUUM INTO ?').run(file);
  checkpoint(db);
  return file;
}

function migrate(db, { backupDir } = {}) {
  const current = db.pragma('user_version', { simple: true });
  if (current > MIGRATIONS.length) {
    throw new Error(
      `Database schema v${current} is newer than this app (v${MIGRATIONS.length}). Install the newer app version.`,
    );
  }
  if (current === MIGRATIONS.length) return { from: current, to: current, backup: null };

  const backup =
    current > 0 && backupDir ? backupDatabase(db, backupDir, `before_v${MIGRATIONS.length}`) : null;
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      MIGRATIONS[v](db);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
  return { from: current, to: MIGRATIONS.length, backup };
}

function openDatabase(file, { backupDir } = {}) {
  // a backup the owner chose in Settings → Backups waits beside the books until this moment
  const restored =
    file !== ':memory:'
      ? restore.applyPendingRestore(file, { maxVersion: MIGRATIONS.length })
      : null;
  const db = new Database(file);
  if (file !== ':memory:') db.pragma('journal_mode = WAL');
  // The desktop app and the web version may have the same books open: wait for the other's write.
  db.pragma('busy_timeout = 5000');
  db.pragma('foreign_keys = ON');
  migrate(db, { backupDir });
  if (restored) restore.recordRestore(db, restored);
  checkpoint(db);
  return db;
}

module.exports = { openDatabase, migrate, backupDatabase, checkpoint, closeDatabase };
