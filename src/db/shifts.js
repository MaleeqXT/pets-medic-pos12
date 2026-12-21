// Cashier shifts (owner, 2026-12-20): what each person at a counter did on one day: sales, the
// items sold, returns, expenses, and the cash that came in through them. Every entry carries the
// person who made it, so nothing extra is recorded. Reads this PC's books and the branch copies.
//
// A shift runs from the first sign-in or entry of the day to the last one. The drawer is shared,
// so "cash" here is what this person took in less what they paid out, not a count.

const branches = require('./branches');
const { describe, NAMES } = require('./drill');

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const hasTable = (src, t) =>
  !!src.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
// opening balances are typed in once by the owner; they are nobody's shift
const OWN_WORK = "x.ref_table <> 'opening_entries'";
const time = (datetime) => String(datetime || '').slice(11, 16);

/** The figures of one person on one day. P = { user, from, to, business } */
function totals(src, P) {
  const one = (sql) => src.prepare(sql).get(P);
  const when = 'x.user_id = @user AND x.business = @business AND x.datetime BETWEEN @from AND @to';
  // a reversal is its own minus entry, so sums come out net; counts leave both out
  const standing = (t) =>
    `x.reversed_of IS NULL AND NOT EXISTS (SELECT 1 FROM ${t} r WHERE r.reversed_of = x.id)`;
  const sum = (t, col, extra = '') =>
    one(`SELECT round(coalesce(sum(${col}), 0), 2) AS v FROM ${t} x WHERE ${when} ${extra}`).v;
  const count = (t, extra = '') =>
    one(`SELECT count(*) AS v FROM ${t} x WHERE ${when} AND ${standing(t)} ${extra}`).v;
  const money = src
    .prepare(
      `SELECT substr(x.account, 7) AS method, round(sum(x.debit - x.credit), 2) AS net FROM ledger x
        WHERE x.account LIKE 'money:%' AND ${when} AND ${OWN_WORK} GROUP BY x.account`,
    )
    .all(P);
  const moneyIn = Object.fromEntries(money.filter((m) => m.net).map((m) => [m.method, m.net]));
  const span = one(
    `SELECT min(x.datetime) AS a, max(x.datetime) AS b FROM ledger x WHERE ${when} AND ${OWN_WORK}`,
  );
  // signing in is not tied to a business, so it only opens the shift of someone who worked in it
  const seen =
    span.a && hasTable(src, 'activity_log')
      ? one(`SELECT min(at) AS a FROM activity_log
          WHERE user_id = @user AND at BETWEEN @from AND @to AND action IN ('Web login', 'Counter login')`)
          .a
      : null;
  // taken from customers, by method: bills, visits and udhar paid back (before anything is paid out)
  const received = Object.fromEntries(
    src
      .prepare(
        `SELECT substr(x.account, 7) AS method, round(sum(x.debit - x.credit), 2) AS v FROM ledger x
          WHERE x.account LIKE 'money:%' AND ${when} AND (x.ref_table IN ('sales', 'opd')
            OR (x.ref_table = 'payments' AND EXISTS (SELECT 1 FROM payments p
              WHERE p.id = x.ref_id AND p.direction = 'in'))) GROUP BY x.account`,
      )
      .all(P)
      .filter((m) => m.v)
      .map((m) => [m.method, m.v]),
  );
  return {
    start: time(seen && seen < span.a ? seen : span.a),
    end: time(span.b),
    bills: count('sales'),
    sales: sum('sales', 'x.total'),
    visits: count('opd'),
    opd: sum('opd', 'x.amount'),
    credit: r2(sum('sales', 'x.total - x.paid') + sum('opd', 'x.amount - x.paid')),
    returns: count('sale_returns'),
    returned: sum('sale_returns', 'x.total'),
    returnedCash: sum('sale_returns', 'x.refund', "AND x.refund_method = 'Cash'"),
    recovered: sum('payments', 'x.amount', "AND x.direction = 'in'"),
    expenses: sum('expenses', 'x.amount'),
    money: moneyIn,
    received,
    cash: moneyIn.Cash || 0,
  };
}
const period = (day, business, user) => ({
  user,
  business,
  from: `${day} 00:00:00`,
  to: `${day} 23:59:59.999`,
});

// What kind of account it is: the role at the last web sign-in, else the staff role of a PIN login.
function typeOf(src, user) {
  const web =
    hasTable(src, 'activity_log') &&
    src
      .prepare(
        "SELECT detail FROM activity_log WHERE user_id = ? AND action = 'Web login' ORDER BY id DESC LIMIT 1",
      )
      .get(user.id);
  if (web && web.detail) return web.detail;
  const staff =
    hasTable(src, 'staff') && src.prepare('SELECT role FROM staff WHERE user_id = ?').get(user.id);
  if (staff) return staff.role[0].toUpperCase() + staff.role.slice(1);
  return user.role === 'office' ? 'Owner' : 'Counter';
}

