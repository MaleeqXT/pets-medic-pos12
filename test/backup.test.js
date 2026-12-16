// Backups (audit 2026-12-16): a backup is one complete books file that opens on its own and
// reconciles, also when the latest entries were still only in the WAL; old backups are pruned to
// the number kept; the daily backup runs once a day; a second folder that fails is reported, never
// fatal. "Restore" = close the app and copy the backup over petsmedic.sqlite: tested here by
// opening the copy as the books. Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase, closeDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const autoBackup = require('../src/db/autobackup');

const PM = 'pets_medic';
const ctx = { branch_id: 1, user_id: 1, datetime: '2026-12-10 10:00:00' };

function books() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-backup-test-'));
  const file = path.join(dir, 'petsmedic.sqlite');
  const db = openDatabase(file);
  const food = Number(
    db
      .prepare(
        "INSERT INTO products (code, name, unit, sale_price, business) VALUES ('F1', 'Cat food', 'PCS', 1000, ?)",
      )
      .run(PM).lastInsertRowid,
  );
  transactions.recordPurchase(db, ctx, {
    business: PM,
    paid: 0,
    lines: [{ product_id: food, qty: 10, unit_cost: 600 }],
    supplier_id: Number(
      db
        .prepare("INSERT INTO parties (name, type, business) VALUES ('Supplier', 'supplier', ?)")
        .run(PM).lastInsertRowid,
    ),
  });
  for (let i = 0; i < 5; i++)
    transactions.recordSale(db, ctx, {
      business: PM,
      payment_method: 'Cash',
      lines: [{ product_id: food, qty: 1 }],
    });
  return { dir, db, backups: path.join(dir, 'backups') };
}
const counts = (db) =>
  Object.fromEntries(
    ['sales', 'ledger', 'stock_moves', 'purchases', 'parties', 'products'].map((t) => [
      t,
      db.prepare(`SELECT count(*) FROM ${t}`).pluck().get(),
    ]),
  );
const balance = (db) =>
  db.prepare('SELECT round(sum(debit) - sum(credit), 2) FROM ledger').pluck().get();

test('a backup opens as complete books and reconciles (restore by copy)', () => {
  const { dir, db, backups } = books();
  // the latest sale is still only in the write-ahead log when the backup is taken
  db.pragma('wal_autocheckpoint = 0');
  transactions.recordSale(db, ctx, {
    business: PM,
    payment_method: 'Cash',
    lines: [{ product_id: 1, qty: 1 }],
  });
  const want = counts(db);
  const file = autoBackup.backupNow(db, backups, 'manual');
  assert.ok(fs.existsSync(file));
  assert.ok(!fs.existsSync(file + '-wal'), 'the backup is one file, no WAL beside it');

  // restore: the app is closed, the backup is copied over the books, the app opens again
  closeDatabase(db);
  const live = path.join(dir, 'restored.sqlite');
  fs.copyFileSync(file, live);
  const again = openDatabase(live);
  assert.deepEqual(counts(again), want);
  assert.equal(balance(again), 0);
  assert.equal(again.pragma('integrity_check', { simple: true }), 'ok');
  // and the restored books take new entries
  transactions.recordSale(again, ctx, {
    business: PM,
    payment_method: 'Cash',
    lines: [{ product_id: 1, qty: 1 }],
  });
  assert.equal(balance(again), 0);
  closeDatabase(again);
});

test('old backups are pruned, the daily backup runs once a day, the rolling copy is replaced', () => {
  const { db, backups } = books();
  for (let i = 0; i < 12; i++) autoBackup.onClose(db, backups);
  const closes = fs.readdirSync(backups).filter((f) => f.startsWith('petsmedic_auto_close_'));
  assert.equal(closes.length, 10, 'keeps the last 10 close backups');

  assert.ok(autoBackup.onOpen(db, backups), 'first open of the day backs up');
  assert.equal(autoBackup.onOpen(db, backups), null, 'second open the same day does not');

  autoBackup.onTimer(db, backups);
  autoBackup.onTimer(db, backups);
  assert.equal(fs.readdirSync(backups).filter((f) => f.startsWith('petsmedic_latest')).length, 1);
  const st = autoBackup.status(db, backups);
  assert.ok(st.count >= 12 && st.last && !st.last.problem);
  closeDatabase(db);
});

test('a second backup folder gets a copy; one that cannot be written is reported, not fatal', () => {
  const { dir, db, backups } = books();
  const second = path.join(dir, 'usb');
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('backup_copy_dir', ?)").run(
    second,
  );
  const file = autoBackup.backupNow(db, backups, 'manual');
  assert.ok(fs.existsSync(path.join(second, path.basename(file))));

  // the "USB stick" is now a file, so the folder cannot be made
  const blocked = path.join(dir, 'not-a-folder');
  fs.writeFileSync(blocked, 'x');
  db.prepare("UPDATE settings SET value = ? WHERE key = 'backup_copy_dir'").run(
    path.join(blocked, 'copy'),
  );
  const next = autoBackup.backupNow(db, backups, 'manual');
  assert.ok(fs.existsSync(next), 'the backup itself is still made');
  assert.match(autoBackup.status(db, backups).last.problem, /Could not copy the backup/);
  closeDatabase(db);
});
