// "Needs you today" names the products running low with what is left (owner, 2026-12-19).
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db/connection');
const { recordPurchase } = require('../src/db/transactions');
const { alerts } = require('../src/db/alerts');

test('a product with 5 left is in the list, with its quantity; its own low alert wins', () => {
  const db = openDatabase(':memory:');
  const add = (name, business, unit, qty, low = null) => {
    const product_id = db
      .prepare(
        'INSERT INTO products (code, name, unit, sale_price, low_alert, business) VALUES (?, ?, ?, 10, ?, ?)',
      )
      .run(name, name, unit, low, business).lastInsertRowid;
    if (qty)
      recordPurchase(
        db,
        { branch_id: 1, user_id: 1 },
        {
          business,
          paid: qty,
          payment_method: 'JazzCash',
          lines: [{ product_id, qty, unit_cost: 1 }],
        },
      );
  };
  add('Five left', 'pets_medic', 'PCS', 5);
  add('Six left', 'pets_medic', 'PCS', 6);
  add('Two left', 'pets_medic', 'PCS', 2);
  add('Own level', 'khosa_traders', 'VIAL', 14, 15);
  add('Never stocked', 'pets_medic', 'PCS', 0);
  const list = alerts(db, { branch_id: 1, backup: { last: null, secondFolder: null } });
  const pm = alerts(db, { branch_id: 1, business: 'pets_medic' });
  assert.ok(
    pm.length && !pm.some((a) => /Khosa|Own level/.test(a.title + a.detail)),
    'one business',
  );
  const low = list.filter((a) => /running low/.test(a.title));
  assert.deepEqual(
    low.map((a) => [a.title, a.detail, a.open.business]),
    [
      [
        'Pets Medic: 2 product(s) running low, order soon',
        'Two left: 2 PCS left, Five left: 5 PCS left',
        'pets_medic',
      ],
      [
        'Khosa Traders: 1 product(s) running low, order soon',
        'Own level: 14 VIAL left',
        'khosa_traders',
      ],
    ],
  );
  const warnings = list.filter((a) => a.level === 'warn').map((a) => a.title);
  assert.ok(/running low/.test(warnings[0]), 'before the backup reminder: ' + warnings.join(' | '));
});
