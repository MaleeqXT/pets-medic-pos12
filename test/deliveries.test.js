// Khosa Traders deliveries (src/db/deliveries.js): an invoice given to a delivery boy, Packed and
// Delivered with their times, and who may see or change what.
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const master = require('../src/db/master');
const deliveries = require('../src/db/deliveries');
const access = require('../src/main/access');
const bizscope = require('../src/db/bizscope');
const { defaultRoles } = require('../src/access/permissions.json');

const CTX = { branch_id: 4, user_id: 1 };
const BILAL = { key: '0b0f7a0e-0000-4c1c-9b53-000000000001', name: 'Bilal' };
const UMAR = { key: '0b0f7a0e-0000-4c1c-9b53-000000000002', name: 'Umar' };
const TO = { message: 'Call before you come' };

function books() {
  const db = openDatabase(':memory:');
  const id = (x) => Number(x?.id ?? x);
  const product = (code, business) =>
    id(master.saveProduct(db, CTX, { code, name: code, unit: 'VIAL', sale_price: 500, business }));
  const kt = product('K1', 'khosa_traders');
  const pm = product('P1', 'pets_medic');
  const farm = id(
    master.saveParty(db, CTX, {
      type: 'customer',
      business: 'khosa_traders',
      name: 'Malik Farm',
      phone: '03001234567',
      whatsapp: '03001234567',
      address: 'Chak 40',
      farm_name: 'Malik',
    }),
  );
  const sell = () =>
    transactions.recordSale(db, CTX, {
      business: 'khosa_traders',
      customer_id: farm,
      payment_method: 'Credit',
      lines: [{ product_id: kt, qty: 3 }],
    }).ref_id;
  return { db, sell, farm, pm };
}

test('sent, packed, delivered: each step once, in order, with its time', () => {
  const { db, sell, farm } = books();
  const sale = sell();
  const ledger = () => db.prepare('SELECT count(*) n, sum(debit) d FROM ledger').get();
  const before = ledger();
  const id = deliveries.send(db, CTX, sale, BILAL, TO);
  const [d] = deliveries.mine(db, BILAL.key);
  assert.deepEqual(
    [d.status, d.customer, d.phone, d.address, d.message, d.total, d.due, d.no],
    ['sent', 'Malik Farm', '03001234567', 'Chak 40', TO.message, 1500, 1500, 'INV-B4-000001'],
  );
  assert.deepEqual(d.items, [{ name: 'K1', code: 'K1', unit: 'VIAL', qty: 3 }]);
  assert.equal(d.rider_key, undefined);
  assert.deepEqual(deliveries.busy(db), { [BILAL.key]: 1 });

  const start = deliveries.news(db).last;
  assert.throws(() => deliveries.step(db, CTX, id, 'packed', UMAR.key), /not yours/);
  assert.throws(() => deliveries.step(db, CTX, id, 'packed', null), /not yours/);
  assert.throws(() => deliveries.step(db, CTX, id, 'delivered', BILAL.key), /Packed first/);
  assert.throws(() => deliveries.step(db, CTX, id, 'sent', BILAL.key), /Unknown step/);
  const packed = deliveries.step(db, CTX, id, 'packed', BILAL.key);
  assert.equal(packed.status, 'packed');
  assert.equal(deliveries.step(db, CTX, id, 'packed', BILAL.key).packed, packed.packed);
  assert.equal(deliveries.step(db, CTX, id, 'delivered', BILAL.key).status, 'delivered');

  const news = deliveries.news(db, start);
  assert.deepEqual(
    news.rows.map((r) => [r.status, r.rider, r.customer, r.no]),
    [
      ['delivered', 'Bilal', 'Malik Farm', 'INV-B4-000001'],
      ['packed', 'Bilal', 'Malik Farm', 'INV-B4-000001'],
    ],
  );
  assert.deepEqual(deliveries.news(db, news.last).rows, []);
  assert.deepEqual(deliveries.news(db, 999).rows, []); // older books were put back
  assert.deepEqual(deliveries.busy(db), {});
  assert.throws(() => deliveries.send(db, CTX, sale, UMAR, TO, { replace: true }), /delivered/);
  assert.throws(() => deliveries.cancel(db, CTX, id, 'x'), /already delivered/);
  assert.throws(() => db.prepare('DELETE FROM deliveries').run(), /cannot change/);
  assert.throws(() => db.prepare("UPDATE delivery_events SET datetime = 'x'").run(), /cannot/);
  assert.deepEqual(ledger(), before); // no money moved
});

test('the times are measured from step to step', () => {
  const { db, sell } = books();
  db.prepare(
    `INSERT INTO deliveries (id, datetime, branch_id, business, sale_id, rider_key, rider, customer, address)
     VALUES (1, '2026-12-22 10:00:00', 4, 'khosa_traders', ?, ?, 'Bilal', 'Malik Farm', 'Chak 40')`,
  ).run(sell(), BILAL.key);
  const step = db.prepare(
    'INSERT INTO delivery_events (delivery_id, status, datetime) VALUES (1, ?, ?)',
  );
  step.run('packed', '2026-12-22 10:12:30');
  // still open: it stays on today's list, but an earlier day shows only its own
  const on = (day, today) => deliveries.list(db, { from: day, to: day, today }).length;
  assert.equal(on('2026-12-23', '2026-12-23'), 1);
  assert.equal(on('2026-12-23', '2026-12-24'), 0);
  step.run('delivered', '2026-12-22 11:02:30');
  assert.equal(deliveries.list(db, { from: '2026-12-23', to: '2026-12-23' }).length, 0);
  const [d] = deliveries.list(db, { from: '2026-12-22', to: '2026-12-22' });
  assert.deepEqual([d.packSeconds, d.deliverSeconds, d.totalSeconds], [750, 3000, 3750]);
  assert.deepEqual(deliveries.mine(db, BILAL.key), []); // finished on an earlier day
});

