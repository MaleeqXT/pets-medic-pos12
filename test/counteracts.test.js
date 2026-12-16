// Owner's request 2026-12-06: neither counter has a Vouchers button (cash-outs and journals are recorded by the admin).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

test('no counter menu offers Vouchers; admin Vouchers report stays', () => {
  const core = fs.readFileSync(path.join(__dirname, '../src/renderer/core.js'), 'utf8');
  const start = core.indexOf('const COUNTER_ACTS = {');
  const end = core.indexOf('\n};', start);
  const acts = vm.runInNewContext(
    '(' + core.slice(start + 'const COUNTER_ACTS = '.length, end + 2) + ')',
  );
  for (const biz of ['pets_medic', 'khosa_traders']) {
    assert.ok(
      // Khosa Traders: the same screen, named Orders (it saves an order or an invoice)
      acts[biz].some((a) => a[0] === 'sale'),
      biz + ' has Sale',
    );
    assert.ok(!acts[biz].some((a) => a[0] === 'vouchers'), biz + ' has no Vouchers');
  }
  const reports = fs.readFileSync(path.join(__dirname, '../src/renderer/owner-reports.js'), 'utf8');
  assert.match(reports, /reportPages\.vouchers = /);
  assert.match(reports, /journalModal\(\)/);
});

test('Supplier pay has no menu entry: it opens from Accounts → Suppliers → Pay', () => {
  const core = fs.readFileSync(path.join(__dirname, '../src/renderer/core.js'), 'utf8');
  const start = core.indexOf('const COUNTER_ACTS = {');
  const menu = core.slice(start, core.indexOf('\n};', start));
  assert.ok(!menu.includes('suppay'), 'no Supplier pay in either counter menu');
  assert.ok(menu.includes('"accounts"'));
  // still a real screen, opened as part of Accounts (the counter must not bounce back to Sale)
  assert.ok(
    core.includes(
      'const COUNTER_SUB_OF = { suppay: "accounts", recovery: "accounts", orders: "stock" };',
    ),
  );
  assert.ok(core.includes('const menuSub = counterMenuOf(cSub);'));
  const acc = fs.readFileSync(path.join(__dirname, '../src/renderer/accounts.js'), 'utf8');
  assert.match(acc, /onclick="accountPay\(\$\{p\.id\}\)"/);
  assert.ok(acc.includes('cSub = sup ? "suppay" : "recovery";'));
  const counter = fs.readFileSync(path.join(__dirname, '../src/renderer/counter.js'), 'utf8');
  assert.match(counter, /cSub='accounts';render\(\)/); // the way back
});

