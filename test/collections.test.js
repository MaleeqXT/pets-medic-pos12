// Collections (owner 2026-12-10, "Reorganise reminders"): the bell counts only promises due or
// broken and call-backs that are due, so it can reach zero; "this week" is the 10 biggest balances
// nobody is following; dead money is a clean-up list. Follow-up notes are a record (append-only).
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db/connection');
const master = require('../src/db/master');
const transactions = require('../src/db/transactions');
const collections = require('../src/db/collections');

const at = (datetime) => ({ branch_id: 1, user_id: 1, datetime });
const pay = (db, when, party, amount) =>
  transactions.recordPayment(db, at(when), {
    party_id: party,
    direction: 'in',
    amount,
    payment_method: 'Cash',
  });

function setup() {
  const db = openDatabase(':memory:');
  master.setCutoff(db, '2026-11-30');
  const cut = at('2026-11-30 23:59:59');
  const ids = [];
  for (let i = 1; i <= 12; i++)
    ids.push(
      master.saveParty(db, cut, {
        name: 'Farm ' + i,
        type: 'customer',
        business: 'khosa_traders',
        opening: i * 10000,
      }),
    );
  const dead = master.saveParty(db, cut, {
    name: 'Dead Farm',
    type: 'customer',
    business: 'khosa_traders',
    opening: 500000,
  });
  // the alerts as accountAlerts gives them (only the fields collections reads)
  const alerts = () => [
    ...ids.map((id, i) => ({
      kind: 'overdue',
      party_id: id,
      name: 'Farm ' + (i + 1),
      balance: (i + 1) * 10000,
      text: 'old bills',
    })),
    { kind: 'dead', party_id: dead, name: 'Dead Farm', balance: 500000, text: 'stopped buying' },
    { kind: 'slowing', party_id: ids[0], name: 'Farm 1', balance: 10000, text: 'slower' },
  ];
  const run = (today) =>
    collections.collections(db, { business: 'khosa_traders', today, alerts: alerts() });
  return { db, ids, dead, run };
}

test('this week: the 10 biggest balances to chase; dead money goes to the clean-up list', () => {
  const { ids, dead, run } = setup();
  const c = run('2026-12-20');
  assert.equal(c.counts.today, 0, 'nothing promised yet: the bell is empty');
  assert.deepEqual(
    c.week.map((r) => r.party_id),
    ids.slice(2).reverse(),
    'biggest first, 10 of them',
  );
  assert.equal(c.weekMore, 2);
  assert.equal(c.totals.week, (3 + 4 + 5 + 6 + 7 + 8 + 9 + 10 + 11 + 12) * 10000);
  assert.deepEqual(
    c.cleanup.map((r) => [r.party_id, r.why]),
    [[dead, 'dead']],
  );
  assert.ok(!c.week.some((r) => r.party_id === dead));
});

test('a note needs what it says; dates cannot be in the past; notes cannot be changed', () => {
  const { db, ids } = setup();
  const now = at('2026-12-20 10:00:00');
  const bad = (f, re) =>
    assert.throws(() => collections.addFollowUp(db, now, { party_id: ids[0], ...f }), re);
  bad({ outcome: 'what' }, /Choose what happened/);
  bad({ outcome: 'promise', promise_date: '2026-12-25' }, /How much/);
  bad({ outcome: 'promise', promise_amount: 100 }, /which date/);
  bad({ outcome: 'promise', promise_amount: 100, promise_date: '2026-12-19' }, /already past/);
  bad({ outcome: 'call_back' }, /called again/);
  bad({ outcome: 'dispute' }, /few words/);
  const id = collections.addFollowUp(db, now, { party_id: ids[0], outcome: 'note', note: 'busy' });
  assert.throws(
    () => db.prepare('UPDATE follow_ups SET note = ? WHERE id = ?').run('x', id),
    /record/,
  );
  assert.throws(() => db.prepare('DELETE FROM follow_ups WHERE id = ?').run(id), /record/);
  assert.equal(
    db.prepare('SELECT count(*) n FROM ledger WHERE ref_table = ?').get('follow_ups').n,
    0,
  );
});

