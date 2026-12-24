// Staff, named logins and salaries (owner 2026-12-10). Owner's money rules:
//   * salary is an expense when it is PAID (cash basis): Dr expense:Salaries, Cr money.
//   * an advance is money the person owes the business (asset staff:<id>), not an expense; it is
//     cut from the next salary: Dr expense:Salaries (paid + cut), Cr staff:<id> (cut), Cr money (paid).
//   * the owner may change how much is cut in a month.
// Logins: role owner / manager / cashier have a users row with a PIN; role staff has none.
// Counter logins only apply when the owner switches them on (setting staff_logins = '1');
// when off, the counter works as before ("Counter") and only the owner's PIN opens admin.

const crypto = require('crypto');
const {
  post,
  ACC,
  PostingError,
  round2,
  assertBusiness,
  assertMoneyMethod,
  nowLocal,
} = require('./ledger');
const { hashPin } = require('./migrations');
const { docNumbers } = require('../docnumbers');

const ROLES = ['owner', 'manager', 'cashier', 'staff'];
const ROLE_TEXT = {
  owner: 'Owner',
  manager: 'Manager',
  cashier: 'Cashier',
  staff: 'Staff (no login)',
};
const LOGIN_ROLES = ['owner', 'manager', 'cashier'];
const staffAcc = (id) => `staff:${id}`;

const getSetting = (db, k, d = null) =>
  db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value ?? d;
const loginsOn = (db) => getSetting(db, 'staff_logins', '0') === '1';

function logActivity(db, user_id, action, detail = null) {
  db.prepare('INSERT INTO activity_log (at, user_id, action, detail) VALUES (?, ?, ?, ?)').run(
    nowLocal(),
    user_id ?? null,
    action,
    detail == null ? null : String(detail),
  );
}

function pinMatches(pinHash, pin) {
  if (!pinHash) return false;
  const [, salt, hash] = pinHash.split('$');
  const test = crypto.scryptSync(String(pin ?? ''), salt, 32);
  return crypto.timingSafeEqual(test, Buffer.from(hash, 'hex'));
}

/** Staff row for a users row (or null). */
const staffOfUser = (db, userId) =>
  userId == null ? null : db.prepare('SELECT * FROM staff WHERE user_id = ?').get(userId) || null;
/** The role of a logged-in user: a users row without a staff row is the original owner login. */
function roleOf(db, user) {
  if (!user) return null;
  const s = staffOfUser(db, user.id);
  return s ? s.role : user.role === 'office' ? 'owner' : 'cashier';
}

/** The users row that a web account's entries are saved under. The first login kept the POS user
 *  it was linked to (posUserId); every other account gets a row of its own the first time it opens
 *  these books, found again by the account's key. Such a row has no PIN. Returns null when the
 *  linked person has left. */
