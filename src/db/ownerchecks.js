// "What would I check if this were my business?" (owner, 2026-12-24): the questions at the top of the
// Owner report, each with a plain answer and the entries behind it, for one period, one business at
// a time. Also the stock of the period: what came in, what went out, and what a count found.
//
// factsOf() reads one branch's books; ownerChecks() puts the branches of a business together and
// answers. Nothing here writes anything.

const { getUi } = require('./state');
const reports = require('./reports');
const { docNumbers } = require('../docnumbers');
const UNITS = require('../units');

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const r3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const total = (list, f) => r2(list.reduce((t, x) => t + (Number(f(x)) || 0), 0));
const rs = (n) => `Rs ${Math.round(Math.abs(n)).toLocaleString('en-US')}`;
const many = (n, one, more) => `${n.toLocaleString('en-US')} ${n === 1 ? one : more || one + 's'}`;
const DAY = 864e5;
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const minusDays = (day, n) => new Date(Date.parse(day) - n * DAY).toISOString().slice(0, 10);

const SLOW_DAYS = 60; // no sale for this long = not selling
const COUNT_DAYS = 45; // the shelf should be counted at least this often
const isCount = (note) => /^(physical count|correction)/i.test(note || '');

// The same reasons as Stock in and Stock out on the screen (src/renderer/stock-moves.js).
const STOCK_IN = [
  ['purchase', 'Bought'],
  ['branchIn', 'From a branch'],
  ['return', 'Customer returns'],
  ['countIn', 'Count: more found'],
  ['opening', 'Opening stock'],
];
const STOCK_OUT = [
  ['sale', 'Sold'],
  ['branchOut', 'Sent to a branch'],
  ['lost', 'Damaged / expired / lost'],
  ['supplier', 'Back to supplier'],
  ['countOut', 'Count: less found'],
];
const KIND = `CASE m.ref_table
  WHEN 'purchases' THEN 'purchase' WHEN 'stock_receipts' THEN 'purchase' WHEN 'purchase_returns' THEN 'supplier'
  WHEN 'sales' THEN 'sale' WHEN 'opd' THEN 'sale' WHEN 'sale_returns' THEN 'return'
  WHEN 'opening_entries' THEN 'opening'
  WHEN 'stock_transfers' THEN
    (SELECT CASE t.direction WHEN 'out' THEN 'branchOut' ELSE 'branchIn' END FROM stock_transfers t WHERE t.id = m.ref_id)
  ELSE (SELECT CASE WHEN o.qty_delta > 0 THEN 'countIn'
      WHEN lower(o.note) LIKE 'physical count%' OR lower(o.note) LIKE 'correction%' THEN 'countOut' ELSE 'lost' END
    FROM adjustments a JOIN adjustments o ON o.id = coalesce(a.reversed_of, a.id) WHERE a.id = m.ref_id)
  END`;

