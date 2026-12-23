// Purchase history of one customer: what they bought, product by product and month by month,
// from the bills in these books AND the old bills in the Retail Plus history (read-only), joined.
// Nothing is posted; it only reads. Selling figures only (no cost).

const fs = require('node:fs');
const history = require('./history');
const master = require('./master');
const { docNumbers } = require('../docnumbers');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const clean = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** The lines of this customer's live bills (reversed bills left out) and returns (as minus lines). */
function appLines(db, partyId, from, to) {
  const span = { id: partyId, from: `${from} 00:00:00`, to: `${to} 23:59:59.999` };
  const noOf = docNumbers(db);
  const sold = db
    .prepare(
      `SELECT s.id AS bill, substr(s.datetime,1,10) AS date, s.payment_method AS method, s.is_credit,
        s.subtotal, s.total, p.code, p.name AS product, p.unit, l.qty, l.unit_price AS price, l.line_total,
        round(sum(l.line_total) OVER (PARTITION BY s.id ORDER BY l.id), 2) AS cumulative
      FROM sales s JOIN sale_lines l ON l.sale_id = s.id JOIN products p ON p.id = l.product_id
      WHERE s.customer_id = @id AND s.reversed_of IS NULL
        AND NOT EXISTS (SELECT 1 FROM sales r WHERE r.reversed_of = s.id AND r.datetime <= @to)
        AND s.datetime BETWEEN @from AND @to
      ORDER BY s.datetime, s.id, l.id`,
    )
    .all(span)
    .map((r) => ({
      source: 'app',
      kind: 'sale',
      table: 'sales',
      bill: r.bill,
      no: noOf('sales', r.bill),
      date: r.date,
      method: r.is_credit ? 'Credit' : r.method,
      taken_by: '',
      code: r.code || '',
      product: r.product,
      unit: r.unit || '',
      qty: r.qty,
      price: r.price,
      // the bill discount is shared over the lines, so the lines add up to what the bill came to
      amount:
        r.subtotal > 0
          ? round2(
              round2((r.cumulative * r.total) / r.subtotal) -
                round2((round2(r.cumulative - r.line_total) * r.total) / r.subtotal),
            )
          : round2(r.line_total),
    }));
  const back = db
    .prepare(
      `SELECT r.id AS bill, substr(r.datetime,1,10) AS date, r.refund_method AS method,
        p.code, p.name AS product, p.unit, l.qty, l.unit_price AS price, l.line_total
      FROM sale_returns r JOIN sales s ON s.id = r.sale_id
        JOIN sale_return_lines l ON l.return_id = r.id JOIN products p ON p.id = l.product_id
      WHERE s.customer_id = @id AND r.reversed_of IS NULL
        AND NOT EXISTS (SELECT 1 FROM sale_returns x WHERE x.reversed_of = r.id AND x.datetime <= @to)
        AND r.datetime BETWEEN @from AND @to
      ORDER BY r.datetime, r.id, l.id`,
    )
    .all(span)
    .map((r) => ({
      source: 'app',
      kind: 'return',
      table: 'sale_returns',
      bill: r.bill,
      no: noOf('sale_returns', r.bill),
      date: r.date,
      method: r.method,
      taken_by: '',
      code: r.code || '',
      product: r.product,
      unit: r.unit || '',
      qty: -r.qty,
      price: r.price,
      amount: -round2(r.line_total),
    }));
  return [...sold, ...back];
}

/** The same customer in Retail Plus, matched by name (there are no shared ids). */
function rpAccount(historyPath, party, rpId, kind = 'customer') {
  if (!historyPath || !fs.existsSync(historyPath)) return { loaded: false, candidates: [] };
  const word =
    clean(party.name)
      .split(' ')
      .sort((a, b) => b.length - a.length)[0] || party.name;
  const all = history.query(historyPath, 'parties', { kind });
  const pick = (r) => ({ id: String(r.id), name: String(r.name || '').trim() });
  if (rpId != null && rpId !== '') {
    const hit = all.find((r) => String(r.id) === String(rpId));
    if (hit) return { loaded: true, ...pick(hit), chosen: true, candidates: [] };
  }
  const exact = all.filter((r) => clean(r.name) === clean(party.name));
  if (exact.length === 1) return { loaded: true, ...pick(exact[0]), candidates: [] };
  const near = (exact.length ? exact : all.filter((r) => clean(r.name).includes(word))).slice(
    0,
    30,
  );
  return { loaded: true, candidates: near.map(pick) };
}

/**
 * purchases(db, historyPath, { party_id, from, to, rp_id? })
 * → { party, from, to, rp, lines, bills, products, months, totals }
 */