function webUser(db, { posUserId, posKey, name }) {
  const byId = (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (posUserId) {
    const linked = byId(posUserId);
    if (linked) return linked.active ? linked : null;
  }
  if (!/^[0-9a-f-]{36}$/i.test(String(posKey || ''))) return null;
  const shown = String(name || '').trim() || 'Web user';
  const key = `web_user:${posKey}`;
  const known = byId(Number(getSetting(db, key, 0)));
  if (known) {
    if (known.name !== shown) {
      db.prepare('UPDATE users SET name = ? WHERE id = ?').run(shown, known.id);
      known.name = shown;
    }
    return known.active ? known : null;
  }
  return db.transaction(() => {
    const id = Number(
      db
        .prepare(
          "INSERT INTO users (name, role, pin_hash, branch_id, active) VALUES (?, 'counter', NULL, ?, 1)",
        )
        .run(shown, Number(getSetting(db, 'current_branch_id', '1'))).lastInsertRowid,
    );
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(key, String(id));
    return byId(id);
  })();
}

function setLoginsOn(db, ctx, on) {
  if (on) {
    const n = db
      .prepare(
        `SELECT count(*) n FROM staff s JOIN users u ON u.id = s.user_id
         WHERE s.active = 1 AND s.role IN ('cashier','manager') AND u.pin_hash IS NOT NULL`,
      )
      .get().n;
    if (!n)
      throw new PostingError(
        'Add at least one cashier or manager with a PIN first, then switch logins on',
      );
  }
  db.prepare(
    "INSERT INTO settings (key, value) VALUES ('staff_logins', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(on ? '1' : '0');
  logActivity(db, ctx.user_id, on ? 'Staff logins switched on' : 'Staff logins switched off');
  return !!on;
}

// ---------- the staff list ----------
function advanceBalance(db, staffId) {
  return round2(
    db
      .prepare('SELECT coalesce(sum(debit) - sum(credit), 0) AS b FROM ledger WHERE account = ?')
      .get(staffAcc(staffId)).b,
  );
}

/** opts.salaries = false hides salary amounts (a manager sees the list, not the pay). */
function listStaff(db, { salaries = true, month = nowLocal().slice(0, 7) } = {}) {
  return db
    .prepare(
      `SELECT s.*, u.pin_hash IS NOT NULL AS has_pin FROM staff s LEFT JOIN users u ON u.id = s.user_id
       ORDER BY s.active DESC, CASE s.role WHEN 'owner' THEN 0 WHEN 'manager' THEN 1 WHEN 'cashier' THEN 2 ELSE 3 END, s.name`,
    )
    .all()
    .map((s) => ({
      id: s.id,
      name: s.name,
      phone: s.phone || '',
      job: s.job || '',
      business: s.business,
      branch_id: s.branch_id,
      role: s.role,
      roleText: ROLE_TEXT[s.role],
      login: LOGIN_ROLES.includes(s.role) && !!s.user_id,
      hasPin: !!s.has_pin,
      salary: salaries ? s.salary : null,
      joined: s.joined || '',
      left_on: s.left_on || '',
      active: !!s.active,
      notes: s.notes || '',
      user_id: s.user_id,
      advance: advanceBalance(db, s.id),
      // this month's salary after the advance is cut (the same figure as the salary sheet)
      due: salaries && s.salary > 0 ? { month, ...salaryDue(db, s, month) } : null,
    }));
}

/** Who can log in at the counter (names only). */
function counterPeople(db) {
  return db
    .prepare(
      `SELECT s.id, s.name, s.role FROM staff s JOIN users u ON u.id = s.user_id
       WHERE s.active = 1 AND u.active = 1 AND u.pin_hash IS NOT NULL AND s.role IN ('owner','manager','cashier')
       ORDER BY CASE s.role WHEN 'cashier' THEN 0 WHEN 'manager' THEN 1 ELSE 2 END, s.name`,
    )
    .all();
}

const text = (v) => (v == null || String(v).trim() === '' ? null : String(v).trim());
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));

/** s: { id?, name, phone, job, business, branch_id, role, salary, joined, left_on, notes, pin? }
 *  Owner only (checked by the caller). A PIN, if given, is set in the same step. */