/** Everyone with an account at the counter, branch by branch, and what they did on `day`. */
function list(db, dir, { day, business, branch } = {}) {
  if (!isDay(day)) throw new Error('Pick a day');
  return branches.withSources(db, dir, (sources) =>
    sources
      .filter((s) => !branch || s.info.code === branch)
      .flatMap((s) => {
        // people with entries that day, and accounts of people who work in this business
        const users = s.db
          .prepare(
            `SELECT u.id, u.name, u.role,
                (SELECT substr(k.key, 10) FROM settings k WHERE k.key LIKE 'web\\_user:%' ESCAPE '\\'
                  AND k.value = CAST(u.id AS TEXT)) AS posKey,
                EXISTS (SELECT 1 FROM ledger l WHERE l.user_id = u.id AND l.business = @business
                  AND l.ref_table <> 'opening_entries' AND l.datetime BETWEEN @from AND @to) AS worked
              FROM users u
              WHERE worked OR (u.active = 1 AND (posKey IS NOT NULL OR (u.role = 'counter' AND u.staff_id IS NOT NULL)
                  ${hasTable(s.db, 'activity_log') ? "OR EXISTS (SELECT 1 FROM activity_log a WHERE a.user_id = u.id AND a.action = 'Web login')" : ''})
                AND (EXISTS (SELECT 1 FROM ledger l WHERE l.user_id = u.id AND l.business = @business)
                  OR NOT EXISTS (SELECT 1 FROM ledger l WHERE l.user_id = u.id)))
              ORDER BY worked DESC, u.name`,
          )
          .all({ business, from: `${day} 00:00:00`, to: `${day} 23:59:59.999` });
        return users.map((u) => ({
          src: s.info.code,
          srcName: s.info.name,
          user_id: u.id,
          name: u.name,
          posKey: u.posKey,
          type: typeOf(s.db, u),
          worked: !!u.worked,
          ...totals(s.db, period(day, business, u.id)),
        }));
      }),
  );
}

