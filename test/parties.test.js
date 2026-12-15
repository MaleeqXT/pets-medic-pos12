// Deleting customers and suppliers (User management, 2026-12-12). Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db/connection');
const master = require('../src/db/master');
const transactions = require('../src/db/transactions');

const now = { branch_id: 1, user_id: 1, datetime: '2026-12-12 11:00:00' };
const party = (db, name, more = {}) =>
  master.saveParty(db, now, { name, type: 'customer', business: 'pets_medic', ...more });
const row = (db, id) => db.prepare('SELECT * FROM parties WHERE id = ?').get(id);

test('an unused account is erased; one with a record is only switched off', () => {
  const db = openDatabase(':memory:');
  const a = party(db, 'Ali');
  assert.equal(master.deleteParty(db, a).erased, true);
  assert.equal(row(db, a), undefined);
  const b = party(db, 'Sara');
  master.savePet(db, { name: 'Milo', party_id: b });
  assert.equal(master.deleteParty(db, b).erased, false);
  assert.equal(row(db, b).active, 0);
  assert.throws(() => master.deleteParty(db, 999), /not found/);
});

test('an account with a balance or an advance cannot be deleted', () => {
  const db = openDatabase(':memory:');
  const owes = party(db, 'Owes', { opening: 1500 });
  const ahead = party(db, 'Paid ahead', { opening: -700 });
  assert.throws(() => master.deleteParty(db, owes), /balance of Rs 1,500/);
  assert.throws(() => master.deleteParty(db, ahead), /balance of Rs 700/);
  transactions.recordPayment(db, now, {
    party_id: owes,
    direction: 'in',
    amount: 1500,
    payment_method: 'Cash',
    business: 'pets_medic',
  });
  assert.equal(master.deleteParty(db, owes).erased, false);
  assert.equal(row(db, owes).active, 0);
});
