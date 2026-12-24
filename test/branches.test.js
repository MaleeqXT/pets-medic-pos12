// Branch files: a branch PC sends its books, Satellite Town reads them alongside its own. Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase, closeDatabase } = require('../src/db/connection');
const transactions = require('../src/db/transactions');
const branches = require('../src/db/branches');

const PM = 'pets_medic';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-branch-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function pc(branchId) {
  const db = openDatabase(':memory:');
  branches.setThisBranch(db, branchId);
  const at = (dt) => ({ branch_id: branchId, user_id: 1, datetime: dt });
  transactions.recordOpening(db, at('2026-10-31 23:59:59'), {
    kind: 'cash',
    business: PM,
    payment_method: 'Cash',
    amount: 20000,
  });
  const prod = Number(
    db
      .prepare(
        "INSERT INTO products (code, name, unit, sale_price, business) VALUES ('F1', 'Cat food', 'PCS', 1500, 'pets_medic')",
      )
      .run().lastInsertRowid,
  );
  return { db, at, prod };
}

test('Satellite Town combines its own books with the branch files', () => {
  const st = pc(1),
    qr = pc(2);
  transactions.recordPurchase(st.db, st.at('2026-11-01 10:00:00'), {
    business: PM,
    paid: 10000,
    payment_method: 'Cash',
    lines: [{ product_id: st.prod, qty: 10, unit_cost: 1000 }],
  });
  transactions.recordSale(st.db, st.at('2026-11-02 10:00:00'), {
    business: PM,
    payment_method: 'Cash',
    lines: [{ product_id: st.prod, qty: 1 }],
  });
  transactions.recordSale(qr.db, qr.at('2026-11-02 11:00:00'), {
    business: PM,
    payment_method: 'Cash',
    lines: [{ product_id: qr.prod, qty: 2, unit_price: 1500 }],
  });
  const out = transactions.recordTransferOut(st.db, st.at('2026-11-03 10:00:00'), {
    business: PM,
    to_branch_id: 2,
    lines: [{ product_id: st.prod, qty: 4 }],
  });

  // Queens Road has not received it yet and sends its file.
  const f1 = path.join(tmp, 'QR_1.pmbranch');
  const info = branches.exportBranchFile(qr.db, f1);
  assert.equal(info.code, 'QR');
  const dir = path.join(tmp, 'branches');
  assert.throws(() => branches.importBranchFile(qr.db, { user_id: 1 }, f1, dir), /this PC/);
  branches.importBranchFile(st.db, { user_id: 1 }, f1, dir);
  assert.throws(() => branches.importBranchFile(st.db, { user_id: 1 }, f1, dir), /already in/);

  let c = branches.combined(st.db, dir, { from: '2026-11-01', to: '2026-11-30', business: PM });
  assert.equal(c.branches.length, 2);
  assert.equal(c.total.summary.sales, 1500 + 3000);
  assert.ok(c.checks.some((x) => /ST-1.*not received/.test(x.text)));
  assert.ok(Math.abs(c.total.bs.difference) < 1);

  // Queens Road receives the stock, sends a newer file: the transfer now matches and nets to zero.
  transactions.recordTransferIn(
    qr.db,
    qr.at('2026-11-04 10:00:00'),
    transactions.transferNote(st.db, out.ref_id),
  );
  const f2 = path.join(tmp, 'QR_2.pmbranch');
  const later = branches.exportBranchFile(qr.db, f2);
  assert.ok(later.exported_at > info.exported_at);
  branches.importBranchFile(st.db, { user_id: 1 }, f2, dir);
  c = branches.combined(st.db, dir, { from: '2026-11-01', to: '2026-11-30', business: PM });
  assert.equal(c.branchNet, 0);
  assert.ok(!c.checks.some((x) => /Transfer/.test(x.text)));
  assert.ok(fs.existsSync(path.join(dir, 'QR.previous.sqlite')));
});

test('a file that is not a branch file is refused', () => {
  const junk = path.join(tmp, 'junk.pmbranch');
  fs.writeFileSync(junk, 'hello');
  const st = pc(1);
  assert.throws(
    () => branches.importBranchFile(st.db, { user_id: 1 }, junk, path.join(tmp, 'b2')),
    /not a branch file/,
  );
});

test('saving the branch locks it at once; a PC with entries is locked too (2026-12-15)', () => {
  const st = pc(1);
  assert.equal(branches.branchLocked(st.db), true);
  assert.throws(() => branches.setThisBranch(st.db, 3), /locked to its branch/);
  // a new PC: open until the branch is saved, then locked
  const fresh = openDatabase(':memory:');
  assert.equal(branches.branchLocked(fresh), false);
  assert.equal(branches.setThisBranch(fresh, 4).code, 'KT');
  assert.equal(branches.branchLocked(fresh), true);
  assert.throws(() => branches.setThisBranch(fresh, 2), /locked to its branch/);
  // saving the branch it already is (Satellite Town by default) locks it as well
  const st2 = openDatabase(':memory:');
  branches.setThisBranch(st2, 1);
  assert.equal(branches.branchLocked(st2), true);
  // the Admin PIN and a reason still change it, and the change is logged
  assert.throws(() => branches.setThisBranch(fresh, 2, { pinOk: true }), /Say why/);
  assert.equal(branches.setThisBranch(fresh, 2, { pinOk: true, reason: 'PC moved' }).code, 'QR');
  assert.equal(branches.branchChanges(fresh)[0].reason, 'PC moved');
});