function saveStaff(db, ctx, s) {
  return db.transaction(() => {
    const name = String(s.name ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!name) throw new PostingError('Name is required');
    const role = String(s.role || 'staff');
    if (!ROLES.includes(role)) throw new PostingError('Choose the role');
    const salary = round2(Number(String(s.salary ?? 0).replace(/,/g, '')) || 0);
    if (salary < 0) throw new PostingError('Salary cannot be negative');
    const business = text(s.business);
    if (business) assertBusiness(business);
    if (salary > 0 && !business) throw new PostingError('Choose which business pays the salary');
    for (const [k, l] of [
      ['joined', 'Joining date'],
      ['left_on', 'Leaving date'],
    ])
      if (text(s[k]) && !isDay(s[k])) throw new PostingError(`${l} is not a date`);
    const row = {
      name,
      phone: text(s.phone),
      job: text(s.job),
      business,
      branch_id: s.branch_id ? Number(s.branch_id) : ctx.branch_id || null,
      role,
      salary,
      joined: text(s.joined),
      left_on: text(s.left_on),
      active: text(s.left_on) ? 0 : 1,
      notes: text(s.notes),
    };
    const log = db.prepare(
      'INSERT INTO staff_changes (at, staff_id, field, old_value, new_value, user_id) VALUES (?, ?, ?, ?, ?, ?)',
    );
    const at = nowLocal();
    let id;
    let old = null;
    if (s.id) {
      old = db.prepare('SELECT * FROM staff WHERE id = ?').get(Number(s.id));
      if (!old) throw new PostingError('Person not found');
      if (old.role === 'owner' && role !== 'owner') {
        const owners = db
          .prepare("SELECT count(*) n FROM staff WHERE role = 'owner' AND active = 1 AND id <> ?")
          .get(old.id).n;
        if (!owners) throw new PostingError('There must always be an owner');
      }
      if (old.role === 'owner' && !row.active) throw new PostingError('The owner cannot leave');
      id = old.id;
      db.prepare(
        `UPDATE staff SET name=@name, phone=@phone, job=@job, business=@business, branch_id=@branch_id, role=@role,
         salary=@salary, joined=@joined, left_on=@left_on, active=@active, notes=@notes WHERE id=@id`,
      ).run({ ...row, id });
      for (const k of Object.keys(row))
        if (String(old[k] ?? '') !== String(row[k] ?? ''))
          log.run(
            at,
            id,
            k,
            old[k] == null ? null : String(old[k]),
            row[k] == null ? null : String(row[k]),
            ctx.user_id ?? null,
          );
    } else {
      id = Number(
        db
          .prepare(
            `INSERT INTO staff (name, phone, job, business, branch_id, role, salary, joined, left_on, active, notes)
             VALUES (@name, @phone, @job, @business, @branch_id, @role, @salary, @joined, @left_on, @active, @notes)`,
          )
          .run(row).lastInsertRowid,
      );
      log.run(at, id, 'added', null, `${name} (${ROLE_TEXT[role]})`, ctx.user_id ?? null);
    }
    // the login (users row) follows the role
    const cur = db.prepare('SELECT * FROM staff WHERE id = ?').get(id);
    if (LOGIN_ROLES.includes(role)) {
      const urole = role === 'cashier' ? 'counter' : 'office';
      if (cur.user_id)
        db.prepare(
          'UPDATE users SET name = ?, role = ?, active = ?, branch_id = ? WHERE id = ?',
        ).run(name, urole, row.active, row.branch_id, cur.user_id);
      else {
        const uid = Number(
          db
            .prepare(
              'INSERT INTO users (name, role, pin_hash, branch_id, active, staff_id) VALUES (?, ?, NULL, ?, ?, ?)',
            )
            .run(name, urole, row.branch_id, row.active, id).lastInsertRowid,
        );
        db.prepare('UPDATE staff SET user_id = ? WHERE id = ?').run(uid, id);
      }
    } else if (cur.user_id) {
      // no login any more: the users row stays (old entries point at it) but can no longer log in
      db.prepare('UPDATE users SET active = 0, pin_hash = NULL WHERE id = ?').run(cur.user_id);
    }
    if (text(s.pin)) setStaffPin(db, ctx, id, s.pin);
    if (!row.active && loginsOn(db) && !counterPeople(db).some((p) => p.role !== 'owner'))
      setLoginsOn(db, ctx, false);
    logActivity(db, ctx.user_id, old ? 'Staff details changed' : 'Staff added', name);
    return id;
  })();
}

