// Restore a backup (Settings → Backups → Restore, src/db/restore.js): the chosen backup becomes the
// books at the next start, after a safety backup of the books as they were; entries made after the
// backup leave the books but stay in the safety copy; a damaged file, another branch's backup, a
// newer app's backup or a missing reason are refused and change nothing. Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const { openDatabase, closeDatabase, backupDatabase } = require('../src/db/connection');
const { MIGRATIONS } = require('../src/db/migrations');
const transactions = require('../src/db/transactions');
const restore = require('../src/db/restore');

const PM = 'pets_medic';
const ctx = { branch_id: 1, user_id: 1, datetime: '2026-12-10 10:00:00' };
const opts = (extra = {}) => ({
  backupDir: extra.backupDir,
  backupDatabase,
  maxVersion: MIGRATIONS.length,
  user: 'Owner',
  reason: 'test',
  ...extra,
});

function shop() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-restore-test-'));
  const file = path.join(dir, 'petsmedic.sqlite');
  const backupDir = path.join(dir, 'backups');
  const db = openDatabase(file, { backupDir });
  const food = Number(
    db
      .prepare(
        "INSERT INTO products (code, name, unit, sale_price, business) VALUES ('F1', 'Cat food', 'PCS', 1000, ?)",
      )
      .run(PM).lastInsertRowid,
  );
  const sell = () =>
    transactions.recordSale(db, ctx, {
      business: PM,
      payment_method: 'Cash',
      lines: [{ product_id: food, qty: 1 }],
    });
  return { dir, file, backupDir, db, sell };
}
const sales = (db) => db.prepare('SELECT count(*) FROM sales').pluck().get();
const balanced = (db) =>
  Math.abs(db.prepare('SELECT coalesce(sum(debit) - sum(credit), 0) FROM ledger').pluck().get());

test('a backup put back: later entries leave the books but stay in the safety copy', () => {
  const s = shop();
  s.sell();
  s.sell();
  const backup = backupDatabase(s.db, s.backupDir, 'manual');
  s.sell(); // made after the backup
  assert.equal(sales(s.db), 3);

  const list = restore.listBackups([['this PC', s.backupDir]], { maxVersion: MIGRATIONS.length });
  const mine = list.find((b) => b.file === backup);
  assert.ok(mine && mine.ok, 'the backup is listed and usable');
  assert.equal(mine.counts.sales, 2);
  assert.equal(mine.label, 'manual');

  const staged = restore.stageRestore(s.db, s.file, backup, opts({ backupDir: s.backupDir }));
  assert.ok(fs.existsSync(s.file + '.restore'), 'the copy waits beside the books');
  assert.equal(sales(s.db), 3, 'the open books are not touched');
  closeDatabase(s.db);

  // the next start puts it in place
  const db = openDatabase(s.file, { backupDir: s.backupDir });
  assert.equal(sales(db), 2, 'the books are the backup');
  assert.ok(balanced(db) < 0.01);
  assert.ok(!fs.existsSync(s.file + '.restore'));
  const log = restore.restoreLog(db);
  assert.equal(log.length, 1);
  assert.equal(log[0].ok, true);
  assert.equal(log[0].reason, 'test');
  assert.equal(log[0].user, 'Owner');

  // the third sale is safe in the safety backup
  const safety = new Database(staged.safety, { readonly: true });
  assert.equal(sales(safety), 3);
  safety.close();
  // the app works on the restored books
  transactions.recordSale(db, ctx, {
    business: PM,
    payment_method: 'Cash',
    lines: [{ product_id: 1, qty: 1 }],
  });
  assert.equal(sales(db), 3);
  closeDatabase(db);

  // and putting the safety copy back undoes the restore
  const again = openDatabase(s.file, { backupDir: s.backupDir });
  restore.stageRestore(again, s.file, staged.safety, opts({ backupDir: s.backupDir }));
  closeDatabase(again);
  const undone = openDatabase(s.file, { backupDir: s.backupDir });
  assert.equal(sales(undone), 3);
  assert.equal(restore.restoreLog(undone).length, 1, 'only the undo is in its log');
  assert.equal(restore.restoreLog(undone)[0].name, path.basename(staged.safety));
  closeDatabase(undone);
});

test('a damaged file, another branch, a newer app or no reason are refused; nothing changes', () => {
  const s = shop();
  s.sell();
  const backup = backupDatabase(s.db, s.backupDir, 'manual');

  // no reason
  assert.throws(
    () => restore.stageRestore(s.db, s.file, backup, opts({ backupDir: s.backupDir, reason: ' ' })),
    /why/,
  );
  // not a database
  const junk = path.join(s.backupDir, 'petsmedic_manual_2026-12-01_100000.sqlite');
  fs.writeFileSync(junk, 'this is not a database');
  assert.equal(restore.describe(junk).ok, false);
  assert.throws(
    () => restore.stageRestore(s.db, s.file, junk, opts({ backupDir: s.backupDir })),
    /database|damaged/,
  );
  // another branch's books
  const other = path.join(s.dir, 'other.sqlite');
  fs.copyFileSync(backup, other);
  const o = new Database(other);
  o.prepare(
    "INSERT INTO settings (key, value) VALUES ('current_branch_id', '2') ON CONFLICT(key) DO UPDATE SET value = '2'",
  ).run();
  o.close();
  assert.throws(
    () => restore.stageRestore(s.db, s.file, other, opts({ backupDir: s.backupDir })),
    /another branch/,
  );
  // made by a newer app
  const newer = path.join(s.dir, 'newer.sqlite');
  fs.copyFileSync(backup, newer);
  const n = new Database(newer);
  n.pragma(`user_version = ${MIGRATIONS.length + 5}`);
  n.close();
  assert.throws(
    () => restore.stageRestore(s.db, s.file, newer, opts({ backupDir: s.backupDir })),
    /newer version/,
  );
  assert.ok(!fs.existsSync(s.file + '.restore'), 'nothing waits');
  closeDatabase(s.db);

  // a waiting copy that got damaged before the restart is set aside; the books stay as they were
  fs.writeFileSync(s.file + '.restore', 'half copied');
  const db = openDatabase(s.file, { backupDir: s.backupDir });
  assert.equal(sales(db), 1);
  assert.equal(restore.restoreLog(db)[0].ok, false);
  assert.ok(fs.readdirSync(s.dir).some((f) => f.includes('.restore.refused_')));
  closeDatabase(db);
});

test('the list shows the second folder too, newest first, and marks what cannot be used', () => {
  const s = shop();
  s.sell();
  const second = path.join(s.dir, 'usb');
  fs.mkdirSync(second);
  backupDatabase(s.db, s.backupDir, 'auto_daily');
  const onUsb = backupDatabase(s.db, second, 'manual');
  fs.writeFileSync(path.join(second, 'petsmedic_manual_2020-01-01_000000.sqlite'), 'x');
  const list = restore.listBackups(
    [
      ['this PC', s.backupDir],
      ['second folder', second],
    ],
    { maxVersion: MIGRATIONS.length },
  );
  assert.ok(list.some((b) => b.file === onUsb && b.where === 'second folder' && b.ok));
  assert.ok(list.some((b) => !b.ok && b.problem));
  for (let i = 1; i < list.length; i++) assert.ok(list[i - 1].modified >= list[i].modified);
  closeDatabase(s.db);
});
