// Showers (owner, 2026-12-24): a product ticked Shower; its profit is the Shower markup from Settings.
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db/connection');
const master = require('../src/db/master');
const transactions = require('../src/db/transactions');
const { ownerReport } = require('../src/db/ownerreport');
const { loadState } = require('../src/db/state');

const at = (datetime) => ({ branch_id: 1, user_id: 1, datetime });
const now = at('2026-12-05 11:00:00');
const base = { unit: 'PCS', business: 'pets_medic' };

function seed() {
  const db = openDatabase(':memory:');
  const shower = master.saveProduct(db, now, {
    ...base,
    code: 'S1',
    name: 'Shower',
    sale_price: 1000,
    is_shower: true,
    opening_qty: 5,
  });
  const row = (id) => db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  const sell = (qty, price, datetime, extra = {}) =>
    transactions.recordSale(db, at(datetime), {
      business: 'pets_medic',
      payment_method: 'Cash',
      paid: qty * price - (extra.discount || 0),
      lines: [{ product_id: shower, qty, unit_price: price }],
      ...extra,
    });
  const report = () =>
    ownerReport(db, path.join(os.tmpdir(), 'pm-no-branches'), {
      cur: { from: '2026-12-01', to: '2026-12-31' },
      prev: { from: '2026-11-01', to: '2026-11-30' },
      today: '2026-12-31',
    });
  return { db, shower, row, sell, report };
}

test('a shower is a service without stock, at The Pets Medic only', () => {
  const { db, shower, row } = seed();
  assert.equal(row(shower).is_service, 1);
  assert.equal(row(shower).is_shower, 1);
  assert.equal(db.prepare('SELECT count(*) FROM stock_moves').pluck().get(), 0);
  // a save that does not mention it (price sheet, Excel) keeps it
  const { is_shower: _, ...rest } = row(shower);
  master.saveProduct(db, now, { ...rest, sale_price: 1200 });
  assert.equal(row(shower).is_shower, 1);
  // changed to a normal product: no longer a shower
  master.saveProduct(db, now, { ...rest, is_service: 0 });
  assert.equal(row(shower).is_shower, 0);
  const kt = master.saveProduct(db, now, {
    ...base,
    code: 'K1',
    name: 'Shower KT',
    business: 'khosa_traders',
    is_shower: true,
  });
  assert.equal(row(kt).is_shower, 0);
});

test('Rs 1,000 at 25% is Rs 250 profit; another percentage in Settings changes it', () => {
  const { db, shower, sell, report } = seed();
  sell(1, 1000, '2026-12-05 12:00:00');
  let s = report().showers;
  assert.equal(s.pct, 25);
  assert.deepEqual(s.branches[0].cur, { qty: 1, amount: 1000, profit: 250 });
  sell(2, 1000, '2026-11-10 12:00:00');
  master.saveUi(db, { showerMarkup: 40 });
  s = report().showers;
  assert.equal(s.branches[0].cur.profit, 400);
  assert.deepEqual(s.branches[0].prev, { qty: 2, amount: 2000, profit: 800 });
  // the books are not touched by the percentage
  assert.equal(report().pets_medic.cur.summary.netProfit, 1000);
  assert.equal(db.prepare('SELECT round(sum(debit - credit), 2) FROM ledger').pluck().get(), 0);
  assert.equal(
    loadState(db, { office: true }).products.find((p) => p.id === shower).isShower,
    true,
  );
});

test('a bill discount, a reversal and other products are handled', () => {
  const { db, sell, report } = seed();
  sell(1, 1000, '2026-12-05 12:00:00', { discount: 100, discount_reason: 'regular customer' });
  const wrong = sell(1, 1000, '2026-12-05 13:00:00');
  transactions.reverse(db, at('2026-12-05 14:00:00'), 'sales', wrong.ref_id, 'entered twice');
  const rx = master.saveProduct(db, now, { ...base, code: 'R', name: 'RX', is_service: true });
  transactions.recordSale(db, at('2026-12-05 15:00:00'), {
    business: 'pets_medic',
    payment_method: 'Cash',
    paid: 500,
    lines: [{ product_id: rx, qty: 1, unit_price: 500 }],
  });
  assert.deepEqual(report().showers.branches[0].cur, { qty: 1, amount: 900, profit: 225 });
});

test('the counter never gets the percentage', () => {
  const { db } = seed();
  assert.equal(loadState(db, { office: false }).settings.showerMarkup, undefined);
});
