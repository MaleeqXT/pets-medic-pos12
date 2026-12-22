// Restore a backup (owner, 2026-12-22: "a restore button, so nobody has to copy files by hand").
// The live books are never overwritten while they are open:
//   1. stageRestore: a safety backup of the live books, then the chosen backup is checked and
//      copied next to them as petsmedic.sqlite.restore (+ .restore.json saying what and who);
//   2. the app restarts;
//   3. applyPendingRestore (run by openDatabase before the file is opened) checks it again and
//      puts it in place of the books. A bad or half-copied file is set aside and nothing changes.
// The entries made after the backup are not lost for good: they stay in the safety backup.

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const TABLES = ['sales', 'opd', 'expenses', 'payments', 'parties', 'products', 'ledger'];

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// What is inside a backup file, read without changing it. ok: false + problem when it cannot be
// used (not a Pets Medic database, damaged, or made by a newer version of the app).
function describe(file, { maxVersion } = {}) {
  const out = { file, name: path.basename(file), ok: false };
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    return { ...out, problem: 'The file is not there.' };
  }
  out.size = st.size;
  out.modified = st.mtime.toISOString();
  let db;
  try {
    db = new Database(file, { readonly: true, fileMustExist: true });
    if (db.pragma('quick_check', { simple: true }) !== 'ok')
      return { ...out, problem: 'The file is damaged.' };
    const has = (t) =>
      !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
    if (!has('ledger') || !has('settings'))
      return { ...out, problem: 'This is not a Pets Medic POS backup.' };
    out.version = db.pragma('user_version', { simple: true });
    if (maxVersion && out.version > maxVersion)
      return { ...out, problem: 'Made by a newer version of the app: update the app first.' };
    out.counts = {};
    for (const t of TABLES)
      out.counts[t] = has(t) ? db.prepare(`SELECT count(*) FROM ${t}`).pluck().get() : 0;
    out.lastEntry = db.prepare('SELECT max(datetime) FROM ledger').pluck().get() || null;
    out.difference =
      Math.round(
        (db.prepare('SELECT coalesce(sum(debit) - sum(credit), 0) FROM ledger').pluck().get() ||
          0) * 100,
      ) / 100;
    const setting = (k) => db.prepare('SELECT value FROM settings WHERE key = ?').pluck().get(k);
    out.branchId = Number(setting('current_branch_id') || 1);
    const br = has('branches')
      ? db.prepare('SELECT code, name FROM branches WHERE id = ?').get(out.branchId)
      : null;
    out.branch = br ? br.name : null;
    out.headOffice = setting('head_office') === '1';
    out.ok = true;
    return out;
  } catch {
    return { ...out, problem: 'The file could not be read as a database.' };
  } finally {
    if (db) db.close();
  }
}

// "petsmedic_auto_daily_2026-12-22_090102.sqlite" → "auto daily"
function labelOf(name) {
  const m = /^petsmedic_(.+?)_\d{4}-\d{2}-\d{2}_\d{6}(-\d+)?\.sqlite$/.exec(name);
  return m ? m[1].replace(/_/g, ' ') : name.replace(/\.sqlite$/, '');
}

// The backups in the backup folder (and the second folder), newest first, each described.
function listBackups(folders, { maxVersion, limit = 60 } = {}) {
  const seen = new Set();
  const files = [];
  for (const [where, dir] of folders) {
    if (!dir || !fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.sqlite') || seen.has(name)) continue;
      const file = path.join(dir, name);
      const st = fs.statSync(file, { throwIfNoEntry: false });
      if (!st || !st.isFile()) continue;
      seen.add(name);
      files.push({ file, where, mtime: st.mtimeMs });
    }
  }
  return files
    .sort((a, b) => b.mtime - a.mtime)
    .slice(0, limit)
    .map((f) => ({
      ...describe(f.file, { maxVersion }),
      where: f.where,
      label: labelOf(path.basename(f.file)),
    }));
}

const pendingFile = (dbFile) => dbFile + '.restore';
const pendingInfo = (dbFile) => dbFile + '.restore.json';