// ---------- one branch's books, one business, one period ----------
function factsOf(src, business, { from, to, today, branch_id, code }) {
  const end = `${to} 23:59:59.999`;
  const P = { from, to: end, business };
  const all = (sql, more) => src.prepare(sql).all(more ? { ...P, ...more } : P);
  const has = (t) =>
    !!src.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
  const noOf = docNumbers(src);
  const doc = (table, id) => ({ no: noOf(table, id), src: code, table, id });
  const live = (t, x = 'x') =>
    `${x}.reversed_of IS NULL AND NOT EXISTS (SELECT 1 FROM ${t} z WHERE z.reversed_of = ${x}.id)`;
  const when = `x.business = @business AND x.datetime BETWEEN @from AND @to`;
  const day = 'substr(x.datetime, 1, 10) AS day, substr(x.datetime, 12, 5) AS time';
  const who = `(SELECT name FROM users u WHERE u.id = x.user_id) AS who`;

  // ---- stock ----
  const lowDefault = Number(getUi(src).lowStock ?? 5);
  const stock = new Map(
    all(
      `SELECT p.id, p.code, p.name, p.unit, p.cost, p.low_alert, p.active,
        coalesce(sum(CASE WHEN m.datetime < @from THEN m.qty_delta END), 0) AS start,
        coalesce(sum(m.qty_delta), 0) AS left, coalesce(sum(m.qty_delta * m.cost), 0) AS worth, count(m.id) AS moves,
        max(CASE WHEN m.ref_table IN ('sales', 'opd') THEN substr(m.datetime, 1, 10) END) AS lastSold,
        min(substr(m.datetime, 1, 10)) AS firstSeen
      FROM products p LEFT JOIN stock_moves m
        ON m.product_id = p.id AND m.branch_id = @branch AND m.datetime <= @to
      WHERE p.business = @business AND p.is_service = 0 GROUP BY p.id`,
      { branch: branch_id },
    ).map((p) => [
      p.id,
      { ...p, start: r3(p.start), left: r3(p.left), worth: r2(p.worth), by: {}, value: {} },
    ]),
  );
  for (const m of all(
    `SELECT m.product_id AS id, ${KIND} AS kind, sum(m.qty_delta) AS qty, sum(m.qty_delta * m.cost) AS value
      FROM stock_moves m WHERE m.business = @business AND m.branch_id = @branch
        AND m.datetime BETWEEN @from AND @to GROUP BY 1, 2`,
    { branch: branch_id },
  )) {
    const p = stock.get(m.id);
    if (!p || !m.kind) continue;
    const sign = STOCK_OUT.some(([k]) => k === m.kind) ? -1 : 1;
    p.by[m.kind] = r3(sign * m.qty);
    p.value[m.kind] = r2(sign * m.value);
  }
  const corrections = all(
    `SELECT x.id, ${day}, x.qty_delta AS diff, x.cost, x.note, ${who}, p.name AS product, p.unit
      FROM adjustments x JOIN products p ON p.id = x.product_id
      WHERE ${live('adjustments')} AND ${when} ORDER BY x.datetime DESC, x.id DESC`,
  ).map((x) => {
    const m = /\(counted ([\d.]+)\)\s*$/.exec(x.note || '');
    const counted = m ? Number(m[1]) : null;
    return {
      ...x,
      diff: r3(x.diff),
      worth: r2(x.diff * x.cost),
      counted,
      books: counted == null ? null : r3(counted - x.diff),
      count: isCount(x.note) || x.diff > 0,
      doc: doc('adjustments', x.id),
    };
  });
  const lastCount = src
    .prepare(
      `SELECT max(substr(datetime, 1, 10)) AS d FROM adjustments
        WHERE business = ? AND datetime <= ? AND note LIKE 'Physical count%'`,
    )
    .get(business, end).d;
  const waiting = has('stock_receipts')
    ? all(
        `SELECT x.id, ${day}, ${who}, c.name AS supplier FROM stock_receipts x
          LEFT JOIN parties c ON c.id = x.supplier_id
          WHERE x.status = 'pending' AND x.business = @business ORDER BY x.id`,
      ).map((x) => ({ ...x, doc: doc('stock_receipts', x.id) }))
    : [];
  // deliveries of the period that were not simply added as written, or that one person did alone
  const decided = has('stock_receipts')
    ? all(
        `SELECT x.id, ${day}, ${who}, x.status, x.decided_note AS note, x.bill_no AS bill,
            x.bill_file IS NOT NULL AS photo, x.user_id = x.decided_by AS alone, c.name AS supplier,
            (SELECT name FROM users u WHERE u.id = x.decided_by) AS decider
          FROM stock_receipts x LEFT JOIN parties c ON c.id = x.supplier_id
          WHERE x.status <> 'pending' AND ${when} ORDER BY x.datetime DESC, x.id DESC`,
      ).map((x) => ({ ...x, doc: doc('stock_receipts', x.id) }))
    : [];
  // counted as pieces, but one 'piece' was a scoop one day and a full bag the next
  const mixed = all(
    `SELECT p.id, p.name AS product, p.unit, p.sale_price AS list, count(*) AS n,
        round(min(l.line_total / l.qty)) AS low, round(max(l.line_total / l.qty)) AS high
      FROM sale_lines l JOIN sales x ON x.id = l.sale_id JOIN products p ON p.id = l.product_id
      WHERE ${live('sales')} AND ${when} AND p.is_service = 0 AND l.qty > 0 AND l.line_total > 0
        AND coalesce(p.category, '') NOT IN ('Services', 'Old recovery')
      GROUP BY p.id HAVING n >= 10 AND high >= low * 5 ORDER BY n DESC`,
  ).filter((x) => UNITS.whole(x.unit));
  const expiry = has('stock_receipt_lines')
    ? all(
        `SELECT l.product_id AS id, p.name AS product, max(l.expiry) AS expiry
          FROM stock_receipt_lines l JOIN stock_receipts x ON x.id = l.receipt_id
          JOIN products p ON p.id = l.product_id
          WHERE x.business = @business AND x.status <> 'rejected' AND l.expiry IS NOT NULL AND l.expiry <> ''
          GROUP BY 1`,
      ).filter((x) => (stock.get(x.id)?.left || 0) > 0)
    : [];
  const transfers = has('stock_transfers')
    ? all(
        `SELECT x.id, ${day}, x.direction, x.transfer_no AS no, b.name AS branch, b.code AS toCode,
            (SELECT group_concat(p.name || ' x ' || l.qty, ', ') FROM stock_transfer_lines l
              JOIN products p ON p.id = l.product_id WHERE l.transfer_id = x.id) AS items
          FROM stock_transfers x LEFT JOIN branches b ON b.id = x.other_branch_id
          WHERE ${live('stock_transfers')} AND x.business = @business AND x.datetime <= @to`,
      ).map((x) => ({ ...x, doc: doc('stock_transfers', x.id) }))
    : [];

  // ---- money ----
  const cashDays = all(
    `SELECT substr(x.datetime, 1, 10) AS day, round(sum(x.debit), 2) AS cashIn, round(sum(x.credit), 2) AS cashOut
      FROM ledger x WHERE x.account = 'money:Cash' AND x.ref_table <> 'opening_entries' AND ${when}
      GROUP BY 1 ORDER BY 1`,
  );
  // One drawer: the count is of everything in it, so it belongs to both businesses of this PC.
  const counts = all(
    `SELECT x.id, ${day}, x.payment_method AS method, x.expected, x.counted, x.note, ${who}
      FROM cash_counts x WHERE x.datetime BETWEEN @from AND @to ORDER BY x.datetime DESC, x.id DESC`,
  ).map((c) => ({ ...c, diff: r2(c.counted - c.expected), doc: doc('cash_counts', c.id) }));

  // ---- entries taken back, returns, discounts, prices ----
  const amountOf = {
    sales: 'total',
    opd: 'amount',
    expenses: 'amount',
    payments: 'amount',
    purchases: 'total',
    sale_returns: 'total',
    purchase_returns: 'total',
    vouchers: 'amount',
    adjustments: 'round(x.qty_delta * x.cost, 2)',
  };
  const WHAT = {
    sales: 'Sale',
    opd: 'OPD visit',
    expenses: 'Expense',
    payments: 'Payment',
    purchases: 'Purchase',
    sale_returns: 'Customer return',
    purchase_returns: 'Return to supplier',
    vouchers: 'Voucher',
    adjustments: 'Stock correction',
  };
  const reversed = Object.entries(amountOf)
    .filter(([t]) => has(t))
    .flatMap(([t, amount]) =>
      all(
        `SELECT x.id, ${day}, x.note, ${who}, abs(${amount}) AS amount, x.reversed_of AS first,
            (SELECT substr(o.datetime, 1, 10) FROM ${t} o WHERE o.id = x.reversed_of) AS made
          FROM ${t} x WHERE x.reversed_of IS NOT NULL AND ${when}`,
      ).map((x) => ({ ...x, what: WHAT[t], doc: doc(t, x.first) })),
    )
    .sort((a, b) => (b.day + b.time).localeCompare(a.day + a.time));
  const returns = all(
    `SELECT x.id, ${day}, x.total, x.note, ${who}, c.name AS customer FROM sale_returns x
      LEFT JOIN parties c ON c.id = x.customer_id WHERE ${live('sale_returns')} AND ${when} ORDER BY x.datetime DESC`,
  ).map((x) => ({ ...x, doc: doc('sale_returns', x.id) }));
  const discounts = [
    ...all(
      `SELECT x.id, ${day}, ${who}, c.name AS customer, x.total,
          round(x.discount + coalesce((SELECT sum(l.discount) FROM sale_lines l WHERE l.sale_id = x.id), 0), 2) AS off
        FROM sales x LEFT JOIN parties c ON c.id = x.customer_id WHERE ${live('sales')} AND ${when}`,
    ).map((x) => ({ ...x, on: 'Bill', doc: doc('sales', x.id) })),
    ...all(
      `SELECT x.id, ${day}, ${who}, c.name AS customer, x.amount AS total, x.discount AS off
        FROM payments x LEFT JOIN parties c ON c.id = x.party_id
        WHERE x.direction = 'in' AND ${live('payments')} AND ${when}`,
    ).map((x) => ({ ...x, on: 'Old balance', doc: doc('payments', x.id) })),
  ]
    .filter((x) => x.off > 0.5)
    .sort((a, b) => b.off - a.off);
  const lineCols = src.prepare("SELECT name FROM pragma_table_info('sale_lines')").pluck().all();
  const cheaper = lineCols.includes('list_price')
    ? all(
        `SELECT x.id, ${day}, ${who}, p.name AS product, l.qty, l.unit_price AS price, l.list_price AS list, l.price_reason AS reason
          FROM sale_lines l JOIN sales x ON x.id = l.sale_id JOIN products p ON p.id = l.product_id
          WHERE ${live('sales')} AND ${when} AND l.list_price > 0 AND l.unit_price < l.list_price - 0.5
          ORDER BY x.datetime DESC`,
      ).map((x) => ({ ...x, doc: doc('sales', x.id) }))
    : [];
  const belowCost = all(
    `SELECT x.id, ${day}, ${who}, p.name AS product, l.qty, round(l.line_total / l.qty, 2) AS price, l.cost_at_sale AS cost
      FROM sale_lines l JOIN sales x ON x.id = l.sale_id JOIN products p ON p.id = l.product_id
      WHERE ${live('sales')} AND ${when} AND p.is_service = 0 AND l.qty > 0 AND l.cost_at_sale > 0
        AND l.line_total / l.qty < l.cost_at_sale - 0.005 ORDER BY x.datetime DESC`,
  ).map((x) => ({ ...x, lost: r2((x.cost - x.price) * x.qty), doc: doc('sales', x.id) }));
  const noCost = all(
    `SELECT p.name AS product, p.unit, round(sum(l.qty), 3) AS qty, round(sum(l.line_total), 2) AS amount
      FROM sale_lines l JOIN sales x ON x.id = l.sale_id JOIN products p ON p.id = l.product_id
      WHERE ${live('sales')} AND ${when} AND p.is_service = 0 AND coalesce(l.cost_at_sale, 0) <= 0
      GROUP BY p.id ORDER BY 4 DESC`,
  );
  const listPrices = has('product_changes')
    ? all(
        `SELECT x.changed_at AS at, p.name AS product, x.field, x.old_value AS old, x.new_value AS new, ${who}
          FROM product_changes x JOIN products p ON p.id = x.product_id
          WHERE p.business = @business AND x.field IN ('sale_price', 'trade_price')
            AND x.changed_at BETWEEN @from AND @to AND x.old_value IS NOT NULL ORDER BY x.id DESC`,
      )
    : [];

  // ---- the same thing entered twice ----
  const twice = (rows, key) => {
    const groups = new Map();
    for (const r of rows) {
      const k = key(r);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(r);
    }
    return [...groups.values()].filter((g) => g.length > 1);
  };
  const ownWords = (note) => (note || '').replace(/^Retail Plus [a-z ]+ \d+[: ·-]*/i, '').trim();
  const doubles = [
    ...twice(
      all(
        `SELECT x.id, ${day}, ${who}, c.name AS party, x.total AS amount, x.customer_id AS pid,
            (SELECT group_concat(l.product_id || ':' || l.qty) FROM sale_lines l WHERE l.sale_id = x.id) AS items
          FROM sales x JOIN parties c ON c.id = x.customer_id
          WHERE ${live('sales')} AND ${when} AND x.total >= 1 ORDER BY x.id`,
      ).map((x) => ({ ...x, what: 'Bill', doc: doc('sales', x.id) })),
      (x) => [x.pid, x.day, x.amount, x.items].join('|'),
    ),
    ...twice(
      all(
        `SELECT x.id, ${day}, ${who}, c.name AS party, x.amount, x.party_id AS pid, x.direction AS dir
          FROM payments x JOIN parties c ON c.id = x.party_id
          WHERE ${live('payments')} AND ${when} AND x.amount >= 1 ORDER BY x.id`,
      ).map((x) => ({
        ...x,
        what: x.dir === 'in' ? 'Received' : 'Paid out',
        doc: doc('payments', x.id),
      })),
      (x) => [x.pid, x.dir, x.day, x.amount].join('|'),
    ),
    ...twice(
      all(
        `SELECT x.id, ${day}, ${who}, x.category AS party, x.amount, x.note FROM expenses x
          WHERE ${live('expenses')} AND ${when} AND x.amount >= 1000 ORDER BY x.id`,
      ).map((x) => ({ ...x, what: 'Expense', doc: doc('expenses', x.id) })),
      (x) => [x.party, x.day, x.amount, ownWords(x.note).toLowerCase()].join('|'),
    ),
  ]
    .map((g) => ({ ...g[0], times: g.length, docs: g.map((x) => x.doc), extra: g.length - 1 }))
    .sort((a, b) => b.amount * b.extra - a.amount * a.extra);

  // ---- customers and suppliers ----
  const ages = (side) =>
    reports
      .ageing(src, { side, business, asOf: to })
      .map(({ party_id, name, phone, balance, oldest, daysOldest, lastPaid, d90_plus }) => ({
        party_id,
        name,
        phone,
        balance,
        oldest,
        days: daysOldest,
        lastPaid,
        d90: d90_plus,
      }));

  return {
    lowDefault,
    stock: [...stock.values()].filter((p) => p.active || p.left || p.moves),
    corrections,
    lastCount,
    waiting,
    decided,
    mixed,
    expiry,
    transfers,
    cashDays,
    counts,
    reversed,
    returns,
    discounts,
    cheaper,
    belowCost,
    noCost,
    listPrices,
    doubles,
    owing: ages('ar'),
    owed: ages('ap'),
    overLimit: reports.overCreditLimit(src, business),
    limits: src
      .prepare('SELECT count(*) FROM parties WHERE business = ? AND credit_limit IS NOT NULL')
      .pluck()
      .get(business),
    today,
  };
}

