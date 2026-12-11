// End to end, with sample branch files (owner 2026-12-08): the three clinic branches each keep
// their own books and save a day file; the owner's PC (the Khosa Traders PC) brings the files
// in and the Pets Medic group page reads them side by side. Checks the whole trip: what each
// branch entered is what the owner sees, nothing is counted twice, a newer file replaces the
// older one, an older one is refused, and Khosa Traders' own sales never leak into the group.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const branches = require('../src/db/branches');
const workbook = require('../src/db/workbook');
const ownerReport = require('../src/db/ownerreport');
const PAYPLAN = require('../src/payplan');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-flow-'));
const D1 = '2026-12-07';
const D2 = '2026-12-08';
const PM = 'pets_medic';
const KT = 'khosa_traders';
const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// One branch PC with a product, and a helper to ring up a day's work.
function branchPc(id, business = PM) {
  const db = openDatabase(':memory:');
  branches.setThisBranch(db, id);
  const product = Number(
    db
      .prepare(
        "INSERT INTO products (code, name, unit, sale_price, is_service, business) VALUES ('F1', 'Consultation', 'PCS', 500, 1, ?)",
      )
      .run(business).lastInsertRowid,
  );
  const day = (date, sales, expense) => {
    const ctx = (t) => ({ branch_id: id, user_id: 1, datetime: `${date} ${t}` });
    sales.forEach((amount, i) =>
      transactions.recordSale(db, ctx(`10:0${i}:00`), {
        business,
        payment_method: 'Cash',
        paid: amount,
        lines: [
          { product_id: product, qty: 1, unit_price: amount, price_reason: 'fee of the day' },
        ],
      }),
    );
    if (expense)
      transactions.recordExpense(db, ctx('18:00:00'), {
        business,
        category: 'Electricity',
        amount: expense,
        payment_method: 'Cash',
        note: 'bill',
      });
  };
  return { db, day };
}
function dayFile(db, name, day) {
  const file = path.join(tmp, name);
  const b = branches.thisBranch(db);
  const business = b.code === 'KT' ? KT : PM;
  branches.exportBranchFile(db, file, {
    appVersion: 'test',
    sheets: {
      'Read me': [['Read me'], [], ['Branch', b.name]],
      ...workbook.branchSheets(db, { from: day, to: day, business, branch: b }),
    },
    business,
    title: 'Test',
  });
  return file;
}

test('three branches send their day files to the owner PC: the group adds up, nothing twice', () => {
  const st = branchPc(1),
    qr = branchPc(2),
    bh = branchPc(3);
  st.day(D1, [1000, 500], 200);
  qr.day(D1, [2000], 300);
  bh.day(D1, [700, 300, 500], 0);

  // the owner's PC is the Khosa Traders PC and has its own (Khosa Traders) sale
  const owner = branchPc(4, KT);
  owner.day(D1, [9000], 0);
  const inbox = fs.mkdtempSync(path.join(tmp, 'owner-'));

  // before any file: only this PC, and nothing for The Pets Medic
  let g = branches.combined(owner.db, inbox, { from: D1, to: D2, business: PM });
  assert.equal(g.branches.length, 1);
  assert.equal(g.total.summary.revenue, 0);

  const first = {
    ST: dayFile(st.db, `ST_${D1}.xlsx`, D1),
    QR: dayFile(qr.db, `QR_${D1}.xlsx`, D1),
    BH: dayFile(bh.db, `BH_${D1}.xlsx`, D1),
  };
  for (const [code, f] of Object.entries(first))
    assert.equal(branches.importBranchFile(owner.db, { user_id: 1 }, f, inbox).code, code);

  g = branches.combined(owner.db, inbox, { from: D1, to: D2, business: PM });
  const by = Object.fromEntries(g.branches.map((b) => [b.code, b.summary]));
  assert.equal(by.ST.revenue, 1500);
  assert.equal(by.QR.revenue, 2000);
  assert.equal(by.BH.revenue, 1500);
  assert.equal(by.KT.revenue, 0, 'the Khosa Traders sale is not a Pets Medic sale');
  assert.equal(g.total.summary.revenue, 5000);
  assert.equal(g.total.summary.expenses, 500);
  assert.equal(g.total.summary.netProfit, 4500);
  assert.equal(g.total.bs.cash, 4500);
  // Khosa Traders on its own still has only its own sale
  assert.equal(
    branches.combined(owner.db, inbox, { from: D1, to: D2, business: KT }).total.summary.revenue,
    9000,
  );
  // the file list the group page shows
  const status = branches.fileStatus(inbox);
  assert.deepEqual(status.map((f) => f.code).sort(), ['BH', 'QR', 'ST']);

  // day 2: Queens Road works another day and sends a newer file (a full copy of its books)
  wait(1100);
  qr.day(D2, [400, 600], 100);
  const qr2 = dayFile(qr.db, `QR_${D2}.xlsx`, D2);
  branches.importBranchFile(owner.db, { user_id: 1 }, qr2, inbox);
  g = branches.combined(owner.db, inbox, { from: D1, to: D2, business: PM });
  const qrNow = g.branches.find((b) => b.code === 'QR').summary;
  assert.equal(qrNow.revenue, 3000, 'day 1 is counted once, not twice');
  assert.equal(g.total.summary.revenue, 6000);
  assert.equal(branches.fileStatus(inbox).length, 3, 'the newer file replaced the older one');
  // only day 2
  assert.equal(
    branches.combined(owner.db, inbox, { from: D2, to: D2, business: PM }).total.summary.revenue,
    1000,
  );

  // yesterday's Queens Road file again: refused, and the figures stay
  assert.throws(
    () => branches.importBranchFile(owner.db, { user_id: 1 }, first.QR, inbox),
    /OLDER/,
  );
  assert.equal(
    branches.combined(owner.db, inbox, { from: D1, to: D2, business: PM }).total.summary.revenue,
    6000,
  );

  // the owner report sees the same three clinics and the same total
  const rep = ownerReport.ownerReport(owner.db, inbox, { cur: { from: D1, to: D2 }, today: D2 });
  assert.deepEqual(rep.clinics.map((c) => c.code).sort(), ['BH', 'QR', 'ST']);
  assert.equal(rep[PM].cur.summary.revenue, 6000);
  assert.equal(rep[KT].cur.summary.revenue, 9000);

  // nothing was copied into the owner PC's own books
  assert.equal(owner.db.prepare('SELECT count(*) n FROM sales').get().n, 1);
  assert.equal(owner.db.prepare('SELECT count(*) n FROM branch_imports').get().n, 4);
});

