// One number for every document: invoice, purchase order, payment… (owner, 2026-12-23): the same
// number in the ledger, on the paper and in the app, and it can be found by that number.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const branches = require('../src/db/branches');
const drill = require('../src/db/drill');
const { ownerReport } = require('../src/db/ownerreport');
const bizscope = require('../src/db/bizscope');
const { fullLedger } = require('../src/db/fullledger');
const { loadState } = require('../src/db/state');
const { receiptHtml, statementHtml } = require('../src/main/receipt');
const N = require('../src/docnumbers');

const KT = 'khosa_traders';
const PM = 'pets_medic';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-docno-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const idOf = (saved) => Number(saved.ref_id ?? saved.id ?? saved);
let made = 0;
function pc(branch, business) {
  const file = path.join(tmp, `pc${++made}.sqlite`);
  const db = openDatabase(file);
  branches.setThisBranch(db, branch);
  const at = (datetime) => ({ branch_id: branch, user_id: 1, datetime });
  const insert = (sql, ...v) => Number(db.prepare(sql).run(...v).lastInsertRowid);
  const party = (name, type) =>
    insert('INSERT INTO parties (name, type, business) VALUES (?, ?, ?)', name, type, business);
  const customer = party('Farm One', 'customer');
  const supplier = party('Vaccine Co', 'supplier');
  const product = insert(
    "INSERT INTO products (code, name, unit, sale_price, business) VALUES ('P1', 'ND vaccine', 'VIAL', 1000, ?)",
    business,
  );
  transactions.recordPurchase(db, at('2026-12-01 09:00:00'), {
    business,
    supplier_id: supplier,
    paid: 0,
    lines: [{ product_id: product, qty: 50, unit_cost: 600 }],
  });
  const sale = (note = '') => {
    const saved = transactions.recordSale(db, at('2026-12-02 10:00:00'), {
      business,
      customer_id: customer,
      payment_method: 'Credit',
      is_credit: true,
      paid: 0,
      note,
      lines: [{ product_id: product, qty: 2 }],
    });
    return idOf(saved);
  };
  return { db, file, at, customer, supplier, product, sale, business };
}

test('every kind of document has its own prefix and nothing repeats', () => {
  assert.equal(N.docNo('sales', { id: 123, branch_id: 4 }), 'INV-B4-000123');
  assert.equal(N.docNo('orders', { id: 7, branch_id: 1, kind: 'purchase' }), 'ORD-B1-000007');
  assert.equal(N.docNo('purchases', { id: 7, branch_id: 1 }), 'PO-B1-000007');
  assert.equal(N.docNo('orders', { id: 7, branch_id: 1, kind: 'sale' }), 'SO-B1-000007');
  assert.equal(N.docNo('payments', { id: 9, branch_id: 1, direction: 'in' }), 'REC-B1-000009');
  assert.equal(N.docNo('payments', { id: 9, branch_id: 1, direction: 'out' }), 'PAY-B1-000009');
  const made = Object.keys(N.KINDS);
  assert.equal(new Set(made).size, made.length);
  // the search knows every prefix that can be printed
  for (const [prefix, [table, column, values]] of Object.entries(N.KINDS))
    for (const v of values || [null])
      assert.ok(N.docNo(table, { id: 1, branch_id: 1, [column]: v }).startsWith(`${prefix}-B1-`));
});

test('what may be typed in the search box', () => {
  const ok = (text, prefix, branch, id) =>
    assert.deepEqual(N.parse(text), { prefix, branch, id }, text);
  ok('INV-B4-000123', 'INV', 4, 123);
  ok(' inv 123 ', 'INV', null, 123);
  ok('po12', 'PO', null, 12);
  ok('PUR-B4-000012', 'PO', 4, 12); // on paper printed before purchases became POs
  ok('#123', '', null, 123);
  ok('123', '', null, 123);
  ok('RP-6', 'RP', null, 6);
  for (const text of ['', 'cat food', 'P1', 'XYZ-12', 'INV-']) assert.equal(N.parse(text), null);
  const row = { id: 123, no: 'INV-B4-000123', note: 'Retail Plus bill 6' };
  for (const text of ['INV-B4-000123', 'inv 123', '123', 'rp-6', '6'])
    assert.ok(N.matches(N.parse(text), row), text);
  for (const text of ['INV-B1-000123', 'REC-123', 'RP-123', 'INV-6'])
    assert.ok(!N.matches(N.parse(text), row), text);
});

