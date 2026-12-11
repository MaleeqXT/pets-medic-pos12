// The 2026-12-08 scare: a day's work lived only in petsmedic.sqlite-wal and the main file came up
// empty. The main file on its own (no -wal beside it) must now hold the work after a backup and
// after a close, and opening the app empties the -wal.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const { openDatabase, backupDatabase, checkpoint, closeDatabase } = require('../src/db/connection');
const master = require('../src/db/master');

const walSize = (f) => (fs.existsSync(f + '-wal') ? fs.statSync(f + '-wal').size : 0);
// What a plain file copy of only the .sqlite would hold: the party count.
function partiesInMainFileAlone(file, dir) {
  const copy = path.join(dir, `alone_${Date.now()}_${Math.random().toString(36).slice(2)}.sqlite`);
  fs.copyFileSync(file, copy);
  const db = new Database(copy, { readonly: true });
  const n = db.prepare('SELECT count(*) n FROM parties').get().n;
  db.close();
  return n;
}
const addParties = (db, n, tag) => {
  for (let i = 0; i < n; i++)
    master.saveParty(
      db,
      { user_id: 1, branch_id: 1 },
      { name: `${tag} ${i}`, type: 'customer', business: 'pets_medic' },
    );
};

test('after a backup and after a close the main file alone holds the work; open empties the -wal', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-flush-'));
  const file = path.join(dir, 'petsmedic.sqlite');

  let db = openDatabase(file);
  addParties(db, 20, 'First');
  assert.ok(walSize(file) > 0, 'the new work is waiting in the -wal file');
  backupDatabase(db, path.join(dir, 'backups'), 'auto_hourly');
  assert.equal(walSize(file), 0, 'a backup flushes the -wal');
  assert.equal(partiesInMainFileAlone(file, dir), 20);

  addParties(db, 5, 'Second');
  assert.equal(checkpoint(db).busy, 0);
  assert.equal(partiesInMainFileAlone(file, dir), 25);

  addParties(db, 3, 'Third');
  closeDatabase(db);
  assert.equal(db.open, false);
  assert.equal(walSize(file), 0);
  assert.equal(
    partiesInMainFileAlone(file, dir),
    28,
    'the close wrote everything into the main file',
  );
  closeDatabase(db); // closing twice is harmless

  // a -wal left behind by another connection is written in when the app opens
  const other = new Database(file);
  other.pragma('journal_mode = WAL');
  other.pragma('wal_autocheckpoint = 0');
  other.prepare("INSERT INTO settings (key, value) VALUES ('left_in_wal', 'yes')").run();
  db = openDatabase(file);
  assert.equal(
    db.prepare("SELECT value FROM settings WHERE key = 'left_in_wal'").get().value,
    'yes',
  );
  other.close();
  closeDatabase(db);
  const alone = new Database(file, { readonly: true });
  assert.equal(
    alone.prepare("SELECT value FROM settings WHERE key = 'left_in_wal'").get().value,
    'yes',
  );
  alone.close();

  // an in-memory database (tests) is left alone
  const mem = openDatabase(':memory:');
  assert.equal(checkpoint(mem), null);
  closeDatabase(mem);
  fs.rmSync(dir, { recursive: true, force: true });
});