test('supplier payment plan: the oldest debts are paid first, and nothing more than the money', () => {
  const rows = [
    {
      party_id: 1,
      name: 'A',
      balance: 1000,
      oldest: '2026-08-01',
      d90_plus: 600,
      d61_90: 0,
      d31_60: 400,
      d0_30: 0,
    },
    {
      party_id: 2,
      name: 'B',
      balance: 500,
      oldest: '2026-07-01',
      d90_plus: 300,
      d61_90: 200,
      d31_60: 0,
      d0_30: 0,
    },
    {
      party_id: 3,
      name: 'C',
      balance: 800,
      oldest: '2026-11-20',
      d90_plus: 0,
      d61_90: 0,
      d31_60: 0,
      d0_30: 800,
    },
    {
      party_id: 4,
      name: 'Advance',
      balance: -200,
      oldest: null,
      d90_plus: 0,
      d61_90: 0,
      d31_60: 0,
      d0_30: 0,
    },
  ];
  const none = PAYPLAN.plan(rows, 0);
  assert.equal(none.planned, 0);
  assert.equal(none.owed, 2300);
  assert.equal(none.rows.length, 3, 'a supplier in advance is left out');

  // 1,000: all over-90 (300 + 600), then B's 61–90 gets the last 100
  const p = PAYPLAN.plan(rows, 1000);
  const pay = Object.fromEntries(p.rows.map((r) => [r.name, r.pay]));
  assert.deepEqual(pay, { B: 400, A: 600, C: 0 });
  assert.equal(p.rows[0].name, 'B', 'the supplier with the oldest bill comes first');
  assert.equal(p.covered, 'd90_plus');
  assert.equal(p.planned, 1000);
  assert.equal(p.left, 0);
  assert.equal(p.afterOwed, 1300);
  assert.equal(p.rows.find((r) => r.name === 'A').after, 400);

  // not enough even for the over-90 debts: the oldest supplier first
  const small = PAYPLAN.plan(rows, 350);
  assert.equal(small.rows.find((r) => r.name === 'B').pay, 300);
  assert.equal(small.rows.find((r) => r.name === 'A').pay, 50);
  assert.equal(small.covered, null);

  // more than everything owed: everyone cleared, the rest is left over
  const all = PAYPLAN.plan(rows, 3000);
  assert.equal(all.planned, 2300);
  assert.equal(all.left, 700);
  assert.equal(all.afterOwed, 0);
  assert.ok(all.rows.every((r) => r.after === 0));
});
