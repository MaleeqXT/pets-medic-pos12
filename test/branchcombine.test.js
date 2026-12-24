// Any branch PC can bring in the other branches' files and see all of them together, with
// nothing counted twice; each branch can also save its day as an Excel file. Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const XLSX = require('xlsx');
const { openDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const branches = require('../src/db/branches');
const workbook = require('../src/db/workbook');

const PM = 'pets_medic';
const KT = 'khosa_traders';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-combine-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

// One PC with a product bought in and some sales on 2026-11-02 and 2026-11-03.
function pc(branchId, business, sales) {
  const db = openDatabase(':memory:');
  branches.setThisBranch(db, branchId);
  const at = (dt) => ({ branch_id: branchId, user_id: 1, datetime: dt });
  const prod = Number(
    db
      .prepare(
        `INSERT INTO products (code, name, company, unit, sale_price, business) VALUES ('P1', 'Rabies vaccine', 'Zoetis', 'VIAL', 1000, ?)`,
      )
      .run(business).lastInsertRowid,
  );
  transactions.recordOpening(db, at('2026-10-01 00:00:00'), {
    kind: 'cash',
    business,
    payment_method: 'Cash',
    amount: 100000,
  });
  transactions.recordPurchase(db, at('2026-10-01 09:00:00'), {
    business,
    paid: 60000,
    payment_method: 'Cash',
    lines: [{ product_id: prod, qty: 100, unit_cost: 600 }],
  });
  for (const [dt, qty] of sales)
    transactions.recordSale(db, at(dt), {
      business,
      payment_method: 'Cash',
      lines: [{ product_id: prod, qty }],
    });
  return { db, at, prod };
}
const file = (name) => path.join(tmp, name);

test('Queens Road brings in the other branches and sees all three, nothing twice', () => {
  const st = pc(1, PM, [['2026-11-02 10:00:00', 3]]);
  const qr = pc(2, PM, [['2026-11-02 11:00:00', 2]]);
  const bh = pc(3, PM, [
    ['2026-11-02 12:00:00', 1],
    ['2026-11-03 12:00:00', 4],
  ]);
  const dir = file('qr-branches');
  const range = { from: '2026-11-01', to: '2026-11-30', business: PM };

  const stFile = file('ST.pmbranch');
  branches.exportBranchFile(st.db, stFile);
  const bhOld = file('BH-old.pmbranch');
  branches.exportBranchFile(bh.db, bhOld);
  branches.importBranchFile(qr.db, { user_id: 1 }, stFile, dir);
  branches.importBranchFile(qr.db, { user_id: 1 }, bhOld, dir);

  let c = branches.combined(qr.db, dir, range);
  assert.deepEqual(c.branches.map((b) => b.code).sort(), ['BH', 'QR', 'ST']);
  assert.equal(c.total.summary.sales, (3 + 2 + 5) * 1000);

  // The same file again is refused; it can never be added twice.
  assert.throws(() => branches.importBranchFile(qr.db, { user_id: 1 }, stFile, dir), /already in/);

  // Bhalwal sells more and sends a newer file: it replaces the old one, it is not added to it.
  transactions.recordSale(bh.db, bh.at('2026-11-04 12:00:00'), {
    business: PM,
    payment_method: 'Cash',
    lines: [{ product_id: bh.prod, qty: 10 }],
  });
  const bhNew = file('BH-new.pmbranch');
  branches.exportBranchFile(bh.db, bhNew);
  branches.importBranchFile(qr.db, { user_id: 1 }, bhNew, dir);
  c = branches.combined(qr.db, dir, range);
  assert.equal(c.branches.length, 3);
  assert.equal(c.total.summary.sales, (3 + 2 + 15) * 1000);
  const bhRow = c.branches.find((b) => b.code === 'BH');
  assert.equal(bhRow.summary.sales, 15000);
  assert.deepEqual(bhRow.daily, { '2026-11-02': 1000, '2026-11-03': 4000, '2026-11-04': 10000 });
  assert.equal(bhRow.top[0].name, 'Rabies vaccine');
  assert.equal(bhRow.top[0].qty, 15);

  // Going back to the older Bhalwal file needs the owner's say-so.
  assert.throws(() => branches.importBranchFile(qr.db, { user_id: 1 }, bhOld, dir), /OLDER/);

  // Its own file is refused at Queens Road, as before.
  const qrFile = file('QR.pmbranch');
  branches.exportBranchFile(qr.db, qrFile);
  assert.throws(() => branches.importBranchFile(qr.db, { user_id: 1 }, qrFile, dir), /this PC/);

  // Satellite Town can bring in the same files in its own folder and gets the same totals.
  const stDir = file('st-branches');
  branches.importBranchFile(st.db, { user_id: 1 }, qrFile, stDir);
  branches.importBranchFile(st.db, { user_id: 1 }, bhNew, stDir);
  const atSt = branches.combined(st.db, stDir, range);
  assert.equal(atSt.total.summary.sales, c.total.summary.sales);
  assert.ok(Math.abs(atSt.total.bs.difference) < 1);
});

test('each business is combined on its own, with the period before for comparison', () => {
  const st = pc(1, PM, [['2026-11-10 10:00:00', 2]]);
  const kt = pc(4, KT, [
    ['2026-10-10 10:00:00', 5],
    ['2026-11-10 10:00:00', 7],
  ]);
  const dir = file('st-kt');
  const ktFile = file('KT.pmbranch');
  branches.exportBranchFile(kt.db, ktFile);
  branches.importBranchFile(st.db, { user_id: 1 }, ktFile, dir);

  const pm = branches.combined(st.db, dir, { from: '2026-11-01', to: '2026-11-30', business: PM });
  assert.equal(pm.total.summary.sales, 2000);
  const k = branches.combined(st.db, dir, { from: '2026-11-01', to: '2026-11-30', business: KT });
  assert.equal(k.total.summary.sales, 7000);
  assert.deepEqual(k.previous, { from: '2026-10-01', to: '2026-10-31' });
  assert.equal(k.total.prev.revenue, 5000);
});

test('the day Excel file has the sales and money but no cost or profit', () => {
  const qr = pc(2, KT, [['2026-11-02 11:00:00', 2]]);
  const sheets = workbook.branchSheets(qr.db, {
    from: '2026-11-02',
    to: '2026-11-02',
    business: KT,
    branch: branches.thisBranch(qr.db),
  });
  assert.deepEqual(Object.keys(sheets), [
    'Sales summary', // by category, then by item (2026-12-23)
    'Money summary',
    'Sales',
    'Expenses',
    'Recoveries',
    'Stock written down',
    'Stock moved, not sold',
    'Stock on hand',
    'Credit customers', // who owes, oldest first (2026-12-22)
  ]);
  assert.equal(sheets.Sales.length, 2);
  const [head, row] = sheets.Sales;
  assert.equal(row[head.indexOf('Company')], 'Zoetis');
  assert.equal(row[head.indexOf('Amount')], 2000);
  assert.deepEqual(sheets['Stock on hand'][1].slice(-2), ['VIAL', 98]);
  const text = JSON.stringify(sheets).toLowerCase();
  assert.ok(!/cost|profit|margin/.test(text), 'no cost or profit in the counter workbook');

  const out = file('day.xlsx');
  workbook.writeWorkbook(out, sheets);
  const back = XLSX.readFile(out);
  assert.deepEqual(back.SheetNames, Object.keys(sheets));
});

test('the owner report adds the branches up and raises the red flags', () => {
  const OR = require('../src/db/ownerreport');
  const st = pc(1, PM, [['2026-11-02 10:00:00', 3]]);
  const kt = pc(4, KT, [
    ['2026-10-10 10:00:00', 5],
    ['2026-11-10 10:00:00', 7],
  ]);
  const at = kt.at;
  const party = (name, type) =>
    Number(
      kt.db
        .prepare(`INSERT INTO parties (name, type, phone, business) VALUES (?, ?, '', ?)`)
        .run(name, type, KT).lastInsertRowid,
    );
  const vak = party('Vaksindo', 'supplier'),
    doc = party('Dr Hamza', 'supplier'),
    farm = party('Bilal Farm', 'customer');
  transactions.recordPurchase(kt.db, at('2026-11-05 10:00:00'), {
    business: KT,
    supplier_id: vak,
    paid: 0,
    lines: [{ product_id: kt.prod, qty: 10, unit_cost: 600 }],
  });
  transactions.recordPayment(kt.db, at('2026-11-06 10:00:00'), {
    party_id: doc,
    direction: 'out',
    amount: 5000,
    payment_method: 'Cash',
  });
  transactions.recordSale(kt.db, at('2026-11-07 10:00:00'), {
    business: KT,
    payment_method: 'Credit',
    customer_id: farm,
    lines: [{ product_id: kt.prod, qty: 4 }],
  });
  transactions.recordPayment(kt.db, at('2026-11-20 10:00:00'), {
    party_id: farm,
    direction: 'in',
    amount: 1000,
    discount: 1500,
    payment_method: 'Cash',
    note: 'settled by phone',
  });
  const dir = file('or-branches');
  const f = file('KT-or.pmbranch');
  branches.exportBranchFile(kt.db, f);
  branches.importBranchFile(st.db, { user_id: 1 }, f, dir);

  const r = OR.ownerReport(st.db, dir, { month: '2026-11', today: '2026-12-03' });
  assert.equal(r.prev.month, '2026-10');
  assert.equal(r.khosa_traders.cur.summary.revenue, 7000 + 4000);
  assert.equal(r.khosa_traders.prev.summary.revenue, 5000);
  assert.equal(r.pets_medic.cur.summary.revenue, 3000);
  assert.deepEqual(
    r.clinics.map((c) => c.code),
    ['ST'],
  );
  assert.equal(r.khosa_traders.cur.byCompany[0].company, 'Zoetis');
  const c = r.customers.khosa_traders.find((x) => x.name === 'Bilal Farm');
  assert.equal(c.end, 4000 - 1000 - 1500);
  assert.equal(c.reducedNoReceipt, 1500);
  assert.equal(c.seg, 'Paid in period');
  const titles = r.flags.map((x) => x.t);
  assert.ok(titles.includes('Customer balances cut with no receipt'), titles.join(' | '));
  assert.ok(titles.some((t) => /^Vaksindo: bought 6,000 in this period, nothing paid/.test(t)));
  assert.ok(titles.includes('Payments to payees with no purchase record'));
  // Nothing in the report is written anywhere: the branch file is unchanged.
  assert.equal(branches.readInfo(path.join(dir, 'KT.sqlite')).code, 'KT');
});

test('every owner-report figure can be traced to its entries, and the totals agree', () => {
  const OR = require('../src/db/ownerreport');
  const DR = require('../src/db/drill');
  const st = pc(1, PM, [['2026-11-02 10:00:00', 3]]);
  const kt = pc(4, KT, [['2026-11-10 10:00:00', 7]]);
  const farm = Number(
    kt.db
      .prepare(
        `INSERT INTO parties (name, type, phone, business) VALUES ('Bilal Farm', 'customer', '', ?)`,
      )
      .run(KT).lastInsertRowid,
  );
  const bill = transactions.recordSale(kt.db, kt.at('2026-11-12 10:00:00'), {
    business: KT,
    payment_method: 'Credit',
    customer_id: farm,
    lines: [{ product_id: kt.prod, qty: 4 }],
  });
  transactions.recordPayment(kt.db, kt.at('2026-11-20 10:00:00'), {
    party_id: farm,
    direction: 'in',
    amount: 2500,
    payment_method: 'Cash',
  });
  const dir = file('drill-branches');
  const f = file('KT-drill.pmbranch');
  branches.exportBranchFile(kt.db, f);
  branches.importBranchFile(st.db, { user_id: 1 }, f, dir);

  // Any period, compared with any other: 5 to 25 November against the same dates a year before.
  const r = OR.ownerReport(st.db, dir, {
    cur: { from: '2026-11-05', to: '2026-11-25' },
    prev: 'year',
    today: '2026-12-03',
  });
  assert.equal(r.cur.label, '5 Nov – 25 Nov 2026');
  assert.equal(r.prev.from, '2025-11-05');
  assert.equal(r.cur.days, 21);
  const x = r.khosa_traders.cur;
  assert.equal(x.summary.revenue, 7000 + 4000);
  const P = { from: r.cur.from, to: r.cur.to, business: KT };
  // Sales = the revenue entries, record by record.
  const sales = DR.trace(st.db, dir, { ...P, accounts: ['revenue:*'], sign: 'cr' });
  assert.equal(sales.total, x.summary.revenue);
  assert.equal(sales.count, 2);
  // Collected = sales − sold on credit + recovered, each part traceable.
  const credit = DR.trace(st.db, dir, {
    ...P,
    accounts: ['ar'],
    sign: 'dr',
    refTables: ['sales', 'opd', 'sale_returns'],
  });
  const rec = DR.trace(st.db, dir, { ...P, accounts: ['money:*'], sign: 'dr', direction: 'in' });
  assert.equal(credit.total, x.summary.creditGiven);
  assert.equal(rec.total, 2500);
  assert.equal(x.collected, sales.total - credit.total + rec.total);
  // Owed = who owes, and their statement ends on the same figure.
  const owed = DR.parties(st.db, dir, { business: KT, side: 'ar', to: r.cur.to });
  assert.equal(owed.total, x.bs.receivables);
  const stmt = DR.statement(st.db, dir, { source: 'KT', party_id: farm, to: r.cur.to });
  assert.equal(stmt.closing, 4000 - 2500);
  // The lines behind the sales carry the cost; the bill shows balanced postings.
  const lines = DR.lines(st.db, dir, { ...P, withCost: true });
  assert.equal(lines.total, x.summary.revenue);
  assert.equal(lines.cost, x.summary.cogs);
  const e = DR.entry(st.db, dir, { source: 'KT', table: 'sales', id: bill.ref_id });
  const dr = e.ledger.reduce((t, l) => t + l.debit, 0),
    cr = e.ledger.reduce((t, l) => t + l.credit, 0);
  assert.equal(dr, cr);
  assert.equal(e.party.name, 'Bilal Farm');
  // The day book lists both branches; money per method runs start + in − out = end.
  const day = DR.dayBook(st.db, dir, { day: '2026-11-12' });
  const ktDay = day.find((d) => d.src === 'KT');
  assert.equal(ktDay.records.length, 1);
  assert.equal(day.length, 2);
  for (const m of ktDay.money)
    assert.equal(m.end, Math.round((m.start + m.inn - m.out) * 100) / 100);
  // The clinic sold on 2 November only: outside this period, so no clinic row.
  assert.equal(r.clinics.length, 0);
});

test('the owner report shows all branches or one branch picked by the owner', () => {
  const OR = require('../src/db/ownerreport');
  const st = pc(1, PM, [['2026-11-02 10:00:00', 3]]);
  const qr = pc(2, PM, [['2026-11-04 10:00:00', 5]]);
  const dir = file('or-pick');
  const f = file('QR-pick.pmbranch');
  branches.exportBranchFile(qr.db, f);
  branches.importBranchFile(st.db, { user_id: 1 }, f, dir);
  const opts = { month: '2026-11', today: '2026-12-03' };

  const all = OR.ownerReport(st.db, dir, opts);
  assert.equal(all.branch, null);
  assert.equal(all.pets_medic.cur.summary.revenue, 8000);
  assert.deepEqual(all.clinics.map((c) => c.code).sort(), ['QR', 'ST']);
  // every branch is listed; Bhalwal and KT have sent nothing yet
  const ready = Object.fromEntries(all.branches.map((b) => [b.code, b.ready]));
  assert.deepEqual(ready, { ST: true, QR: true, BH: false, KT: false });

  const one = OR.ownerReport(st.db, dir, { ...opts, branch: 'QR' });
  assert.equal(one.branch, 'QR');
  assert.equal(one.pets_medic.cur.summary.revenue, 5000);
  assert.deepEqual(
    one.clinics.map((c) => c.code),
    ['QR'],
  );
  assert.deepEqual(
    one.sources.map((s) => s.code),
    ['QR'],
  );
  assert.equal(one.branches.length, 4, 'the picker still lists every branch');

  // a branch with no books here still opens, empty, and says so
  const bh = OR.ownerReport(st.db, dir, { ...opts, branch: 'BH' });
  assert.equal(bh.branch, 'BH');
  assert.equal(bh.noBooks, true);
  assert.equal(bh.pets_medic.cur.summary.revenue, 0);
  assert.equal(one.noBooks, false);
  // a code that is no branch at all = all branches
  assert.equal(OR.ownerReport(st.db, dir, { ...opts, branch: 'XX' }).branch, null);
});