// Step 1, while the books are open: safety backup, checks, and the copy put next to the books.
// db = the live books; backupDatabase = connection.backupDatabase (passed in to avoid a cycle).
function stageRestore(db, dbFile, chosen, { backupDir, backupDatabase, maxVersion, user, reason }) {
  if (!reason || !String(reason).trim()) throw new Error('Write why the backup is put back.');
  const info = describe(chosen, { maxVersion });
  if (!info.ok) throw new Error(info.problem);
  const here = Number(
    db.prepare("SELECT value FROM settings WHERE key = 'current_branch_id'").pluck().get() || 1,
  );
  if (info.branchId !== here)
    throw new Error(
      `This backup is of another branch (${info.branch || info.branchId}). Only a backup of this PC's own books can be put back here.`,
    );
  const safety = backupDatabase(db, backupDir, 'before_restore');
  const target = pendingFile(dbFile);
  fs.rmSync(target, { force: true });
  // one complete file, even if the chosen backup still has a -wal beside it
  const src = new Database(chosen, { readonly: true, fileMustExist: true });
  try {
    src.prepare('VACUUM INTO ?').run(target);
  } finally {
    src.close();
  }
  const check = describe(target, { maxVersion });
  if (!check.ok) {
    fs.rmSync(target, { force: true });
    throw new Error('The copy could not be made: ' + check.problem);
  }
  const note = {
    from: chosen,
    name: path.basename(chosen),
    lastEntry: info.lastEntry,
    safety,
    user: user || null,
    reason: String(reason).trim(),
    staged: new Date().toISOString(),
  };
  fs.writeFileSync(pendingInfo(dbFile), JSON.stringify(note, null, 2));
  return { ...note, safetyName: path.basename(safety) };
}

// Undo step 1 (the restart did not happen, or the owner changed their mind before it).
function cancelRestore(dbFile) {
  const had = fs.existsSync(pendingFile(dbFile));
  fs.rmSync(pendingFile(dbFile), { force: true });
  fs.rmSync(pendingInfo(dbFile), { force: true });
  return had;
}

// Step 3, before the books are opened: put the waiting copy in place. Returns what was done, or
// null when nothing was waiting. Never leaves the books half replaced.
function applyPendingRestore(dbFile, { maxVersion } = {}) {
  const waiting = pendingFile(dbFile);
  if (!fs.existsSync(waiting)) return null;
  let note = {};
  try {
    note = JSON.parse(fs.readFileSync(pendingInfo(dbFile), 'utf8'));
  } catch {
    /* no note: still restore, the note only explains */
  }
  const check = describe(waiting, { maxVersion });
  if (!check.ok) {
    const aside = `${waiting}.refused_${stamp()}`;
    fs.renameSync(waiting, aside);
    fs.rmSync(pendingInfo(dbFile), { force: true });
    return { ok: false, problem: check.problem, aside, ...note };
  }
  // the old books were saved by the safety backup in step 1; keep the file too, just in case
  if (fs.existsSync(dbFile)) fs.renameSync(dbFile, `${dbFile}.replaced_${stamp()}`);
  for (const ext of ['-wal', '-shm']) fs.rmSync(dbFile + ext, { force: true });
  fs.renameSync(waiting, dbFile);
  fs.rmSync(pendingInfo(dbFile), { force: true });
  return { ok: true, ...note, at: new Date().toISOString() };
}

// After the books are open again: remember the restore in them (shown in Settings → Backups).
function recordRestore(db, done) {
  if (!done) return;
  const old = db.prepare("SELECT value FROM settings WHERE key = 'restore_log'").pluck().get();
  let log = [];
  try {
    log = JSON.parse(old || '[]');
  } catch {
    log = [];
  }
  log.push({
    at: done.at || new Date().toISOString(),
    ok: done.ok,
    name: done.name || null,
    lastEntry: done.lastEntry || null,
    safety: done.safety ? path.basename(done.safety) : null,
    user: done.user || null,
    reason: done.reason || null,
    problem: done.problem || null,
  });
  db.prepare(
    "INSERT INTO settings (key, value) VALUES ('restore_log', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(JSON.stringify(log.slice(-20)));
}

function restoreLog(db) {
  try {
    return JSON.parse(
      db.prepare("SELECT value FROM settings WHERE key = 'restore_log'").pluck().get() || '[]',
    );
  } catch {
    return [];
  }
}

module.exports = {
  describe,
  listBackups,
  stageRestore,
  cancelRestore,
  applyPendingRestore,
  recordRestore,
  restoreLog,
  labelOf,
};
