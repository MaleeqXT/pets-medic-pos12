// Human Resources (owner, 2026-12-23; "Cashier shifts" until then, 2026-12-20): what each person at a counter did on one day: sales, the
// items sold, returns, expenses, and the cash that came in through them. Every entry carries the
// person who made it, so nothing extra is recorded. Reads this PC's books and the branch copies.
//
// A shift runs from the first sign-in or entry of the day to the last one. The drawer is shared,
// so "cash" here is what this person took in less what they paid out, not a count. The day-close
// count and who closed the day are shown beside it, under the person who did it.

const branches = require('./branches');
const { describe, NAMES } = require('./drill');
const { docNumbers } = require('../docnumbers');

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const hasTable = (src, t) =>
  !!src.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const TABLE_OF = {
  Sale: 'sales',
  OPD: 'opd',
  Return: 'sale_returns',
  Recovery: 'payments',
  'Paid supplier': 'payments',
  Expense: 'expenses',
  'Staff advance': 'staff_advances',
};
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

/** One PC has one drawer and one closing, whichever business it sells for: its day-close shows for
 *  this PC always, and for a branch file when that branch belongs to the business shown. */
const showsClose = (s, business) =>
  hasTable(s.db, 'day_closes') &&
  (s.self ||
    s.db.prepare('SELECT business FROM branches WHERE id = ?').pluck().get(s.info.branch_id) ===
      business);
/** The day-close of one person: the money they counted (the last count of each method) and the
 *  times they closed or reopened that day. null = they did neither. */
function dayClose(s, user_id, day, business) {
  if (!showsClose(s, business)) return null;
  const src = s.db,
    branch_id = s.info.branch_id;
  const last = new Map();
  for (const c of src
    .prepare(
      `SELECT payment_method AS method, datetime, counted, expected, note FROM cash_counts
        WHERE user_id = ? AND branch_id = ? AND substr(datetime, 1, 10) = ? ORDER BY id`,
    )
    .all(user_id, branch_id, day))
    last.set(c.method, {
      method: c.method,
      time: time(c.datetime),
      expected: r2(c.expected),
      counted: r2(c.counted),
      difference: r2(c.counted - c.expected),
      note: c.note || '',
    });
  const events = src
    .prepare(
      `SELECT action, created_at AS at, note FROM day_closes
        WHERE user_id = ? AND branch_id = ? AND day = ? ORDER BY id`,
    )
    .all(user_id, branch_id, day);
  if (!last.size && !events.length) return null;
  const counts = [...last.values()];
  return { counts, events, difference: r2(counts.reduce((a, c) => a + c.difference, 0)) };
}
/** How the day ended at each branch: closed or not, when and by whom (user null = by itself). */
function closings(db, dir, { day, business, branch } = {}) {
  if (!isDay(day)) throw new Error('Pick a day');
  return branches.withSources(db, dir, (sources) =>
    sources
      .filter((s) => (!branch || s.info.code === branch) && showsClose(s, business))
      .map((s) => {
        const last = s.db
          .prepare(
            `SELECT c.action, c.created_at AS at, c.note, c.user_id, u.name FROM day_closes c
              LEFT JOIN users u ON u.id = c.user_id
              WHERE c.branch_id = ? AND c.day = ? ORDER BY c.id DESC LIMIT 1`,
          )
          .get(s.info.branch_id, day);
        return { src: s.info.code, srcName: s.info.name, last: last || null };
      }),
  );
}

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
        // whoever counted the money or closed the day belongs here too, without any entry of their own
        const closed = showsClose(s, business)
          ? `SELECT user_id FROM day_closes WHERE day = @day AND branch_id = @branch AND user_id IS NOT NULL
                UNION SELECT user_id FROM cash_counts
                  WHERE substr(datetime, 1, 10) = @day AND branch_id = @branch AND user_id IS NOT NULL`
          : '';
        // people with entries that day, and accounts of people who work in this business
        const users = s.db
          .prepare(
            `SELECT u.id, u.name, u.role,
                (SELECT substr(k.key, 10) FROM settings k WHERE k.key LIKE 'web\\_user:%' ESCAPE '\\'
                  AND k.value = CAST(u.id AS TEXT)) AS posKey,
                EXISTS (SELECT 1 FROM ledger l WHERE l.user_id = u.id AND l.business = @business
                  AND l.ref_table <> 'opening_entries' AND l.datetime BETWEEN @from AND @to) AS worked
              FROM users u
              WHERE worked ${closed ? `OR u.id IN (${closed})` : ''} OR (u.active = 1 AND (posKey IS NOT NULL OR (u.role = 'counter' AND u.staff_id IS NOT NULL)
                  ${hasTable(s.db, 'activity_log') ? "OR EXISTS (SELECT 1 FROM activity_log a WHERE a.user_id = u.id AND a.action = 'Web login')" : ''})
                AND (EXISTS (SELECT 1 FROM ledger l WHERE l.user_id = u.id AND l.business = @business)
                  OR NOT EXISTS (SELECT 1 FROM ledger l WHERE l.user_id = u.id)))
              ORDER BY worked DESC, u.name`,
          )
          .all({
            business,
            from: `${day} 00:00:00`,
            to: `${day} 23:59:59.999`,
            ...(closed ? { day, branch: s.info.branch_id } : {}),
          });
        return users.map((u) => ({
          src: s.info.code,
          srcName: s.info.name,
          user_id: u.id,
          name: u.name,
          posKey: u.posKey,
          type: typeOf(s.db, u),
          worked: !!u.worked,
          dayClose: dayClose(s, u.id, day, business),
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
    const noOf = docNumbers(s.db);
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
          no: d.no,
          note: d.what,
          state: d.reversal ? 'reversal' : /\(reversed\)$/.test(d.what) ? 'reversed' : '',
          items: [],
        };
      }),
    ]
      .sort((a, b) => (a.datetime < b.datetime ? 1 : a.datetime > b.datetime ? -1 : b.id - a.id))
      .map((x) => ({
        ...x,
        no: x.no || noOf(TABLE_OF[x.kind], x.id),
        time: time(x.datetime),
        amount: r2(x.amount),
      }));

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
      dayClose: dayClose(s, user.id, day, business),
      items: [...items.values()]
        .filter((x) => x.qty || x.backQty)
        .sort((a, b) => b.amount - a.amount),
      entries,
      days,
    };
  });
}

module.exports = { list, detail, closings };
