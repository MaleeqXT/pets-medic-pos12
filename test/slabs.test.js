// The ledger page and its "unpaid by days" table (owner's sample ledger, 2026-12-20).

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const { fullLedger } = require('../src/db/fullledger');
const { statementHtml } = require('../src/main/receipt');

const KT = 'khosa_traders';
const at = (datetime) => ({ branch_id: 1, user_id: 1, datetime });
const amounts = (L) => L.slabs.columns.map((c) => c.amount);

function books() {
  const db = openDatabase(':memory:');
  const party = (name, type, business) =>
    Number(
      db
        .prepare('INSERT INTO parties (name, type, business) VALUES (?, ?, ?)')
        .run(name, type, business).lastInsertRowid,
    );
  const product = (code, name, price, business) =>
    Number(
      db
        .prepare(
          "INSERT INTO products (code, name, unit, sale_price, business) VALUES (?, ?, 'PCS', ?, ?)",
        )
        .run(code, name, price, business).lastInsertRowid,
    );
  return { db, party, product };
}

test('the sample ledger: same balances, same days table, same page', () => {
  const { db, party, product } = books();
  const farm = party('Test Farm', 'customer', KT);
  const neom = product('121', 'Neom-72 1 Kg', 4500, KT);
  const poultin = product('133', 'Poultin-50 1 Kg', 3000, KT);
  const tilasim = product('143', 'Tilasim-25 5 Ltr', 24000, KT);
  const tydo = product('147', 'Tydo Hale-60 1 Kg', 13500, KT);
  const bromol = product('101', 'Bro Mol-60 1 Ltr', 2000, KT);
  const frusium = product('103', 'Frusium 1 Kg', 1000, KT);
  transactions.recordOpening(db, at('2026-08-31 23:59:59'), {
    kind: 'party',
    party_id: farm,
    amount: 1512840,
  });
  transactions.recordVoucher(db, at('2026-10-31 12:00:00'), {
    kind: 'journal',
    business: KT,
    note: 'Adjustment against rate difference',
    lines: [
      { account: 'expense:Discount allowed', debit: 260840 },
      { account: 'ar', party_id: farm, credit: 260840 },
    ],
  });
  transactions.recordPayment(db, at('2026-11-02 12:00:00'), {
    party_id: farm,
    direction: 'in',
    amount: 500000,
    payment_method: 'Bank',
    bank_ref: 'MBL-2247',
  });
  const sell = (day, lines) =>
    transactions.recordSale(db, at(`${day} 12:00:00`), {
      business: KT,
      customer_id: farm,
      payment_method: 'Credit',
      is_credit: true,
      paid: 0,
      lines: lines.map(([product_id, qty, unit_price]) => ({ product_id, qty, unit_price })),
    });
  sell('2026-11-03', [
    [neom, 12, 4500],
    [poultin, 12, 3000],
    [tilasim, 4, 24000],
  ]);
  sell('2026-11-10', [[tydo, 24, 13500]]);
  sell('2026-11-11', [
    [bromol, 12, 2000],
    [neom, 12, 4500],
  ]);
  sell('2026-11-16', [[frusium, 12, 1000]]);
  sell('2026-11-26', [[neom, 48, 4500]]);

  const period = { from: '2026-10-01', to: '2026-12-17' };
  const L = fullLedger(db, farm, period);
  assert.equal(L.broughtForward, 1512840);
  assert.deepEqual(
    L.rows.map((r) => r.balance),
    [1252000, 752000, 938000, 1262000, 1340000, 1352000, 1568000],
  );
  assert.deepEqual(amounts(L), [0, 216000, 600000, 0, 0, 0, 752000]);
  assert.equal(L.slabs.total, 1568000);

  const html = statementHtml(db, L, period);
  for (const s of [
    '01/Oct/2026',
    '17/Dec/2026',
    'Previous Balance :</div><div class="v r">Rs&nbsp; 1,512,840<',
    'Neom-72 1 Kg 12\u00a0×\u00a04,500',
    'Adjustment against rate difference',
    'Bank reference MBL-2247',
    '>Rs&nbsp; 816,000<', // total debit
    '>Rs&nbsp; 760,840<', // total credit
    '>Rs&nbsp; 1,568,000<',
    '<th>90+ Days</th>',
    '<td>Rs&nbsp; 752,000</td>',
  ])
    assert.ok(html.includes(s), s);
});

test('the days always add up to the balance: reversals, part payments, advances, suppliers', () => {
  const { db, party, product } = books();
  const PM = 'pets_medic';
  const ali = party('Ali', 'customer', PM);
  const food = product('F', 'Food', 1000, PM);
  const sell = (day, qty, paid = 0) =>
    transactions.recordSale(db, at(`${day} 10:00:00`), {
      business: PM,
      customer_id: ali,
      payment_method: paid ? 'Cash' : 'Credit',
      is_credit: true,
      paid,
      lines: [{ product_id: food, qty, unit_price: 1000 }],
    });
  const pay = (day, amount) =>
    transactions.recordPayment(db, at(`${day} 11:00:00`), {
      party_id: ali,
      direction: 'in',
      amount,
      payment_method: 'Cash',
    });
  const on = (to) => fullLedger(db, ali, { to });

  sell('2026-10-01', 5);
  const wrong = sell('2026-11-20', 9);
  // a reversed bill takes itself out; it does not clear the older one
  transactions.reverse(db, at('2026-12-05 10:00:00'), 'sales', wrong.ref_id, 'entered twice');
  sell('2026-12-10', 4, 1000); // 3,000 of it on credit
  assert.deepEqual(amounts(on('2026-12-20')), [3000, 0, 0, 0, 0, 5000, 0]);
  // the edges: day 15 is still the first column, day 16 the second
  assert.equal(amounts(on('2026-12-25'))[0], 3000);
  assert.equal(amounts(on('2026-12-26'))[1], 3000);

  pay('2026-12-12', 5500.5); // the oldest bill first
  assert.deepEqual(amounts(on('2026-12-20')), [2499.5, 0, 0, 0, 0, 0, 0]);
  pay('2026-12-13', 4000); // paid ahead
  const L = on('2026-12-20');
  assert.equal(L.slabs.total, -1500.5);
  assert.equal(L.slabs.total, L.balance);
  // the period shown changes the rows, not the age of the balance
  assert.deepEqual(fullLedger(db, ali, { from: '2026-12-13', to: '2026-12-20' }).slabs, L.slabs);
  const page = statementHtml(db, L, {});
  assert.ok(page.includes('90+ Days') && page.includes('Slab Total'));

  const maker = party('Maker', 'supplier', KT);
  const item = product('V', 'Vaccine', 900, KT);
  transactions.recordPurchase(db, at('2026-11-30 10:00:00'), {
    business: KT,
    supplier_id: maker,
    paid: 0,
    payment_method: 'Cash',
    lines: [{ product_id: item, qty: 10, unit_cost: 700 }],
  });
  const S = fullLedger(db, maker, { to: '2026-12-20' });
  assert.deepEqual(amounts(S), [0, 7000, 0, 0, 0, 0, 0]);
  assert.ok(statementHtml(db, S, {}).includes('<td>Rs&nbsp; 7,000</td>')); // we owe them
});
