// Automatic local backups. On by default; nothing for staff to remember.
//
//   daily   the first time the app opens each day      keeps the last 30
//   close   every time the app is closed               keeps the last 10
//   latest  refreshed every hour while the app is open one rolling file
//
// Manual backups and the ones taken before an import or an upgrade are never removed.
// If the owner has chosen a second folder (another drive or a USB stick), each automatic
// backup is copied there as well, so one disk failing does not take the books with it.

const fs = require('node:fs');
const path = require('node:path');
const { backupDatabase } = require('./connection');
const { getSetting, setSetting } = require('./state');

const KEEP = { auto_daily: 30, auto_close: 10 };
// The shop's own calendar day, not UTC (Pakistan is UTC+5, so UTC would roll over at 5 am).
const today = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

function prune(backupDir, label) {
  const files = fs
    .readdirSync(backupDir)
    .filter((f) => f.startsWith(`petsmedic_${label}_`))
    .sort();
  for (const f of files.slice(0, Math.max(0, files.length - KEEP[label])))
    fs.rmSync(path.join(backupDir, f), { force: true });
}

// A copy that fails (USB unplugged) is reported, never fatal.
function copyToSecond(db, file) {
  const second = getSetting(db, 'backup_copy_dir');
  if (!second) return null;
  try {
    fs.mkdirSync(second, { recursive: true });
    fs.copyFileSync(file, path.join(second, path.basename(file)));
    setSetting(db, 'backup_copy_last', new Date().toISOString());
    return null;
  } catch (err) {
    return `Could not copy the backup to ${second}: ${err.message}`;
  }
}

function record(db, file, problem) {
  setSetting(
    db,
    'backup_last',
    JSON.stringify({ at: new Date().toISOString(), file, problem: problem || null }),
  );
}

function backupNow(db, backupDir, label) {
  const file = backupDatabase(db, backupDir, label);
  if (KEEP[label]) prune(backupDir, label);
  record(db, file, copyToSecond(db, file));
  return file;
}

/** Called when the app opens: one daily backup per day. */
function onOpen(db, backupDir) {
  if (getSetting(db, 'backup_daily_date') === today()) return null;
  const file = backupNow(db, backupDir, 'auto_daily');
  setSetting(db, 'backup_daily_date', today());
  return file;
}

/** Called every hour while open: refresh one rolling copy (cheap: the DB is small). */
function onTimer(db, backupDir) {
  fs.mkdirSync(backupDir, { recursive: true });
  const file = path.join(backupDir, 'petsmedic_latest.sqlite');
  const tmp = `${file}.tmp`;
  fs.rmSync(tmp, { force: true });
  db.prepare('VACUUM INTO ?').run(tmp);
  fs.renameSync(tmp, file);
  record(db, file, copyToSecond(db, file));
  return file;
}

/** Called when the app closes. */
function onClose(db, backupDir) {
  return backupNow(db, backupDir, 'auto_close');
}

function status(db, backupDir) {
  const last = JSON.parse(getSetting(db, 'backup_last', 'null') || 'null');
  const files = fs.existsSync(backupDir)
    ? fs.readdirSync(backupDir).filter((f) => f.endsWith('.sqlite'))
    : [];
  return {
    folder: backupDir,
    count: files.length,
    last,
    secondFolder: getSetting(db, 'backup_copy_dir'),
    secondLast: getSetting(db, 'backup_copy_last'),
  };
}

module.exports = { onOpen, onTimer, onClose, status, backupNow };