// Owner, 2026-12-08: at Khosa Traders, Recovery is merged into Accounts.
test('Khosa Traders: no Recovery tab; Accounts is on the bar, payments are on the account pages', () => {
  const core = fs.readFileSync(path.join(__dirname, '../src/renderer/core.js'), 'utf8');
  const start = core.indexOf('const COUNTER_ACTS = {');
  const end = core.indexOf('\n};', start);
  const COUNTER_ACTS = vm.runInNewContext(
    '(' + core.slice(start + 'const COUNTER_ACTS = '.length, end + 2) + ')',
  );
  const kt = COUNTER_ACTS.khosa_traders;
  assert.ok(!kt.some((a) => a[0] === 'recovery'), 'no Recovery entry');
  assert.deepEqual(
    kt.filter((a) => a[0] === 'accounts').map((a) => a[3]),
    [1],
    'Accounts once, on the bar',
  );
  // The Pets Medic counter is unchanged: its own Recovery tab, Accounts under More
  const pm = COUNTER_ACTS.pets_medic;
  assert.equal(pm.find((a) => a[0] === 'recovery')[3], 1);
  assert.equal(pm.find((a) => a[0] === 'accounts')[3], undefined);

  // the small rules that route tabs and keys, run for both businesses
  const from = core.indexOf('const COUNTER_SUB_OF = ');
  const to = core.indexOf('function openCounter');
  const fk = core.indexOf('const FKEYS = {');
  const rules = (biz) =>
    vm.runInNewContext(
      core.slice(fk, core.indexOf('};', fk) + 2) +
        core.slice(from, to) +
        ';({ counterMenuOf, counterOpens, fkeyOf, recoveryInAccounts, ordersOnSale })',
      { COUNTER_ACTS, shownBusiness: () => biz },
    );
  const k = rules('khosa_traders');
  assert.equal(k.recoveryInAccounts(), true);
  assert.equal(k.counterOpens('accounts'), 'accounts', 'the tab opens the list of customers');
  assert.equal(k.counterMenuOf('recovery'), 'accounts', "a customer's page keeps Accounts lit");
  assert.equal(k.counterMenuOf('suppay'), 'accounts');
  assert.equal(k.fkeyOf('accounts'), 'F6');
  // One Orders screen: the bill form saves an order or an invoice. Supplier orders sit in Stock.
  assert.equal(kt[0][0], 'sale');
  assert.equal(kt[0][1], 'Orders', 'the sale screen is the Orders tab');
  assert.ok(!kt.some((a) => a[0] === 'orders'), 'no second orders entry');
  assert.equal(k.counterMenuOf('orders'), 'stock', 'orders to suppliers light the Stock tab');
  assert.equal(k.ordersOnSale(), true);
  const p = rules('pets_medic');
  assert.equal(p.recoveryInAccounts(), false);
  assert.equal(p.ordersOnSale(), false);
  assert.equal(p.counterMenuOf('sale'), 'sale');
  assert.equal(p.counterOpens('accounts'), 'accounts');
  assert.equal(p.counterMenuOf('recovery'), 'recovery');
  assert.equal(p.fkeyOf('accounts'), '');
  assert.equal(p.fkeyOf('recovery'), 'F6');

  const acc = fs.readFileSync(path.join(__dirname, '../src/renderer/accounts.js'), 'utf8');
  assert.ok(acc.includes('function accountsTabs(active)'));
  assert.ok(!acc.includes('tab("receive"'), 'no Receive payment part');
  assert.ok(acc.includes('async function saveBillAsOrder()'));
  const counter = fs.readFileSync(path.join(__dirname, '../src/renderer/counter.js'), 'utf8');
  assert.ok(counter.includes('accountsTabs("customer")'));
  assert.ok(counter.includes('function supplierPage(v, p)'));
  assert.ok(counter.includes('onclick="saveBillAsOrder()"'));
  const stock = fs.readFileSync(path.join(__dirname, '../src/renderer/counter-stock.js'), 'utf8');
  assert.ok(stock.includes('id="stkord"'));
});

test('clearing an invoice draft leaves its order open and resets the sale form', async () => {
  const counter = fs.readFileSync(path.join(__dirname, '../src/renderer/counter.js'), 'utf8');
  const start = counter.indexOf('async function clearBill()');
  const end = counter.indexOf('\n}', start) + 2;
  const draft = { orderId: 14, customerId: '2', mop: 'Credit', lines: [{ productId: 3 }] };
  let confirmed = false;
  let renders = 0;
  const state = {
    bill: draft,
    saving: false,
    saleInProgress: false,
    sel: 1,
    resHi: 2,
    askConfirm: async (message) => {
      assert.match(message, /Order #14 will stay open/);
      return confirmed;
    },
    render: () => {
      renders++;
    },
  };
  const clear = vm.runInNewContext(counter.slice(start, end) + ';clearBill', state);
  state.saleInProgress = true;
  await clear();
  assert.equal(state.bill, draft);
  state.saleInProgress = false;
  await clear();
  assert.equal(state.bill, draft);
  assert.equal(renders, 0);
  confirmed = true;
  await clear();
  assert.equal(state.bill, null);
  assert.equal(state.sel, -1);
  assert.equal(state.resHi, 0);
  assert.equal(renders, 1);
});
