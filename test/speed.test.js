'use strict';
// What makes the POS fast must never show old figures or keep a person in who was put out.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const { makeSignInCache } = require('../src/web/signin-cache');
const { makeAnswers } = require('../src/main/answers');

const later = () => new Promise((r) => setImmediate(r));

test('who is signed in: remembered for a moment, asked again behind, forgotten at once', async () => {
  let clock = 0;
  let asked = 0;
  let answer = { role: 'Cashier' };
  const c = makeSignInCache(
    async () => {
      asked++;
      return answer;
    },
    { now: () => clock },
  );
  assert.equal((await c.read('a')).role, 'Cashier');
  await Promise.all([c.read('a'), c.read('a')]);
  assert.equal(asked, 1, 'the answer is used again');

  // changed outside the app: the old answer once more, then the new one
  answer = { role: 'Manager' };
  clock = 20000;
  assert.equal((await c.read('a')).role, 'Cashier');
  await later();
  assert.equal((await c.read('a')).role, 'Manager');

  // changed in the app: at once
  answer = null;
  c.forget();
  assert.equal(await c.read('a'), null);

  // Laravel busy: the last answer counts, but not for ever
  answer = { role: 'Cashier' };
  await c.read('a');
  answer = undefined;
  clock += 120000;
  assert.equal((await c.read('a')).role, 'Cashier');
  clock += 300000;
  assert.equal(await c.read('a'), null);
});

test('an answer asked for before a change is not remembered after it', async () => {
  const answers = [];
  const c = makeSignInCache(() => new Promise((r) => answers.push(r)));
  const first = c.read('a');
  c.forget();
  answers[0]({ role: 'Admin' });
  await later();
  answers[1]({ role: 'Cashier' });
  assert.equal((await first).role, 'Cashier');
  assert.equal((await c.read('a')).role, 'Cashier');
});

test('a report is kept only until something is saved, and only for the person who asked', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-speed-'));
  const file = path.join(dir, 'x.sqlite');
  const db = new Database(file);
  db.exec('CREATE TABLE t (n INTEGER)');
  const branchDir = path.join(dir, 'branches');
  fs.mkdirSync(branchDir);
  const a = makeAnswers(db, { branchDir, historyPath: path.join(dir, 'none') });
  let worked = 0;
  const ask = (who = 'owner', args = []) =>
    a.answer('db:accounts', args, who, () => {
      worked++;
      return db.prepare('SELECT count(*) FROM t').pluck().get();
    });
  await ask();
  await ask();
  assert.equal(worked, 1);
  await ask('cashier');
  await ask('owner', [{ business: 'khosa_traders' }]);
  assert.equal(worked, 3, 'another person or another question is worked out');

  db.prepare('INSERT INTO t VALUES (1)').run();
  assert.equal(await ask(), 1, 'saved here');
  const other = new Database(file);
  other.prepare('INSERT INTO t VALUES (2)').run();
  other.close();
  assert.equal(await ask(), 2, 'saved by another program');
  const before = worked;
  fs.writeFileSync(path.join(branchDir, 'ST.sqlite'), 'newer');
  await ask();
  assert.equal(worked, before + 1, 'a newer branch copy');
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