/** One person's day in full: totals, items sold, every entry, and their other days. */
function detail(db, dir, { src, user_id, day, business } = {}) {
  if (!isDay(day)) throw new Error('Pick a day');
  return branches.withSources(db, dir, (sources) => {
    const s = sources.find((x) => x.info.code === src);
    const user =
      s && s.db.prepare('SELECT id, name, role FROM users WHERE id = ?').get(Number(user_id));
    if (!user) throw new Error('This account is not in the books of that branch');
    const P = period(day, business, user.id);
    const all = (sql) => s.db.prepare(sql).all(P);
    const when =
      'x.user_id = @user AND x.business = @business AND x.datetime BETWEEN @from AND @to';
    const state = (t) =>
      `CASE WHEN x.reversed_of IS NOT NULL THEN 'reversal'
        WHEN EXISTS (SELECT 1 FROM ${t} r WHERE r.reversed_of = x.id) THEN 'reversed' ELSE '' END AS state`;
    const lines = (t, key) =>
      s.db.prepare(
        `SELECT p.id AS product_id, p.code, p.name, p.unit, p.category, l.qty, l.line_total AS amount FROM ${t} l
          JOIN products p ON p.id = l.product_id WHERE l.${key} = ? ORDER BY l.id`,
      );
    const bill = lines('sale_lines', 'sale_id');
    const visit = lines('opd_lines', 'opd_id');
    const back = lines('sale_return_lines', 'return_id');
    const entries = [
      ...all(`SELECT x.id, x.datetime, x.total AS amount, x.paid, x.payment_method AS method, x.note,
          c.name AS who, ${state('sales')} FROM sales x LEFT JOIN parties c ON c.id = x.customer_id
        WHERE ${when}`).map((x) => ({ ...x, kind: 'Sale', items: bill.all(x.id) })),
      ...all(`SELECT x.id, x.datetime, x.amount, x.paid, x.payment_method AS method, x.note,
          coalesce(c.name, x.patient) AS who, x.service_name AS service, ${state('opd')}
        FROM opd x LEFT JOIN parties c ON c.id = x.customer_id WHERE ${when}`).map((x) => ({
        ...x,
        kind: 'OPD',
        items: visit.all(x.id),
      })),
      ...all(`SELECT x.id, x.datetime, -x.total AS amount, -x.refund AS paid, x.refund_method AS method,
          x.note, x.sale_id, c.name AS who, ${state('sale_returns')}
        FROM sale_returns x LEFT JOIN parties c ON c.id = x.customer_id WHERE ${when}`).map(
        (x) => ({ ...x, kind: 'Return', items: back.all(x.id) }),
      ),
      ...all(`SELECT x.id, x.datetime, CASE x.direction WHEN 'in' THEN x.amount ELSE -x.amount END AS amount,
          x.payment_method AS method, x.note, c.name AS who, x.direction, ${state('payments')}
        FROM payments x JOIN parties c ON c.id = x.party_id WHERE ${when}`).map((x) => ({
        ...x,
        kind: x.direction === 'in' ? 'Recovery' : 'Paid supplier',
        items: [],
      })),
      ...all(`SELECT x.id, x.datetime, -x.amount AS amount, x.payment_method AS method, x.note,
          x.category AS who, ${state('expenses')} FROM expenses x WHERE ${when}`).map((x) => ({
        ...x,
        kind: 'Expense',
        items: [],
      })),
      ...(hasTable(s.db, 'staff_advances')
        ? all(`SELECT x.id, x.datetime, -x.amount AS amount, x.payment_method AS method, x.note,
            t.name AS who, ${state('staff_advances')}
          FROM staff_advances x JOIN staff t ON t.id = x.staff_id WHERE ${when}`).map((x) => ({
            ...x,
            kind: 'Staff advance',
            items: [],
          }))
        : []),
      // whatever else moved money: purchases, vouchers, salaries…
      ...all(`SELECT x.ref_table, x.ref_id AS id, x.datetime, round(sum(x.debit - x.credit), 2) AS amount,
          group_concat(DISTINCT substr(x.account, 7)) AS method
        FROM ledger x WHERE ${when} AND ${OWN_WORK} AND x.account LIKE 'money:%'
          AND x.ref_table NOT IN ('sales', 'opd', 'sale_returns', 'payments', 'expenses', 'staff_advances')
        GROUP BY x.ref_table, x.ref_id, x.datetime`).map(({ ref_table, ...x }) => {
        const d = describe(s.db, ref_table, x.id);
        return {
          ...x,
          kind: NAMES[ref_table] || ref_table,
          who: d.party,
          note: d.what,
          state: d.reversal ? 'reversal' : /\(reversed\)$/.test(d.what) ? 'reversed' : '',
          items: [],
        };
      }),
    ]
      .sort((a, b) => (a.datetime < b.datetime ? 1 : a.datetime > b.datetime ? -1 : b.id - a.id))
      .map((x) => ({ ...x, time: time(x.datetime), amount: r2(x.amount) }));

    // sold and brought back, item by item (reversals cancel themselves out)
    const items = new Map();
    const add = (l, kind) => {
      const x = items.get(l.code) || { ...l, qty: 0, amount: 0, backQty: 0, backAmount: 0 };
      const [q, a] = kind === 'Return' ? ['backQty', 'backAmount'] : ['qty', 'amount'];
      x[q] = Math.round((x[q] + l.qty) * 1000) / 1000;
      x[a] = r2(x[a] + l.amount);
      items.set(l.code, x);
    };
    for (const e of entries) for (const l of e.items) add(l, e.kind);

    // what is left of each item now, at this branch
    const left = s.db
      .prepare(
        'SELECT round(coalesce(sum(qty_delta), 0), 3) FROM stock_moves WHERE product_id = ? AND branch_id = ?',
      )
      .pluck();
    for (const x of items.values()) x.stock = left.get(x.product_id, s.info.branch_id);

    const days = s.db
      .prepare(
        `SELECT substr(x.datetime, 1, 10) AS day, min(x.datetime) AS a, max(x.datetime) AS b,
            round(sum(CASE WHEN x.account LIKE 'revenue:%' AND x.ref_table IN ('sales', 'opd', 'sale_returns')
              THEN x.credit - x.debit ELSE 0 END), 2) AS sales,
            round(sum(CASE WHEN x.account = 'money:Cash' THEN x.debit - x.credit ELSE 0 END), 2) AS cash
          FROM ledger x WHERE x.user_id = @user AND x.business = @business AND ${OWN_WORK}
          GROUP BY 1 ORDER BY 1 DESC LIMIT 30`,
      )
      .all({ user: user.id, business })
      .map((d) => ({ ...d, start: time(d.a), end: time(d.b) }));
    return {
      src: s.info.code,
      srcName: s.info.name,
      user_id: user.id,
      name: user.name,
      type: typeOf(s.db, user),
      day,
      totals: totals(s.db, P),
      items: [...items.values()]
        .filter((x) => x.qty || x.backQty)
        .sort((a, b) => b.amount - a.amount),
      entries,
      days,
    };
  });
}

module.exports = { list, detail };