test('branch 2 is spelled "Queens Road" (v12), code and id unchanged', () => {
  const { openDatabase } = require('../src/db/connection');
  const db = openDatabase(':memory:');
  assert.deepEqual(
    db
      .prepare('SELECT id, name, code FROM branches ORDER BY id')
      .all()
      .slice(0, 3)
      .map((b) => ({ ...b })),
    [
      { id: 1, name: 'Satellite Town', code: 'ST' },
      { id: 2, name: 'Queens Road', code: 'QR' },
      { id: 3, name: 'Bhalwal', code: 'BH' },
    ],
  );
});

test('new branches retain their business after reopening and use the same ID on each PC', () => {
  const file = path.join(tmp, 'branch-registry.sqlite');
  const db = openDatabase(file);
  const otherPc = openDatabase(':memory:');
  const khosa = { business: 'khosa_traders', name: '  North Depot  ', code: ' ah-39899 ' };
  const pets = { business: PM, name: 'East Clinic', code: 'EC' };
  const created = branches.createBranch(db, khosa);
  branches.createBranch(db, pets);
  branches.createBranch(otherPc, pets);
  assert.deepEqual(branches.createBranch(otherPc, khosa), created);
  assert.equal(created.code, 'AH-39899');
  const plain = branches.createBranch(db, { ...khosa, name: 'West Depot', code: 'AH39899' });
  assert.equal(plain.id, parseInt('2AH39899', 36));
  assert.notEqual(plain.id, created.id);
  assert.throws(() => branches.createBranch(db, { ...pets, code: 'ah-39899' }), /uses this code/);
  assert.throws(
    () => branches.createBranch(db, { ...pets, name: 'east clinic', code: 'NEW' }),
    /uses this name/,
  );
  assert.throws(
    () => branches.createBranch(db, { ...pets, business: 'unknown' }),
    /Choose a business/,
  );
  assert.throws(() => branches.createBranch(db, { ...pets, code: 'x/2' }), /branch code/);
  assert.throws(() => branches.createBranch(db, { ...pets, code: 'AH-' }), /branch code/);
  closeDatabase(db);

  const reopened = openDatabase(file);
  try {
    const list = reopened.prepare('SELECT code, business FROM branches ORDER BY id').all();
    assert.deepEqual(
      list.filter((b) => b.business === PM).map((b) => b.code),
      ['ST', 'QR', 'BH', 'EC'],
    );
    assert.deepEqual(
      list.filter((b) => b.business === 'khosa_traders').map((b) => b.code),
      ['KT', 'AH39899', 'AH-39899'],
    );
    assert.deepEqual(
      reopened
        .prepare('SELECT id, name, code, business FROM branches WHERE id = ?')
        .get(created.id),
      created,
    );
    branches.setThisBranch(otherPc, created.id);
    assert.equal(
      require('../src/db/state').getSetting(otherPc, 'counter_business'),
      'khosa_traders',
    );
    const exported = path.join(tmp, 'north-depot.pmbranch');
    branches.exportBranchFile(otherPc, exported);
    const inbox = path.join(tmp, 'registry-inbox');
    assert.equal(
      branches.importBranchFile(reopened, { user_id: 2 }, exported, inbox).branch_id,
      created.id,
    );
    assert.deepEqual(
      branches.fileStatus(inbox).map((entry) => entry.code),
      ['AH-39899'],
    );
  } finally {
    closeDatabase(reopened);
    closeDatabase(otherPc);
  }
});

test('edits can rename used branches and can move or delete unused branches', () => {
  const db = openDatabase(':memory:');
  try {
    const original = branches.createBranch(db, { business: PM, name: 'North', code: 'NO' });
    const fields = { business: 'khosa_traders', name: 'New North', code: 'NO-2' };
    const moved = branches.updateBranch(db, original.id, fields);
    assert.notEqual(moved.id, original.id);
    assert.deepEqual(db.prepare('SELECT * FROM branches WHERE id = ?').get(moved.id), moved);
    assert.equal(db.prepare('SELECT 1 FROM branches WHERE id = ?').get(original.id), undefined);
    assert.throws(
      () => branches.updateBranch(db, moved.id, { ...fields, code: 'ST' }),
      /uses this code/,
    );
    assert.equal(branches.deleteBranch(db, moved.id).id, moved.id);
    assert.deepEqual(db.prepare('SELECT id FROM branch_deletions ORDER BY id').pluck().all(), [
      original.id,
      moved.id,
    ]);

    assert.throws(() => branches.deleteBranch(db, 1), /This PC/);
    db.prepare("INSERT INTO users (name, role, branch_id) VALUES ('Assigned', 'counter', 2)").run();
    assert.throws(() => branches.deleteBranch(db, 2), /saved entries or assignments/);
    assert.throws(
      () => branches.updateBranch(db, 2, { business: PM, name: 'Queens Road', code: 'QR-2' }),
      /saved entries or assignments/,
    );
    assert.equal(
      branches.updateBranch(db, 2, { business: PM, name: 'Queens Clinic', code: 'QR' }).id,
      2,
    );
  } finally {
    closeDatabase(db);
  }
});