test('the same number in the ledger, on the paper and in the app', () => {
  const s = pc(4, KT);
  const sale = s.sale();
  const paid = idOf(
    transactions.recordPayment(s.db, s.at('2026-12-03 10:00:00'), {
      party_id: s.customer,
      direction: 'in',
      amount: 500,
      payment_method: 'Bank',
      bank_ref: 'MBL-2247',
    }),
  );
  const order = idOf(
    transactions.recordOrder(s.db, s.at('2026-12-03 11:00:00'), {
      kind: 'purchase',
      party_id: s.supplier,
      business: KT,
      lines: [{ product_id: s.product, qty: 5, price: 600 }],
    }),
  );
  const inv = `INV-B4-${String(sale).padStart(6, '0')}`;
  const rec = `REC-B4-${String(paid).padStart(6, '0')}`;
  const po = `ORD-B4-${String(order).padStart(6, '0')}`;

  const L = fullLedger(s.db, s.customer);
  assert.deepEqual(
    L.rows.map((r) => r.ref),
    [`Sale Invoice ${inv}`, `Customer Receipt ${rec}`],
  );
  const page = statementHtml(s.db, L);
  assert.ok(page.includes(inv) && page.includes(rec));
  assert.ok(receiptHtml(s.db, 'sales', sale).includes(inv));
  assert.ok(receiptHtml(s.db, 'payments', paid).includes(rec));
  assert.ok(receiptHtml(s.db, 'orders', order).includes(po));

  const state = loadState(s.db, { office: true });
  assert.equal(state.sales.find((x) => x.id === sale).no, inv);
  assert.equal(state.payments.find((x) => x.id === paid).no, rec);
  assert.equal(state.orders.find((x) => x.id === order).no, po);

  // a reversal has a number of its own and names the entry it takes back
  const back = idOf(
    transactions.reverse(s.db, s.at('2026-12-04 10:00:00'), 'payments', paid, 'wrong'),
  );
  const x = loadState(s.db, { office: true }).payments.find((p) => p.id === back);
  assert.notEqual(x.no, rec);
  assert.equal(x.refNo, rec);

  const nos = (text) => drill.findDocument(s.db, tmp, { text }).map((d) => d.no);
  assert.deepEqual(nos(po), [po]);
  assert.deepEqual(nos(inv.toLowerCase()), [inv]);
  assert.ok(nos('mbl-2247').includes(rec), 'a bank reference finds its payment');
  assert.deepEqual(nos('INV-B1-000001'), [], 'another branch');
  assert.deepEqual(nos('INV-B4-999999'), []);
  s.db.close();
});

test('the search reaches the other branches and the old Retail Plus numbers, one business only', () => {
  const st = pc(1, PM);
  const old = st.sale('Retail Plus bill 6');
  const file = path.join(tmp, 'ST.xlsx');
  branches.exportBranchFile(st.db, file, { appVersion: 'test' });
  st.db.close();
  const kt = pc(4, KT);
  const dir = path.join(tmp, 'branches');
  fs.mkdirSync(dir);
  branches.importBranchFile(kt.db, { user_id: 1 }, file, dir);
  const mine = kt.sale('Retail Plus bill 61');

  const found = (text, business) =>
    drill.findDocument(kt.db, dir, { text, business }).map((d) => `${d.src}:${d.no}`);
  const stNo = `ST:INV-B1-${String(old).padStart(6, '0')}`;
  assert.deepEqual(found('RP-6'), [stNo], 'and not RP-61');
  assert.deepEqual(found(stNo.slice(3)), [stNo]);
  assert.deepEqual(found('RP-6', KT), []);
  assert.deepEqual(found(`INV ${mine}`, KT), [`KT:INV-B4-${String(mine).padStart(6, '0')}`]);
  // the record opens with its own number
  assert.equal(
    drill.entry(kt.db, dir, { source: 'ST', table: 'sales', id: old }).no,
    stNo.slice(3),
  );
  // books limited to one business (a web account) give nothing of the other
  const limited = bizscope.openBooks(kt.file, PM);
  assert.deepEqual(drill.findDocument(limited, dir, { text: `INV-B4-${mine}` }), []);
  // each day report says what was sold, product by product
  const day = drill.dayBook(kt.db, dir, { day: '2026-12-02', business: KT });
  const sold = day.flatMap((b) => b.products.map((p) => [b.src, p.name, p.qty, p.unit, p.amount]));
  assert.deepEqual(sold, [['KT', 'ND vaccine', 2, 'VIAL', 2000]]);
  const rep = ownerReport(kt.db, dir, {
    cur: { from: '2026-12-01', to: '2026-12-02' },
    today: '2026-12-23',
  });
  assert.deepEqual(
    [rep.sold[KT], rep.sold[PM]].map((l) => l.map((p) => [p.branch, p.qty])),
    [[['Khosa Traders', 2]], [['Satellite Town', 2]]],
  );
  limited.close();
  kt.db.close();
});