function purchases(db, historyPath, opts = {}) {
  const party = db
    .prepare('SELECT id, name, type, business, phone, farm_name FROM parties WHERE id = ?')
    .get(opts.party_id);
  if (!party) throw new Error('Choose a customer');
  const from = opts.from || '0000-01-01';
  const to = opts.to || '9999-12-31';

  const rp = rpAccount(historyPath, party, opts.rp_id);
  // the unit of an old line comes from the same product in these books (matched by name)
  const unitOf = new Map(
    db
      .prepare('SELECT name, unit FROM products WHERE business = ?')
      .all(party.business)
      .map((p) => [clean(p.name), p.unit || '']),
  );
  // after the cut-off date the bills are in these books: reading them here too would double them
  const cutoff = master.getCutoff(db);
  const oldTo = cutoff && cutoff < to ? cutoff : to;
  const old = rp.id
    ? history.query(historyPath, 'customerLines', { id: rp.id, from, to: oldTo }).map((r) => ({
        source: 'rp',
        kind: r.amount < 0 ? 'return' : 'sale',
        table: null,
        bill: r.bill,
        date: r.date,
        method: r.method,
        taken_by: clean(r.taken_by) === clean(rp.name) ? '' : r.taken_by,
        code: r.code || '',
        product: String(r.product || '').trim(),
        unit: unitOf.get(clean(r.product)) || '',
        qty: r.qty,
        price: r.price,
        amount: round2(r.amount),
      }))
    : [];
  const lines = [...old, ...appLines(db, party.id, from, to)].sort(
    (a, b) =>
      a.date.localeCompare(b.date) || (a.source === b.source ? 0 : a.source === 'rp' ? -1 : 1),
  );

  const bills = new Map();
  const products = new Map();
  const months = new Map();
  for (const l of lines) {
    const bk = `${l.source}:${l.kind}:${l.bill}`;
    if (!bills.has(bk))
      bills.set(bk, {
        source: l.source,
        kind: l.kind,
        table: l.table,
        bill: l.bill,
        no: l.no,
        date: l.date,
        method: l.method,
        taken_by: l.taken_by,
        items: 0,
        total: 0,
      });
    const b = bills.get(bk);
    b.items++;
    b.total = round2(b.total + l.amount);

    const pk = clean(l.product);
    if (!products.has(pk))
      products.set(pk, {
        product: l.product,
        code: l.code,
        unit: l.unit,
        qty: 0,
        amount: 0,
        bills: new Set(),
        first: l.date,
        last: l.date,
        lastPrice: null,
        byMonth: {},
      });
    const p = products.get(pk);
    if (l.source === 'app') {
      // the name, code and unit as they are in these books win over the Retail Plus spelling
      p.product = l.product;
      p.code = l.code || p.code;
      p.unit = l.unit || p.unit;
    }
    p.qty = round2(p.qty + l.qty);
    p.amount = round2(p.amount + l.amount);
    p.bills.add(bk);
    if (l.date > p.last) p.last = l.date;
    if (l.kind === 'sale' && l.price != null) p.lastPrice = l.price; // lines come oldest first
    const m = l.date.slice(0, 7);
    p.byMonth[m] = round2((p.byMonth[m] || 0) + l.amount);

    if (!months.has(m)) months.set(m, { month: m, bills: new Set(), amount: 0, old: 0, here: 0 });
    const mm = months.get(m);
    mm.bills.add(bk);
    mm.amount = round2(mm.amount + l.amount);
    if (l.source === 'rp') mm.old = round2(mm.old + l.amount);
    else mm.here = round2(mm.here + l.amount);
  }

  const billList = [...bills.values()];
  const sum = (src) =>
    round2(billList.filter((b) => !src || b.source === src).reduce((a, b) => a + b.total, 0));
  return {
    party,
    from: opts.from || '',
    to: opts.to || '',
    rp,
    lines,
    bills: billList.sort((a, b) => b.date.localeCompare(a.date)),
    products: [...products.values()]
      .map((p) => ({
        ...p,
        bills: p.bills.size,
        avgPrice: p.qty ? round2(p.amount / p.qty) : null,
      }))
      .sort((a, b) => b.amount - a.amount),
    months: [...months.values()]
      .map((m) => ({ ...m, bills: m.bills.size }))
      .sort((a, b) => a.month.localeCompare(b.month)),
    totals: {
      amount: sum(),
      old: sum('rp'),
      here: sum('app'),
      bills: billList.filter((b) => b.kind === 'sale').length,
      returns: billList.filter((b) => b.kind === 'return').length,
      products: products.size,
      first: lines.length ? lines[0].date : '',
      last: lines.length ? lines[lines.length - 1].date : '',
    },
  };
}

module.exports = { purchases, rpAccount };