test('the branch is locked once the PC has entries: a change needs the PIN and a reason, is logged, and old bills keep their number', () => {
  const { openDatabase } = require('../src/db/connection');
  const transactions = require('../src/db/transactions');
  const branches = require('../src/db/branches');
  const { receiptPreview } = require('../src/main/receipt');
  const db = openDatabase(':memory:');
  // a new PC: a plain choice, no PIN
  branches.setThisBranch(db, 2);
  assert.equal(branches.thisBranch(db).name, 'Queens Road');
  const p = Number(
    db
      .prepare(
        "INSERT INTO products (code, name, unit, sale_price, is_service, business) VALUES ('X1', 'Lead', 'PCS', 100, 1, 'pets_medic')",
      )
      .run().lastInsertRowid,
  );
  const s = transactions.recordSale(
    db,
    { branch_id: 2, user_id: 1, datetime: '2026-12-06 10:00:00' },
    {
      business: 'pets_medic',
      payment_method: 'Cash',
      paid: 100,
      lines: [{ product_id: p, qty: 1, unit_price: 100 }],
    },
  );
  // now locked
  assert.throws(() => branches.setThisBranch(db, 3), /Admin PIN is needed/);
  assert.throws(() => branches.setThisBranch(db, 3, { pinOk: true }), /why/);
  assert.equal(branches.thisBranch(db).name, 'Queens Road');
  branches.setThisBranch(db, 3, { pinOk: true, reason: 'PC moved to Bhalwal', user_id: 2 });
  assert.equal(branches.thisBranch(db).name, 'Bhalwal');
  const log = branches.branchChanges(db);
  assert.equal(log[0].from_name, 'Queens Road');
  assert.equal(log[0].to_name, 'Bhalwal');
  assert.equal(log[0].reason, 'PC moved to Bhalwal');
  assert.ok(log[0].entries > 0);
  assert.throws(() => db.prepare('DELETE FROM branch_changes').run(), /cannot change/);
  // the bill made at Queens Road still prints its Queens Road number
  const txt = JSON.stringify(receiptPreview(db, 'sales', s.ref_id));
  assert.match(txt, /INV-B2-0+1/);
});

test('a Khosa Traders PC that also sells for The Pets Medic: its clinic, names and pages', () => {
  const { limitTo, withSources, setClinic, placeName, clinicSetting } = branches;
  const kt = pc(4),
    st = pc(1);
  const dir = path.join(tmp, 'clinic');
  fs.mkdirSync(dir);
  const file = path.join(tmp, 'st-clinic.sqlite');
  branches.exportBranchFile(st.db, file);
  branches.importBranchFile(kt.db, { user_id: 1 }, file, dir);
  const names = (business) =>
    withSources(kt.db, limitTo(dir, null, null, business), (all) => all.map((s) => s.info.name));
  assert.equal(clinicSetting(kt.db), null, 'never chosen');
  assert.ok(!names(PM).includes('Khosa Traders'));
  assert.deepEqual(names('khosa_traders'), ['Khosa Traders'], 'the clinic holds nothing of it');
  assert.throws(() => setClinic(kt.db, 'KT'), /branch of The Pets Medic/);
  setClinic(kt.db, 'QR');
  assert.equal(branches.thisBranch(kt.db).code, 'KT', 'the PC, and so its document numbers, stay');
  assert.equal(placeName(kt.db, PM), 'Queens Road');
  assert.equal(placeName(kt.db, 'khosa_traders'), 'Khosa Traders');
  assert.deepEqual(names(PM).sort(), ['Queens Road', 'Satellite Town']);
  // locked: a change needs the PIN and a reason
  assert.throws(() => setClinic(kt.db, 'ST'), /Admin PIN/);
  assert.throws(() => setClinic(kt.db, 'ST', { pinOk: true }), /Say why/);
  setClinic(kt.db, 'ST', { pinOk: true, reason: 'moved' });
  assert.deepEqual(names(PM).sort(), ['Satellite Town', 'Satellite Town (this PC)']);
  setClinic(kt.db, '*', { pinOk: true, reason: 'all' });
  // the PC itself becomes a clinic and goes back (owner, 2026-12-24)
  const moved = { pinOk: true, reason: 'PC moved' };
  branches.setThisBranch(kt.db, 2, moved);
  assert.equal(clinicSetting(kt.db), 'QR');
  branches.setThisBranch(kt.db, 4, moved);
  setClinic(kt.db, '*', moved);
  assert.equal(placeName(kt.db, PM), 'All branches');
  // a clinic's own PC: choosing the clinic is choosing the PC's branch
  setClinic(st.db, 'BH', { pinOk: true, reason: 'moved' });
  assert.equal(branches.thisBranch(st.db).code, 'BH');
  kt.db.close();
  st.db.close();
});