// ---------- the branches of one business together ----------
/** parts: [{ branch, code, self, facts }]; rep = the report so far (for sales, profit, expenses).
 *  → { checks: [{ group, key, q, status, a, head, rows }], stock, counts }
 *  status: ok | look | act | info. A row's cell may be { no, src, table, id } = an entry to open. */
function ownerChecks(rep, business, parts) {
  const { cur, prev } = rep[business];
  const { from, to } = rep.cur;
  const now = parts[0]?.facts.today || to;
  const asOf = to < now ? to : now; // a period still running is judged up to today
  const several = parts.length > 1;
  const list = (k) => parts.flatMap((p) => p.facts[k].map((x) => ({ ...x, branch: p.branch })));
  const checks = [];
  /** cols: [[heading, x => cell], …]; a Branch column comes by itself when there are several */
  const add = (group, key, q, status, a, rows = [], cols = []) => {
    const all = several && rows[0]?.branch ? [['Branch', (x) => x.branch], ...cols] : cols;
    checks.push({
      group,
      key,
      q,
      status,
      a,
      head: rows.length ? all.map((c) => c[0]) : [],
      rows: rows.map((x) => all.map((c) => c[1](x) ?? '')),
    });
  };
  const change = (a, b) => (b && a >= 0 ? Math.round(((a - b) / Math.abs(b)) * 100) : null);
  const against = (a, b) => {
    const c = change(a, b);
    return c == null
      ? ''
      : c === 0
        ? ', the same as before'
        : `, ${Math.abs(c)}% ${c > 0 ? 'more' : 'less'} than before (${rs(b)})`;
  };
  const day = ['Date', (x) => x.day];
  const by = ['By', (x) => x.who || ''];
  const entry = ['Entry', (x) => x.doc];

  // ---- profit ----
  const s = cur.summary,
    ps = prev.summary;
  add(
    'Profit',
    'sales',
    'Are sales going up?',
    !s.revenue && !ps.revenue ? 'info' : change(s.revenue, ps.revenue) <= -10 ? 'look' : 'ok',
    `${rs(s.revenue)} sold${against(s.revenue, ps.revenue)}.`,
  );
  add(
    'Profit',
    'profit',
    'Did the business make a profit?',
    s.netProfit < 0
      ? 'act'
      : !s.revenue
        ? 'info'
        : s.netProfit < ps.netProfit * 0.8
          ? 'look'
          : 'ok',
    `${s.netProfit < 0 ? 'Loss of' : 'Profit of'} ${rs(s.netProfit)}${ps.netProfit > 0 && s.netProfit > 0 ? against(s.netProfit, ps.netProfit) : ''}.`,
  );
  const noCost = list('noCost');
  const unbought = list('stock').filter((p) => p.left < -1e-6 && p.by.sale > 0).length;
  const doubt = [
    noCost.length &&
      `${many(noCost.length, 'product')} sold with no purchase price, so ${rs(total(noCost, (x) => x.amount))} counts as pure profit`,
    unbought &&
      `${many(unbought, 'product')} sold without the purchase being entered, so the cost may be wrong`,
  ].filter(Boolean);
  add(
    'Profit',
    'nocost',
    'Can I trust the profit figure?',
    doubt.length ? 'act' : 'ok',
    doubt.length ? `Not fully: ${doubt.join('; ')}.` : 'Yes, everything sold has a purchase price.',
    noCost,
    [
      ['Product', (x) => x.product],
      ['Unit', (x) => x.unit || ''],
      ['Quantity', (x) => x.qty],
      ['Sold for', (x) => x.amount],
    ],
  );
  const heads = [...new Set([...Object.keys(s.expenseByCat), ...Object.keys(ps.expenseByCat)])]
    .map((name) => ({ name, now: s.expenseByCat[name] || 0, was: ps.expenseByCat[name] || 0 }))
    .sort((a, b) => b.now - a.now);
  const jumped = heads.filter((h) => h.now - h.was >= 5000 && h.now > h.was * 1.25);
  add(
    'Profit',
    'expenses',
    'Which expenses jumped?',
    jumped.length ? 'look' : 'ok',
    jumped.length
      ? `${jumped
          .slice(0, 3)
          .map((h) => `${h.name} ${rs(h.now)} (was ${rs(h.was)})`)
          .join('; ')}${jumped.length > 3 ? `; and ${jumped.length - 3} more` : ''}.`
      : s.expenses < 0
        ? 'None. More was taken back from older expenses than was spent.'
        : `None. Expenses are ${rs(s.expenses)}${against(s.expenses, ps.expenses)}.`,
    heads,
    [
      ['Expense', (x) => x.name],
      ['This period', (x) => x.now],
      ['Before', (x) => x.was],
      ['Change', (x) => r2(x.now - x.was)],
    ],
  );

  // ---- cash ----
  const uncounted = parts.flatMap((p) => {
    const counted = new Set(p.facts.counts.map((c) => c.day));
    return p.facts.cashDays
      .filter((d) => !counted.has(d.day) && d.day < now)
      .map((d) => ({ ...d, branch: p.branch }));
  });
  const cashDays = list('cashDays').filter((d) => d.day < now).length;
  add(
    'Cash',
    'cashcount',
    'Was the cash counted every day?',
    !cashDays ? 'info' : uncounted.length ? 'act' : 'ok',
    !cashDays
      ? 'No cash came in or went out.'
      : uncounted.length
        ? `No. ${many(uncounted.length, 'day')} of ${cashDays} with cash were not counted.`
        : `Yes, all ${many(cashDays, 'day')}.`,
    uncounted.reverse(),
    [day, ['Cash in', (x) => x.cashIn], ['Cash out', (x) => x.cashOut]],
  );
  const counts = list('counts');
  const off = counts.filter((c) => Math.abs(c.diff) >= 1);
  const short = total(
    off.filter((c) => c.diff < 0),
    (c) => -c.diff,
  );
  const over = total(
    off.filter((c) => c.diff > 0),
    (c) => c.diff,
  );
  add(
    'Cash',
    'cashdiff',
    'Did the counted money match the books?',
    !counts.length ? 'info' : short ? 'act' : over ? 'look' : 'ok',
    !counts.length
      ? 'Not known: no money was counted.'
      : off.length
        ? [short && `${rs(short)} short`, over && `${rs(over)} too much`]
            .filter(Boolean)
            .join(' and ') + ` in ${many(off.length, 'count')}.`
        : `Yes, in all ${many(counts.length, 'count')}.`,
    off,
    [
      day,
      ['Method', (x) => x.method],
      ['Should be', (x) => x.expected],
      ['Counted', (x) => x.counted],
      ['Difference', (x) => x.diff],
      by,
      ['Note', (x) => x.note || ''],
    ],
  );

  // ---- stock ----
  const stock = list('stock');
  const found = list('corrections').filter((c) => c.count);
  const missing = total(
    found.filter((c) => c.diff < 0),
    (c) => -c.worth,
  );
  const extra = total(
    found.filter((c) => c.diff > 0),
    (c) => c.worth,
  );
  const countCols = [
    ['Date', (x) => `${x.day} ${x.time}`],
    ['Product', (x) => x.product],
    ['Unit', (x) => x.unit || ''],
    ['In the books', (x) => x.books ?? ''],
    ['Counted', (x) => x.counted ?? ''],
    ['Difference', (x) => x.diff],
    ['Worth (Rs)', (x) => x.worth],
    by,
    [
      'Reason',
      (x) =>
        x.note.replace(/^physical count:?\s*/i, '').replace(/\s*\(counted [\d.]+\)$/, '') ||
        'Physical count',
    ],
    entry,
  ];
  add(
    'Stock',
    'countdiff',
    'What did the stock count find?',
    !found.length ? 'info' : missing ? 'act' : 'look',
    found.length
      ? `${many(found.length, 'difference')}: ${rs(missing)} missing, ${rs(extra)} more than in the books.`
      : 'No differences were saved in this period.',
    found,
    countCols,
  );
  const stale = parts
    .filter((p) => p.facts.stock.some((x) => x.moves))
    .map((p) => ({ branch: p.branch, last: p.facts.lastCount }))
    .filter((x) => !x.last || daysBetween(x.last, asOf) > COUNT_DAYS);
  add(
    'Stock',
    'counted',
    'Was the shelf counted lately?',
    stale.length ? 'look' : 'ok',
    stale.length
      ? several
        ? `Not in ${stale.map((x) => x.branch).join(', ')} (no count saved for ${COUNT_DAYS} days).`
        : stale[0].last
          ? `Last count with a difference: ${daysBetween(stale[0].last, asOf)} days ago.`
          : 'No count was ever saved with a difference.'
      : `Yes, in the last ${COUNT_DAYS} days.`,
  );
  const lost = list('corrections').filter((c) => !c.count);
  add(
    'Stock',
    'lost',
    'What was damaged, expired or lost?',
    lost.length ? 'look' : 'ok',
    lost.length
      ? `${many(lost.length, 'entry', 'entries')} worth ${rs(total(lost, (c) => c.worth))}.`
      : 'Nothing was written off.',
    lost,
    countCols.filter((c) => !['In the books', 'Counted'].includes(c[0])),
  );
  const levels = [
    ['Product', (x) => x.name],
    ['Unit', (x) => x.unit || ''],
    ['Left', (x) => x.left],
    ['Last sold', (x) => x.lastSold || ''],
  ];
  const below = stock.filter((p) => p.left < -1e-6).sort((a, b) => a.left - b.left);
  add(
    'Stock',
    'below',
    'Was more sold than we had?',
    below.length ? 'act' : 'ok',
    below.length
      ? `${many(below.length, 'product')} below zero: the purchase was not entered, or the count is wrong.`
      : 'No product is below zero.',
    below,
    levels,
  );
  const recent = minusDays(asOf, SLOW_DAYS);
  const lowAt = (p) => p.low_alert ?? parts.find((x) => x.branch === p.branch).facts.lowDefault;
  const low = stock
    .filter((p) => p.active && p.left > -1e-6 && p.left <= lowAt(p) && p.lastSold >= recent)
    .sort((a, b) => a.left - b.left);
  add(
    'Stock',
    'low',
    'What must be ordered soon?',
    low.length ? 'look' : below.length ? 'info' : 'ok',
    low.length
      ? `${many(low.length, 'product')} that sell are finished or running low.`
      : below.length
        ? 'Not known while products are below zero. Count the shelf first.'
        : 'Nothing that sells is running low.',
    low,
    levels,
  );
  const slow = stock
    .filter((p) => p.left > 1e-6 && (p.lastSold || p.firstSeen || '9999') < recent)
    .sort((a, b) => b.worth - a.worth);
  add(
    'Stock',
    'slow',
    'Where is money stuck in stock?',
    slow.length ? 'look' : below.length ? 'info' : 'ok',
    slow.length
      ? `${many(slow.length, 'product')} worth ${rs(total(slow, (p) => p.worth))} not sold for ${SLOW_DAYS} days.`
      : below.length
        ? 'Not known while products are below zero.'
        : `Everything in stock sold in the last ${SLOW_DAYS} days.`,
    slow,
    [...levels, ['Worth (Rs)', (x) => x.worth]],
  );
  const expiring = list('expiry')
    .filter((x) => x.expiry <= minusDays(asOf, -60))
    .sort((a, b) => a.expiry.localeCompare(b.expiry));
  if (list('expiry').length)
    add(
      'Stock',
      'expiry',
      'What is about to expire?',
      expiring.length ? 'act' : 'ok',
      expiring.length
        ? `${many(expiring.length, 'product')} expired or expiring within 60 days.`
        : 'Nothing within 60 days.',
      expiring,
      [
        ['Product', (x) => x.product],
        ['Expiry', (x) => x.expiry],
      ],
    );
  const waiting = list('waiting');
  add(
    'Stock',
    'waiting',
    'Which deliveries still need their purchase price?',
    waiting.length ? 'act' : 'ok',
    waiting.length
      ? `${many(waiting.length, 'delivery', 'deliveries')} in stock, but the supplier's bill is not entered: the cost is a guess and what you owe is missing.`
      : 'None: every delivery has its price.',
    waiting,
    [day, ['Supplier', (x) => x.supplier || ''], by, entry],
  );
  const decided = list('decided');
  const problem = (x) =>
    [
      x.status === 'rejected' ? `Taken out of stock: ${x.note || ''}` : x.note || '',
      x.alone ? 'Written down and priced by the same person' : '',
      !x.bill && !x.photo ? 'No bill number and no photo' : '',
    ]
      .filter(Boolean)
      .join('. ');
  const odd = decided.filter(problem);
  add(
    'Stock',
    'delivered',
    'Did what the cashier wrote down match what was added to the stock?',
    !decided.length ? 'info' : odd.length ? 'look' : 'ok',
    !decided.length
      ? 'Not known: no delivery of the cashier has its price yet.'
      : odd.length
        ? `${many(odd.length, 'delivery', 'deliveries')} of ${decided.length} to look at.`
        : `Yes, in all ${many(decided.length, 'delivery', 'deliveries')}.`,
    odd,
    [
      day,
      ['Supplier', (x) => x.supplier || ''],
      ['What happened', problem],
      by,
      ['Decided by', (x) => x.decider || ''],
      entry,
    ],
  );
  const mixed = list('mixed');
  add(
    'Stock',
    'mixedunits',
    'Which items can never have a correct stock?',
    mixed.length ? 'act' : 'ok',
    mixed.length
      ? `${many(mixed.length, 'item')} counted in pieces, but one piece is sometimes a small loose amount and sometimes a full bag. Set the unit to KG, or make one product per size.`
      : 'None: one piece is always about the same thing.',
    mixed,
    [
      ['Product', (x) => x.product],
      ['Unit', (x) => x.unit],
      ['Times sold', (x) => x.n],
      ['Cheapest piece (Rs)', (x) => x.low],
      ['Dearest piece (Rs)', (x) => x.high],
      ['List price (Rs)', (x) => x.list],
    ],
  );
  // Sent by one branch: has the other one opened it? Known only when both branches' books are here.
  const moved = list('transfers');
  const received = new Set(moved.filter((t) => t.direction === 'in').map((t) => t.no));
  const here = new Set(parts.map((p) => p.code));
  const onTheWay = moved.filter(
    (t) => t.direction === 'out' && here.has(t.toCode) && !received.has(t.no),
  );
  if (moved.length)
    add(
      'Stock',
      'transfers',
      'Did stock sent to a branch arrive?',
      onTheWay.length ? 'act' : 'ok',
      onTheWay.length
        ? `${many(onTheWay.length, 'transfer')} not received by the other branch.`
        : 'Yes, as far as the branches here have reported.',
      onTheWay,
      [day, ['Transfer', (x) => x.no], ['To', (x) => x.branch || ''], ['Items', (x) => x.items]],
    );

  // ---- prices ----
  const belowCost = list('belowCost');
  add(
    'Prices',
    'belowcost',
    'Was anything sold below its cost?',
    belowCost.length ? 'act' : 'ok',
    belowCost.length
      ? `${many(belowCost.length, 'line')}, ${rs(total(belowCost, (x) => x.lost))} lost.`
      : 'No.',
    belowCost,
    [
      day,
      ['Product', (x) => x.product],
      ['Quantity', (x) => x.qty],
      ['Price', (x) => x.price],
      ['Cost', (x) => x.cost],
      ['Lost', (x) => x.lost],
      by,
      entry,
    ],
  );
  const discounts = list('discounts');
  add(
    'Prices',
    'discounts',
    'How much discount was given?',
    discounts.length ? 'look' : 'ok',
    discounts.length
      ? `${rs(total(discounts, (x) => x.off))} in ${many(discounts.length, 'entry', 'entries')}.`
      : 'None.',
    discounts,
    [
      day,
      ['On', (x) => x.on],
      ['Customer', (x) => x.customer || 'Walk-in'],
      ['Discount', (x) => x.off],
      ['Paid / bill total', (x) => x.total],
      by,
      entry,
    ],
  );
  const cheaper = list('cheaper');
  add(
    'Prices',
    'cheaper',
    'Did the counter sell below the price list?',
    cheaper.length ? 'look' : 'ok',
    cheaper.length ? `${many(cheaper.length, 'line')} below the list price.` : 'No.',
    cheaper,
    [
      day,
      ['Product', (x) => x.product],
      ['Quantity', (x) => x.qty],
      ['List price', (x) => x.list],
      ['Sold at', (x) => x.price],
      ['Reason given', (x) => x.reason || ''],
      by,
      entry,
    ],
  );
  const listPrices = list('listPrices');
  add(
    'Prices',
    'pricelist',
    'Who changed the price list?',
    listPrices.length ? 'look' : 'ok',
    listPrices.length ? `${many(listPrices.length, 'price')} changed.` : 'Nobody.',
    listPrices,
    [
      ['Date', (x) => x.at.slice(0, 16)],
      ['Product', (x) => x.product],
      ['Before', (x) => Number(x.old) || 0],
      ['Now', (x) => Number(x.new) || 0],
      by,
    ],
  );

  // ---- customers ----
  const owing = list('owing').filter((x) => x.balance > 0.5);
  const old = owing.filter((x) => x.days > 60).sort((a, b) => b.balance - a.balance);
  const debt = [
    ['Customer', (x) => x.name],
    ['Owes', (x) => x.balance],
    ['Unpaid since', (x) => x.oldest || ''],
    ['Days', (x) => x.days],
    ['Last paid', (x) => x.lastPaid || 'never'],
    ['Phone', (x) => x.phone],
  ];
  const owes = total(owing, (x) => x.balance);
  add(
    'Customers',
    'owing',
    'How much do customers owe?',
    owes > prev.bs.receivables * 1.1 + 1000 ? 'look' : 'ok',
    `${rs(owes)} by ${many(owing.length, 'customer')}${against(owes, prev.bs.receivables)}.`,
    [...owing].sort((a, b) => b.balance - a.balance),
    debt,
  );
  add(
    'Customers',
    'overdue',
    'Who has not paid for more than 60 days?',
    old.length ? 'act' : 'ok',
    old.length
      ? `${many(old.length, 'customer')} owing ${rs(total(old, (x) => x.balance))}.`
      : 'Nobody.',
    old,
    debt,
  );
  const overLimit = list('overLimit');
  const limits = parts.reduce((n, p) => n + p.facts.limits, 0);
  add(
    'Customers',
    'limits',
    'Is anyone over their credit limit?',
    overLimit.length ? 'act' : !limits && owing.length ? 'look' : 'ok',
    overLimit.length
      ? `${many(overLimit.length, 'customer')}, ${rs(total(overLimit, (x) => x.over))} over.`
      : !limits && owing.length
        ? 'Not known: no customer has a credit limit yet.'
        : 'Nobody.',
    overLimit,
    [
      ['Customer', (x) => x.customer],
      ['Limit', (x) => x.limit],
      ['Owes', (x) => x.owes],
      ['Over by', (x) => x.over],
    ],
  );
  const reachable = (phone) => {
    const d = String(phone || '').replace(/\D/g, '');
    return /^(0|92)?3\d{9}$/.test(d) && !/^(\d)\1+$/.test(d.slice(-7));
  };
  const noPhone = owing.filter((x) => !reachable(x.phone)).sort((a, b) => b.balance - a.balance);
  add(
    'Customers',
    'phones',
    'Can we call everyone who owes?',
    noPhone.length ? 'look' : 'ok',
    noPhone.length
      ? `${many(noPhone.length, 'customer')} owing ${rs(total(noPhone, (x) => x.balance))} without a real mobile number.`
      : 'Yes, every one has a mobile number.',
    noPhone,
    debt,
  );
  const returns = list('returns');
  add(
    'Customers',
    'returns',
    'What did customers bring back?',
    returns.length ? 'look' : 'ok',
    returns.length
      ? `${many(returns.length, 'return')} worth ${rs(total(returns, (x) => x.total))}.`
      : 'Nothing.',
    returns,
    [
      day,
      ['Customer', (x) => x.customer || 'Walk-in'],
      ['Amount', (x) => x.total],
      ['Reason', (x) => x.note || ''],
      by,
      entry,
    ],
  );

  // ---- suppliers ----
  const owed = list('owed').filter((x) => x.balance > 0.5);
  const lateBills = owed.filter((x) => x.days > 30);
  const supplier = [['Supplier', (x) => x.name], ...debt.slice(1, 5)].map(([h, f]) => [
    h === 'Owes' ? 'We owe' : h,
    f,
  ]);
  add(
    'Suppliers',
    'weowe',
    'How much do we owe suppliers?',
    lateBills.length ? 'look' : 'ok',
    owed.length
      ? `${rs(total(owed, (x) => x.balance))} to ${many(owed.length, 'supplier')}${lateBills.length ? `; ${many(lateBills.length, 'bill')} older than 30 days` : ''}.`
      : 'Nothing.',
    owed,
    supplier,
  );
  const paidAhead = list('owed')
    .filter((x) => x.balance < -0.5)
    .sort((a, b) => a.balance - b.balance);
  add(
    'Suppliers',
    'paidahead',
    'Did we pay for goods that were never entered?',
    paidAhead.length ? 'act' : 'ok',
    paidAhead.length
      ? `${many(paidAhead.length, 'supplier')} got ${rs(total(paidAhead, (x) => x.balance))} more than the purchases entered from them.`
      : 'No.',
    paidAhead,
    [
      ['Supplier', (x) => x.name],
      ['Paid too much, or purchase missing', (x) => -x.balance],
      ['Last paid', (x) => x.lastPaid || ''],
    ],
  );

  // ---- entries ----
  const doubles = list('doubles');
  add(
    'Entries',
    'doubles',
    'Was anything entered twice?',
    doubles.length ? 'act' : 'ok',
    doubles.length
      ? `Maybe: ${many(doubles.length, 'pair')} on the same day with the same amount, ${rs(total(doubles, (x) => x.amount * x.extra))} in all.`
      : 'Nothing looks like it.',
    doubles,
    [
      day,
      ['What', (x) => x.what],
      ['Name', (x) => x.party || ''],
      ['Amount', (x) => x.amount],
      ['Times', (x) => x.times],
      ['First', (x) => x.docs[0]],
      ['Again', (x) => x.docs[1]],
      by,
    ],
  );
  const reversed = list('reversed');
  add(
    'Entries',
    'reversed',
    'Which entries were taken back?',
    reversed.length ? 'look' : 'ok',
    reversed.length
      ? `${many(reversed.length, 'entry', 'entries')} worth ${rs(total(reversed, (x) => x.amount))}.`
      : 'None.',
    reversed,
    [
      day,
      ['What', (x) => x.what],
      ['Amount', (x) => x.amount],
      ['Made on', (x) => x.made || ''],
      ['Reason', (x) => x.note || ''],
      by,
      entry,
    ],
  );

  // ---- what came in and went out, product by product ----
  const moves = stock
    .filter((p) => Object.values(p.by).some((v) => v))
    .map((p) => {
      const sum = (kinds, o) => kinds.reduce((t, [k]) => t + (o[k] || 0), 0);
      return {
        branch: p.branch,
        code: p.code,
        name: p.name,
        unit: p.unit,
        start: p.start,
        by: p.by,
        in: r3(sum(STOCK_IN, p.by)),
        out: r3(sum(STOCK_OUT, p.by)),
        left: p.left,
        worth: Math.round(p.worth),
      };
    })
    .sort((a, b) => b.out - a.out);
  const value = {};
  for (const p of stock)
    for (const [k, v] of Object.entries(p.value)) value[k] = r2((value[k] || 0) + v);
  const order = { act: 0, look: 1, ok: 2, info: 3 };
  return {
    from,
    asOf,
    summary: Object.fromEntries(
      Object.keys(order).map((k) => [k, checks.filter((c) => c.status === k).length]),
    ),
    checks,
    stock: {
      several,
      rows: moves,
      value,
      worth: total(stock, (p) => p.worth),
    },
  };
}

module.exports = { factsOf, ownerChecks, STOCK_IN, STOCK_OUT, KIND };