function setStaffPin(db, ctx, staffId, pin) {
  const s = db.prepare('SELECT * FROM staff WHERE id = ?').get(Number(staffId));
  if (!s) throw new PostingError('Person not found');
  if (!LOGIN_ROLES.includes(s.role) || !s.user_id)
    throw new PostingError(`${s.name} has no login (role "${ROLE_TEXT[s.role]}")`);
  if (!/^\d{4,8}$/.test(String(pin))) throw new PostingError('PIN must be 4–8 digits');
  // every PIN is different: the admin login finds the person by PIN alone
  for (const u of db
    .prepare('SELECT id, pin_hash FROM users WHERE active = 1 AND pin_hash IS NOT NULL AND id <> ?')
    .all(s.user_id))
    if (pinMatches(u.pin_hash, pin))
      throw new PostingError('Someone else already has this PIN: choose another');
  db.prepare('UPDATE users SET pin_hash = ? WHERE id = ?').run(hashPin(pin), s.user_id);
  db.prepare(
    'INSERT INTO staff_changes (at, staff_id, field, old_value, new_value, user_id) VALUES (?, ?, ?, NULL, ?, ?)',
  ).run(nowLocal(), s.id, 'pin', 'changed', ctx.user_id ?? null);
  return true;
}

/** Admin login by PIN. Logins off: only the owner. Returns the users row (with .staffRole) or null. */
function verifyAdminPin(db, pin) {
  const on = loginsOn(db);
  for (const u of db
    .prepare("SELECT * FROM users WHERE role = 'office' AND active = 1 AND pin_hash IS NOT NULL")
    .all()) {
    if (!pinMatches(u.pin_hash, pin)) continue;
    const role = roleOf(db, u);
    if (role !== 'owner' && !on) continue;
    logActivity(db, u.id, 'Admin login', role);
    return { ...u, staffRole: role };
  }
  logActivity(db, null, 'Wrong admin PIN');
  return null;
}

/** Counter login: the person picked from the list, then their PIN. */
function verifyCounterPin(db, staffId, pin) {
  const s = db.prepare('SELECT * FROM staff WHERE id = ? AND active = 1').get(Number(staffId));
  const u =
    s && s.user_id
      ? db.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(s.user_id)
      : null;
  if (!u || !LOGIN_ROLES.includes(s.role) || !pinMatches(u.pin_hash, pin)) {
    logActivity(db, u ? u.id : null, 'Wrong counter PIN', s ? s.name : null);
    return null;
  }
  logActivity(db, u.id, 'Counter login', s.name);
  return { ...u, staffRole: s.role, staffName: s.name };
}

// ---------- advances ----------
function getStaff(db, id) {
  const s = db.prepare('SELECT * FROM staff WHERE id = ?').get(Number(id));
  if (!s) throw new PostingError('Person not found');
  return s;
}