test('the delivery boy cancels his own, with the reason, and the admin is told', () => {
  const { db, sell } = books();
  const sale = sell();
  const id = deliveries.send(db, CTX, sale, BILAL, TO);
  const start = deliveries.news(db).last;
  const stop = (key, why) => deliveries.step(db, CTX, id, 'cancelled', key, why);
  assert.throws(() => stop('somebody-else', 'x'), /not yours/);
  assert.throws(() => stop(BILAL.key, '  '), /why/);
  const d = stop(BILAL.key, 'Shop closed');
  assert.deepEqual([d.status, d.reason], ['cancelled', `${BILAL.name}: Shop closed`]);
  assert.equal(stop(BILAL.key, 'again').reason, d.reason); // pressed twice: the first time counts
  assert.deepEqual(
    deliveries.news(db, start).rows.map((r) => [r.status, r.note]),
    [['cancelled', d.reason]],
  );
  // the invoice stands, and it can be sent again; the admin's own cancellation is no news to the admin
  assert.ok(!db.prepare('SELECT 1 FROM sales WHERE reversed_of = ?').get(sale));
  const again = deliveries.send(db, CTX, sale, BILAL, TO);
  const now = deliveries.news(db).last;
  deliveries.cancel(db, CTX, again, 'Not today');
  assert.deepEqual(deliveries.news(db, now).rows, []);
  const done = deliveries.send(db, CTX, sale, BILAL, TO);
  deliveries.step(db, CTX, done, 'packed', BILAL.key);
  deliveries.step(db, CTX, done, 'delivered', BILAL.key);
  assert.throws(
    () => deliveries.step(db, CTX, done, 'cancelled', BILAL.key, 'late'),
    /already delivered/,
  );
});

test('given to somebody else, cancelled, or the invoice reversed', () => {
  const { db, sell, pm } = books();
  const sale = sell();
  const first = deliveries.send(db, CTX, sale, BILAL, TO);
  assert.throws(() => deliveries.send(db, CTX, sale, UMAR, TO), /already with Bilal/);
  const second = deliveries.send(db, CTX, sale, UMAR, TO, { replace: true });
  assert.equal(deliveries.mine(db, BILAL.key)[0].reason, 'Given to Umar');
  assert.throws(() => deliveries.step(db, CTX, first, 'packed', BILAL.key), /cancelled/);
  assert.throws(() => deliveries.cancel(db, CTX, second, ' '), /why/);
  assert.equal(deliveries.cancel(db, CTX, second, 'Shop closed').status, 'cancelled');

  const other = sell();
  const id = deliveries.send(db, CTX, other, BILAL, TO);
  transactions.reverse(db, CTX, 'sales', other, 'typed twice');
  assert.equal(deliveries.one(db, id).status, 'cancelled');
  assert.throws(() => deliveries.step(db, CTX, id, 'packed', BILAL.key), /cancelled/);
  assert.throws(() => deliveries.send(db, CTX, other, BILAL, TO), /reversed/);
  assert.deepEqual(deliveries.busy(db), {});

  // no address on the customer's account: only the note tells where to
  db.prepare("UPDATE parties SET address = '', phone = '920000000000', whatsapp = ''").run();
  const bare = deliveries.one(
    db,
    deliveries.send(db, CTX, sell(), BILAL, { message: 'Main Bazar' }),
  );
  assert.deepEqual([bare.address, bare.phone, bare.message], ['', null, 'Main Bazar']);
  assert.throws(() => deliveries.send(db, CTX, sell(), null, TO), /delivery boy/);
  const clinic = transactions.recordSale(
    db,
    { ...CTX, branch_id: 1 },
    {
      business: 'pets_medic',
      payment_method: 'Bank',
      paid: 500,
      lines: [{ product_id: pm, qty: 1 }],
    },
  ).ref_id;
  assert.throws(() => deliveries.send(db, CTX, clinic, BILAL, TO), /Khosa Traders/);
});

test('a delivery boy may do his own steps and nothing else', () => {
  const permissions = access.clean(defaultRoles['Delivery boy'].permissions);
  const p = access.profile(permissions);
  assert.deepEqual([p.canCounter, p.canOffice, p.seesBooks, p.rider], [false, false, false, true]);
  for (const office of [false, true]) {
    const may = Object.keys(access.RULES).filter((name) =>
      access.allowed(`db:${name}`, ['sale', {}], { permissions, office }),
    );
    assert.ok(may.includes('myDeliveries') && may.includes('deliveryStep'));
    for (const no of ['state', 'post', 'reverse', 'deliveries', 'deliveryRiders', 'cancelDelivery'])
      assert.ok(!may.includes(no), no);
  }
  assert.equal(access.profile(access.ALL).rider, false);
  const cashier = access.clean(defaultRoles['Khosa Traders Cashier'].permissions);
  const till = (name) => access.allowed(`db:${name}`, [], { permissions: cashier, office: false });
  assert.ok(till('deliveryRiders') && till('sendDelivery') && till('state'));
  assert.ok(!till('deliveries') && !till('deliveryStep'));
  // The Pets Medic has none of it
  assert.throws(
    () => bizscope.check('pets_medic', { name: 'deliveries', args: [], read: () => null }),
    /other business/,
  );
});
