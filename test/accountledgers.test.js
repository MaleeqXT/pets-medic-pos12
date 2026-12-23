// List and ledgers (owner, 2026-12-23): customers and suppliers between two dates, every branch.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDatabase } = require('../src/db/connection');
const master = require('../src/db/master');
const branches = require('../src/db/branches');
const balances = require('../src/db/balances');
const transactions = require('../src/db/transactions');
const { accountLedgers, accountLedgersHtml, wholeLedger } = require('../src/main/accountledgers');

const rpFormat = require('../src/main/rpformat');

const PM = 'pets_medic';
const at = (day) => ({ user_id: 1, datetime: `${day} 12:00:00` });

function books(branchId, name) {
  const db = openDatabase(':memory:');
  branches.setThisBranch(db, branchId);
  const ctx = (day) => ({ ...at(day), branch_id: branchId });
  const product = master.saveProduct(db, ctx('2026-10-01'), {
    code: `P${branchId}`,
    name: `Food ${name}`,
    category: 'FOOD',
    unit: 'PCS',
    sale_price: 100,
    business: PM,
  });
  const customer = master.saveParty(db, ctx('2026-10-01'), {
    name: `${name} customer`,
    type: 'customer',
    business: PM,
  });
  const supplier = master.saveParty(db, ctx('2026-10-01'), {
    name: `${name} supplier`,
    type: 'supplier',
    business: PM,
  });
  transactions.recordPurchase(db, ctx('2026-10-02'), {
    business: PM,
    supplier_id: supplier,
    lines: [{ product_id: product, qty: 20, unit_cost: 60 }],
    paid: 0,
    payment_method: 'Cash',
  });
  const sell = (day, qty) =>
    transactions.recordSale(db, ctx(day), {
      business: PM,
      customer_id: customer,
      payment_method: 'Credit',
      lines: [{ product_id: product, qty }],
    }).ref_id;
  sell('2026-10-05', 2);
  sell('2026-11-05', 3);
  const wrong = sell('2026-11-06', 5);
  transactions.reverse(db, ctx('2026-11-06'), 'sales', wrong, 'wrong bill');
  transactions.recordPayment(db, ctx('2026-11-10'), {
    business: PM,
    party_id: customer,
    direction: 'in',
    amount: 150,
    payment_method: 'Cash',
  });
  return { db, customer, supplier };
}

test('list and ledgers: every branch, opening + taken - paid = balance, items on each bill', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-ledgers-'));
  const here = books(1, 'Here'),
    there = books(2, 'There');
  t.after(() => {
    here.db.close();
    there.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  branches.exportBranchFile(there.db, path.join(dir, 'QR.pmbranch'));
  const copies = path.join(dir, 'branches');
  branches.importBranchFile(here.db, { user_id: 1 }, path.join(dir, 'QR.pmbranch'), copies);

  const opts = { side: 'ar', business: PM, from: '2026-11-01', to: '2026-11-30' };
  const list = accountLedgers(here.db, copies, { ...opts, rows: true });
  assert.deepEqual(list.map((r) => [r.name, r.src]).sort(), [
    ['Here customer', 'ST'],
    ['There customer', 'QR'],
  ]);
  for (const r of list) {
    // the wrong bill and its reversal cancel out
    assert.deepEqual([r.opening, r.taken, r.paid, r.closing], [200, 300, 150, 350]);
    assert.equal([r.lastBill, r.lastPaid].join(), '2026-11-05,2026-11-10');
    assert.equal(r.entries.at(-1).balance, r.closing);
    assert.match(r.entries[0].items.join(), new RegExp(`Food ${r.name.split(' ')[0]}`));
  }

  // who owes adds the branches up, and agrees with the list
  const owes = balances.everyBranch(here.db, copies, {
    side: 'ar',
    business: PM,
    asOf: '2026-11-30',
  });
  assert.equal(owes.totals.owed, 700);
  assert.deepEqual(owes.rows.map((r) => r.srcName).sort(), ['Queens Road', 'Satellite Town']);
  assert.equal(
    balances.everyStatement(here.db, copies, { side: 'ar', business: PM }).parties.length,
    2,
  );

  // one account of the other branch only; a supplier's bill lists what was bought
  const [sup, more] = accountLedgers(here.db, copies, {
    side: 'ap',
    business: PM,
    rows: true,
    only: [{ src: 'QR', id: there.supplier }],
  });
  assert.equal(more, undefined);
  assert.equal(sup.closing, 1200);
  assert.match(sup.entries[0].items.join(), /Food There/);

  const html = accountLedgersHtml(here.db, copies, opts);
  assert.match(html, /THE PETS MEDIC/);
  assert.equal(html.split('class="rp-page"').length - 1, 2, 'one page run per account');
  assert.doesNotMatch(html, /KHOSA TRADERS/i);
});

// Owner, 2026-12-23: "why don't we see the balance if the customer owes 25,000?" The account was made
// on this PC too, but its bills are in the branch's books.
test('one statement for an account that stands in the books of two branches', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-elsewhere-'));
  const here = books(1, 'Here'),
    there = books(2, 'There');
  t.after(() => {
    here.db.close();
    there.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const file = path.join(dir, 'QR.pmbranch');
  branches.exportBranchFile(there.db, file);
  branches.importBranchFile(here.db, { user_id: 1 }, file, dir);
  const id = master.saveParty(
    here.db,
    { ...at('2026-11-20'), branch_id: 1 },
    { name: 'THERE  Customer', type: 'customer', business: PM },
  );
  const before = here.db.prepare('SELECT COUNT(*) AS n FROM ledger').get().n;
  const L = wholeLedger(here.db, dir, id, {});
  assert.equal(L.balance, 350, '2 + 3 at 100, 150 paid');
  assert.equal(L.party.id, id, 'the screen keeps its own account');
  assert.deepEqual(L.places, [{ name: 'Queens Road', self: false, balance: 350 }]);
  const bill = L.rows.find((r) => r.refTable === 'sales');
  assert.deepEqual([bill.away, bill.goods[0].name, bill.goods[0].qty], [true, 'Food There', 2]);
  assert.equal(here.db.prepare('SELECT COUNT(*) AS n FROM ledger').get().n, before, 'read only');
  assert.equal(wholeLedger(here.db, dir, here.customer, {}), null, 'nobody else has this one');

  // a new credit bill here: one statement, one running balance, the ages add up
  const product = here.db.prepare('SELECT id FROM products').get().id;
  transactions.recordSale(
    here.db,
    { ...at('2026-11-21'), branch_id: 1 },
    {
      business: PM,
      customer_id: id,
      payment_method: 'Credit',
      lines: [{ product_id: product, qty: 1 }],
    },
  );
  const W = wholeLedger(here.db, dir, id, { to: '2026-12-01' });
  assert.equal(W.balance, 450);
  assert.deepEqual(
    W.places.map((x) => x.balance).sort((x, y) => x - y),
    [100, 350],
  );
  assert.equal(W.rows.at(-1).balance, 450);
  assert.ok(!W.rows.at(-1).away, 'the new bill is of this PC');
  assert.equal(W.slabs.total, 450);
  const page = rpFormat.ledgerHtml(here.db, id, { place: 'Both' }, W).replace(/<[^>]+>/g, ' ');
  assert.match(page, /Food There/);
  assert.match(page, /Food Here/);
  assert.match(page, /INV-B2-\d{6}[\s\S]*INV-B1-\d{6}/, 'each bill keeps its own number');
  const N = wholeLedger(here.db, dir, id, { from: '2026-11-10', to: '2026-12-01' });
  assert.deepEqual([N.broughtForward, N.balance], [500, 450]);
});