/** { staff_id, amount, payment_method, note } — money handed over before salary day. */
function recordAdvance(db, ctx, input) {
  return post(db, ctx, (c) => {
    const s = getStaff(db, input.staff_id);
    if (!s.active) throw new PostingError(`${s.name} has left`);
    if (!s.business) throw new PostingError(`Set which business pays ${s.name} first`);
    const method = input.payment_method || 'Cash';
    assertMoneyMethod(method);
    const amount = round2(Number(String(input.amount ?? '').replace(/,/g, '')));
    if (!(amount > 0)) throw new PostingError('Amount must be more than 0');
    const note = text(input.note);
    const id = Number(
      db
        .prepare(
          `INSERT INTO staff_advances (datetime, branch_id, user_id, business, note, staff_id, amount, payment_method)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(c.datetime, c.branch_id, c.user_id ?? null, s.business, note, s.id, amount, method)
        .lastInsertRowid,
    );
    return {
      ref_table: 'staff_advances',
      ref_id: id,
      business: s.business,
      note: note || `Advance to ${s.name}`,
      entries: [
        { account: staffAcc(s.id), debit: amount },
        { account: ACC.money(method), credit: amount },
      ],
    };
  });
}

// ---------- salaries ----------
const isMonth = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m || ''));
function monthPaid(db, staffId, month) {
  const r = db
    .prepare(
      `SELECT coalesce(sum(gross),0) g, coalesce(sum(bonus),0) b, coalesce(sum(deduction),0) d, count(*) n
       FROM salary_payments WHERE staff_id = ? AND month = ?`,
    )
    .get(staffId, month);
  // a reversal carries negated gross, bonus and deduction, so plain sums net out
  return { gross: round2(r.g), bonus: round2(r.b), deduction: round2(r.d) };
}

/** One person's month: earned, paid so far, the advance owed, how much of it is cut, left to pay. */
function salaryDue(db, s, month) {
  const p = monthPaid(db, s.id, month);
  const advance = advanceBalance(db, s.id);
  const earned = round2(s.salary + p.bonus - p.deduction);
  const left = round2(Math.max(0, earned - p.gross));
  const cut = round2(Math.min(Math.max(advance, 0), left));
  return {
    bonus: p.bonus,
    deduction: p.deduction,
    earned,
    paidSoFar: p.gross,
    advance,
    suggestedCut: cut,
    toPay: round2(left - cut),
    left,
  };
}

/** The month's sheet for one business: what each person earns, has had, owes, and is still due. */
function salarySheet(db, { business, month }) {
  assertBusiness(business);
  if (!isMonth(month)) throw new PostingError('Choose the month');
  const rows = db
    .prepare('SELECT * FROM staff WHERE business = ? ORDER BY active DESC, name')
    .all(business)
    .map((s) => ({
      staff_id: s.id,
      name: s.name,
      job: s.job || '',
      role: s.role,
      active: !!s.active,
      salary: s.salary,
      ...salaryDue(db, s, month),
    }))
    .filter((r) =>
      r.active ? r.salary > 0 || r.advance > 0 || r.paidSoFar : r.paidSoFar || r.advance > 0,
    );
  const payments = db
    .prepare(
      `SELECT p.*, s.name, u.name AS by_name, EXISTS (SELECT 1 FROM salary_payments x WHERE x.reversed_of = p.id) AS reversed
       FROM salary_payments p JOIN staff s ON s.id = p.staff_id LEFT JOIN users u ON u.id = p.user_id
       WHERE p.business = ? AND p.month = ? ORDER BY p.id`,
    )
    .all(business, month);
  const sum = (k) => round2(rows.reduce((a, r) => a + r[k], 0));
  return {
    business,
    month,
    rows,
    payments,
    totals: {
      salary: sum('salary'),
      earned: sum('earned'),
      paidSoFar: sum('paidSoFar'),
      left: sum('left'),
      advance: sum('advance'),
      toPay: sum('toPay'),
    },
  };
}

/** { staff_id, month, bonus?, deduction?, deduction_reason?, advance_cut?, paid, payment_method, note? } */
function paySalary(db, ctx, input) {
  return post(db, ctx, (c) => {
    const s = getStaff(db, input.staff_id);
    if (!s.business) throw new PostingError(`Set which business pays ${s.name} first`);
    const month = String(input.month || '');
    if (!isMonth(month)) throw new PostingError('Choose the month');
    const n = (v, label) => {
      const x = round2(Number(String(v ?? 0).replace(/,/g, '')) || 0);
      if (x < 0) throw new PostingError(`${label} cannot be negative`);
      return x;
    };
    const bonus = n(input.bonus, 'Bonus'),
      deduction = n(input.deduction, 'Deduction'),
      cut = n(input.advance_cut, 'Advance cut'),
      paid = n(input.paid, 'Amount paid');
    const reason = text(input.deduction_reason);
    if (deduction && !reason)
      throw new PostingError('Say why the salary is cut (e.g. 2 days absent)');
    const method = input.payment_method || 'Cash';
    assertMoneyMethod(method);
    const gross = round2(paid + cut);
    if (!(gross > 0)) throw new PostingError('Nothing to pay');
    const adv = advanceBalance(db, s.id);
    if (cut > adv + 0.005)
      throw new PostingError(`${s.name} owes only ${adv} in advances: cut that much at most`);
    const before = monthPaid(db, s.id, month);
    const earned = round2(s.salary + before.bonus + bonus - before.deduction - deduction);
    const left = round2(earned - before.gross);
    if (gross > left + 0.005)
      throw new PostingError(
        `${s.name}'s salary for ${month} has ${Math.max(0, left)} left to pay; this is ${gross}. Add a bonus if it is more.`,
      );
    const note = text(input.note);
    const id = Number(
      db
        .prepare(
          `INSERT INTO salary_payments (datetime, branch_id, user_id, business, note, staff_id, month, salary, bonus,
             deduction, deduction_reason, gross, advance_cut, paid, payment_method)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          c.datetime,
          c.branch_id,
          c.user_id ?? null,
          s.business,
          note,
          s.id,
          month,
          s.salary,
          bonus,
          deduction,
          reason,
          gross,
          cut,
          paid,
          method,
        ).lastInsertRowid,
    );
    return {
      ref_table: 'salary_payments',
      ref_id: id,
      business: s.business,
      note: note || `Salary ${month}: ${s.name}`,
      entries: [
        { account: ACC.expense('Salaries'), debit: gross },
        { account: staffAcc(s.id), credit: cut },
        { account: ACC.money(method), credit: paid },
      ],
    };
  });
}

/** Advances and salary payments of one person, oldest first, with the advance balance after each. */
function staffLedger(db, staffId) {
  const s = getStaff(db, staffId);
  const rows = db
    .prepare(
      `SELECT r.*, u.name AS by_name FROM (
         SELECT 'advance' AS kind, id, datetime, amount, 0 AS cut, payment_method, note, reversed_of, NULL AS month, user_id,
                EXISTS (SELECT 1 FROM staff_advances x WHERE x.reversed_of = a.id) AS reversed
           FROM staff_advances a WHERE staff_id = @id
         UNION ALL
         SELECT 'salary', id, datetime, paid, advance_cut, payment_method, note, reversed_of, month, user_id,
                EXISTS (SELECT 1 FROM salary_payments x WHERE x.reversed_of = p.id)
           FROM salary_payments p WHERE staff_id = @id
       ) r LEFT JOIN users u ON u.id = r.user_id
       ORDER BY r.datetime, r.kind, r.id`,
    )
    .all({ id: s.id });
  let bal = 0;
  return {
    staff: { id: s.id, name: s.name },
    rows: rows.map((r) => {
      bal = round2(bal + (r.kind === 'advance' ? r.amount : -r.cut));
      return { ...r, advanceAfter: bal };
    }),
    advance: bal,
  };
}

// ---------- activity: who did what ----------
const REF_TEXT = {
  sales: 'Sale',
  opd: 'OPD visit',
  expenses: 'Expense',
  payments: 'Payment',
  purchases: 'Purchase',
  sale_returns: 'Sale return',
  purchase_returns: 'Purchase return',
  vouchers: 'Voucher',
  adjustments: 'Stock adjustment',
  opening_entries: 'Opening balance',
  stock_transfers: 'Stock transfer',
  stock_receipts: 'Stock received',
  staff_advances: 'Staff advance',
  salary_payments: 'Salary paid',
};
/** { from, to, user_id? } → newest first. */
function activity(db, { from, to, user_id } = {}) {
  const noOf = docNumbers(db);
  const f = from || '0000-00-00',
    t = (to || '9999-12-31') + ' 23:59:59';
  const who = user_id ? ' AND user_id = @u' : '';
  const p = { f, t, u: user_id ? Number(user_id) : null };
  const rows = [
    ...db
      .prepare(
        `SELECT at, user_id, action, detail FROM activity_log WHERE at BETWEEN @f AND @t${who}`,
      )
      .all(p)
      .map((r) => ({ ...r, kind: 'login' })),
    ...db
      .prepare(
        `SELECT min(datetime) AS at, user_id, ref_table, ref_id, max(reversed_of IS NOT NULL) AS rev,
                round(sum(CASE WHEN account LIKE 'money:%' THEN debit - credit ELSE 0 END), 2) AS money,
                max(note) AS note
         FROM ledger WHERE datetime BETWEEN @f AND @t${who} AND ref_table <> 'opening_entries'
         GROUP BY ref_table, ref_id, user_id`,
      )
      .all(p)
      .map((r) => ({
        at: r.at,
        user_id: r.user_id,
        kind: 'entry',
        action: `${r.rev ? 'REVERSAL: ' : ''}${REF_TEXT[r.ref_table] || r.ref_table} ${noOf(r.ref_table, r.ref_id)}`,
        detail: [
          r.money ? (r.money > 0 ? 'money in ' : 'money out ') + Math.abs(r.money) : '',
          r.note || '',
        ]
          .filter(Boolean)
          .join(' · '),
        ref_table: r.ref_table,
        ref_id: r.ref_id,
      })),
    ...db
      .prepare(
        `SELECT c.changed_at AS at, c.user_id, p.name, c.field, c.old_value, c.new_value FROM product_changes c
         JOIN products p ON p.id = c.product_id WHERE c.changed_at BETWEEN @f AND @t${who.replace('user_id', 'c.user_id')}`,
      )
      .all(p)
      .map((r) => ({
        at: r.at,
        user_id: r.user_id,
        kind: 'change',
        action: `Product changed: ${r.name}`,
        detail: `${r.field}: ${r.old_value ?? ''} → ${r.new_value ?? ''}`,
      })),
    ...db
      .prepare(
        `SELECT c.at, c.user_id, s.name, c.field, c.old_value, c.new_value FROM staff_changes c
         JOIN staff s ON s.id = c.staff_id WHERE c.at BETWEEN @f AND @t${who.replace('user_id', 'c.user_id')}`,
      )
      .all(p)
      .map((r) => ({
        at: r.at,
        user_id: r.user_id,
        kind: 'change',
        action: `Staff: ${r.name}`,
        // salary and PIN values are not shown in the list
        detail:
          r.field === 'pin'
            ? 'PIN changed'
            : r.field === 'salary'
              ? 'salary changed'
              : `${r.field}: ${r.old_value ?? ''} → ${r.new_value ?? ''}`,
      })),
    ...db
      .prepare(
        `SELECT f.created_at AS at, f.user_id, p.name, f.outcome FROM follow_ups f JOIN parties p ON p.id = f.party_id
         WHERE f.created_at BETWEEN @f AND @t${who.replace('user_id', 'f.user_id')}`,
      )
      .all(p)
      .map((r) => ({
        at: r.at,
        user_id: r.user_id,
        kind: 'note',
        action: `Collection note: ${r.name}`,
        detail: r.outcome.replace('_', ' '),
      })),
  ];
  const names = new Map(
    db
      .prepare('SELECT id, name FROM users')
      .all()
      .map((u) => [u.id, u.name]),
  );
  return rows
    .map((r) => ({ ...r, who: r.user_id == null ? '' : names.get(r.user_id) || `#${r.user_id}` }))
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
    .slice(0, 2000);
}

module.exports = {
  ROLES,
  ROLE_TEXT,
  staffAcc,
  loginsOn,
  setLoginsOn,
  logActivity,
  roleOf,
  webUser,
  listStaff,
  counterPeople,
  saveStaff,
  setStaffPin,
  verifyAdminPin,
  verifyCounterPin,
  recordAdvance,
  advanceBalance,
  salarySheet,
  paySalary,
  staffLedger,
  activity,
};
