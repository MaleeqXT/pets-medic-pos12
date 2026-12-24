// Web accounts: what each role may do in the POS back end (src/main/access.js), and the row in
// the books each account's entries are saved under (staff.webUser). The accounts themselves are
// tested on the Laravel side: tests/Feature/PosAccessTest.php.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openDatabase } = require('../src/db/connection');
const staff = require('../src/db/staff');
const access = require('../src/main/access');
const { defaultRoles } = require('../src/access/permissions.json');

const src = (file) => fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8');

test('every action of the app has a rule, and no rule names something that does not exist', () => {
  const channels = [...src('main/ipc.js').matchAll(/handle\(\s*'db:(\w+)'/g)].map((m) => m[1]);
  assert.ok(channels.length > 100);
  const actions = channels.map((c) => access.CHANNEL_NAMES[c] || c);
  for (const a of actions) assert.ok(Object.hasOwn(access.RULES, a), `no rule for ${a}`);
  for (const a of Object.keys(access.RULES)) assert.ok(actions.includes(a), `unused rule ${a}`);

  const used = new Set();
  for (const rule of Object.values(access.RULES))
    if (Array.isArray(rule)) rule.forEach((p) => used.add(p));
  for (const kind of ['sale', 'opd', 'expense', 'payment'])
    access.RULES.post(kind, {}).forEach((p) => used.add(p));
  for (const p of used) assert.ok(access.ALL.includes(p), `unknown permission ${p}`);
  for (const p of access.ALL.filter((x) => !/^(users|roles)\./.test(x)))
    assert.ok(used.has(p), `permission ${p} does nothing`);
});

test('every action says how it stays inside one business', () => {
  const { ACTIONS } = require('../src/db/bizscope');
  assert.deepEqual(Object.keys(ACTIONS).sort(), Object.keys(access.RULES).sort());
});

test('a cashier: the counter work of the role and nothing else', () => {
  const who = { permissions: access.clean(defaultRoles.Cashier.permissions), office: false };
  const may = (action, ...args) => access.allowed(`db:${action}`, args, who);
  assert.ok(may('post', 'sale') && may('post', 'opd') && may('post', 'expense'));
  assert.ok(
    may('post', 'payment', { direction: 'in' }) && may('cashCount') && may('reverse', 'sales'),
  );
  for (const [action, ...args] of [
    ['post', 'payment', { direction: 'out' }],
    ['post', 'purchase'],
    ['post', 'voucher'],
    ['post', 'constructor'],
    ['reverse', 'vouchers'],
    ['reverse', 'salary_payments'],
    ['accounts'],
    ['trialBalance'],
    ['saveProduct'],
    ['exportBranchFile'], // the whole books
    ['backup'],
    ['saveStaff'],
    ['constructor'],
    ['not-an-action'],
  ])
    assert.equal(may(action, ...args), false, [action, ...args].join(' '));
  const p = access.profile(who.permissions);
  assert.deepEqual(
    [p.canCounter, p.canOffice, p.seesBooks, p.staffRole],
    [true, false, false, 'cashier'],
  );
});

test('the look-only owner: every report, and nothing that changes something', () => {
  const role = defaultRoles['Owner (view only)'];
  assert.equal(role.business, 'both');
  assert.deepEqual([...role.permissions].sort(), [...access.VIEW_PAGES].sort());
  for (const name of access.LOOK)
    assert.ok(Object.hasOwn(access.RULES, name), `${name} is not an action`);
  const may = (channel, ...args) => access.looksOnly(`db:${channel}`, args);
  for (const name of [
    'ownerReport',
    'dayEnd',
    'latestDay',
    'scopeState',
    'salarySheet',
    'cashFlow',
  ])
    assert.ok(may(name), name);
  assert.ok(may('userAccess', 'changePassword'));
  // by their names: whatever saves, posts, pays, sends, brings in or removes
  const changes =
    /^(post|reverse|save(?!Pdf|Picture)|delete|add|set(?!Workspace)|import|approve|reject|receive|create|update(?!$)|close|reopen|restore|apply|backup$|pay|record|cancel|send|sync(?!Status)|order|open(WhatsApp)|log|whatsapp|cashCount|deliveryStep|exportBranchFile|historyImport|retailPlus|unlock|counterLogin)/;
  const open = Object.keys(access.RULES).filter((n) => changes.test(n) && access.LOOK.has(n));
  assert.deepEqual(open, []);
  assert.equal(may('userAccess', 'createUser'), false);
  assert.equal(may('something-new'), false);
});

test('rights on one side do not count on the other', () => {
  // Stock in admin and sales at the counter: in admin this person must not reverse an old sale,
  // which the counter limits to today's.
  const permissions = ['counter.sale', 'admin.stock'];
  assert.equal(access.allowed('db:reverse', ['sales'], { permissions, office: true }), false);
  assert.equal(access.allowed('db:reverse', ['sales'], { permissions, office: false }), true);
  assert.equal(access.allowed('db:saveProduct', [], { permissions, office: false }), false);
  assert.equal(access.profile(permissions).staffRole, 'manager');
  assert.equal(access.profile(['users.view']).seesBooks, false);
  assert.equal(access.profile(access.ALL).staffRole, 'owner');
  assert.deepEqual(access.clean(['counter.sale', 'made.up']), ['counter.sale']);
  assert.deepEqual(access.clean(undefined), []);
});

test('each account has one row in the books: no PIN, name kept up to date', () => {
  const db = openDatabase(':memory:');
  const posKey = '0b0f7a0e-6f0e-4c1c-9b53-3f1f4a1d2c3b';
  const first = staff.webUser(db, { posKey, name: 'Imran' });
  assert.equal(first.role, 'counter');
  assert.equal(first.pin_hash, null);
  const again = staff.webUser(db, { posKey, name: 'Imran Khan' });
  assert.equal(again.id, first.id);
  assert.equal(db.prepare('SELECT name FROM users WHERE id = ?').get(first.id).name, 'Imran Khan');
  assert.notEqual(
    staff.webUser(db, { posKey: posKey.replace('0b', '1b'), name: 'Imran Khan' }).id,
    first.id,
  );
  // the first login keeps the owner's row; a linked person who has left cannot come back
  assert.equal(staff.webUser(db, { posUserId: 2, posKey, name: 'x' }).id, 2);
  db.prepare('UPDATE users SET active = 0 WHERE id = 2').run();
  assert.equal(staff.webUser(db, { posUserId: 2, posKey, name: 'x' }), null);
  assert.equal(staff.webUser(db, { posKey: 'nonsense', name: 'x' }), null);
});

test('changing what this PC is needs its own permission, not just Settings', () => {
  const may = (permissions, action) =>
    access.allowed(`db:${action}`, [], { permissions, office: true });
  for (const action of ['setScreenPlace', 'setThisBranch', 'setClinic', 'setCounterBusiness']) {
    assert.equal(may(defaultRoles.Manager.permissions, action), false, action);
    assert.equal(may(['admin.settings', 'admin.pcbranch'], action), true, action);
  }
});