test('a promise: off the list while waiting, on the bell when due or broken, gone when kept', () => {
  const { db, ids, run } = setup();
  const big = ids[11]; // Farm 12, 120,000
  collections.addFollowUp(db, at('2026-12-20 10:00:00'), {
    party_id: big,
    outcome: 'promise',
    promise_amount: '20,000',
    promise_date: '2026-12-25',
  });
  let c = run('2026-12-21');
  assert.ok(!c.week.some((r) => r.party_id === big), 'someone is following it');
  assert.equal(c.week.length, 10, 'the next account moves up');
  assert.equal(c.promises[0].status, 'waiting');
  assert.equal(c.counts.today, 0);

  pay(db, '2026-12-22 11:00:00', big, 5000);
  c = run('2026-12-25');
  assert.deepEqual(
    c.today.map((t) => [t.party_id, t.why, t.paid]),
    [[big, 'due', 5000]],
  );
  c = run('2026-12-26');
  assert.equal(c.today[0].why, 'broken');
  assert.equal(c.promises[0].late, 1);
  assert.equal(c.totals.promised, 20000);
  assert.equal(c.totals.promisedPaid, 5000);

  pay(db, '2026-12-26 12:00:00', big, 15000);
  c = run('2026-12-27');
  assert.equal(c.counts.today, 0, 'kept: the bell is empty again');
  assert.equal(c.promises[0].status, 'kept');
  assert.equal(c.counts.promisesOpen, 0);
  assert.ok(
    c.week.some((r) => r.party_id === big),
    'kept: still owes, so it can be chased again',
  );
});

test('call back, dispute and a plain note', () => {
  const { db, ids, run } = setup();
  const [a, b, d] = [ids[11], ids[10], ids[9]];
  collections.addFollowUp(db, at('2026-12-20 10:00:00'), {
    party_id: a,
    outcome: 'call_back',
    next_date: '2026-12-22',
  });
  collections.addFollowUp(db, at('2026-12-20 10:05:00'), {
    party_id: b,
    outcome: 'dispute',
    note: 'says 20,000 was paid in bank',
  });
  collections.addFollowUp(db, at('2026-12-20 10:10:00'), {
    party_id: d,
    outcome: 'note',
    note: 'phone off',
  });
  let c = run('2026-12-21');
  const inWeek = (id) => c.week.some((r) => r.party_id === id);
  assert.ok(!inWeek(a) && !inWeek(b) && !inWeek(d));
  assert.equal(c.counts.today, 0);
  assert.deepEqual(
    c.cleanup.map((r) => r.why),
    ['dispute', 'dead'],
  );
  c = run('2026-12-22');
  assert.deepEqual(
    c.today.map((t) => [t.party_id, t.why]),
    [[a, 'call_back']],
  );
  c = run('2026-12-27');
  assert.ok(
    c.week.some((r) => r.party_id === d),
    'a plain note keeps the account quiet for 7 days',
  );
  assert.equal(collections.followUps(db, b)[0].outcome_text, 'Says the balance is wrong');
});

test('a note without a time from the screen is stamped with the full local date and time', () => {
  const { db, ids } = setup();
  const id = collections.addFollowUp(
    db,
    { branch_id: 1, user_id: 1 },
    { party_id: ids[0], outcome: 'note', note: 'x' },
  );
  const at = db.prepare('SELECT created_at FROM follow_ups WHERE id = ?').get(id).created_at;
  assert.match(at, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
});

test('money paid earlier the same day does not count towards a promise made later', () => {
  const { db, ids, run } = setup();
  pay(db, '2026-12-20 09:00:00', ids[11], 30000);
  collections.addFollowUp(db, at('2026-12-20 10:00:00'), {
    party_id: ids[11],
    outcome: 'promise',
    promise_amount: 20000,
    promise_date: '2026-12-24',
  });
  const p = run('2026-12-21').promises[0];
  assert.equal(p.paid, 0);
  assert.equal(p.status, 'waiting');
});
