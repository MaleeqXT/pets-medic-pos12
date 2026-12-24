// Products across branches (owner 2026-12-10): for a period, usually a month, every product of the
// business in this PC's books plus the newest file of every other branch, side by side:
// what each branch sold (bills + OPD medicines, returns and reversals netted), the stock it holds
// at the end of the period and when it last sold. Read-only. Each PC keeps its own product list,
// so a product is matched by its code (or, without a code, its name).
//
// Classes (by sales value in the period, all branches together):
//   high  the items that make the first 80% of sales value (the high runners)
//   low   sold, but in the last 5% of sales value (the low runners)
//   mid   the rest
// Lists: notSold (in stock somewhere, nothing sold anywhere in the period), stopped (sold in the
// period before, nothing now), falling (down 40% or more), and stuck (in stock at a branch that
// sold none of it while another branch sold it: a transfer may help).
const branchesDb = require('./branches');

const HIGH_SHARE = 0.8;
const LOW_SHARE = 0.05;
const FALL = 0.4;

const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
const end = (d) => `${d} 23:59:59.999`;
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const r3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const keyOf = (p) =>
  p.code && String(p.code).trim()
    ? 'c:' + String(p.code).trim().toLowerCase()
    : 'n:' + String(p.name).trim().toLowerCase();

// One branch's figures per product.
function branchFigures(src, branchId, { from, to, prev, business }) {
  const products = src
    .prepare(
      `SELECT id, code, name, unit, company, category, cost, sale_price, is_service, active
       FROM products WHERE business = ?`,
    )
    .all(business);
  const sold = (a, b) => {
    const m = new Map();
    const rows = src
      .prepare(
        `SELECT product_id, sum(qty) qty, sum(amount) amount, sum(cost) cost FROM (
          SELECT l.product_id, l.qty, l.line_total amount, l.qty * coalesce(l.cost_at_sale, 0) cost
            FROM sale_lines l JOIN sales x ON x.id = l.sale_id
            WHERE x.business = @business AND x.datetime BETWEEN @a AND @b
          UNION ALL
          SELECT l.product_id, l.qty, l.line_total, l.qty * coalesce(l.cost_at_sale, 0)
            FROM opd_lines l JOIN opd x ON x.id = l.opd_id
            WHERE x.business = @business AND x.datetime BETWEEN @a AND @b
          UNION ALL
          SELECT l.product_id, -l.qty, -l.line_total, -l.qty * coalesce(l.cost_at_sale, 0)
            FROM sale_return_lines l JOIN sale_returns x ON x.id = l.return_id
            WHERE x.business = @business AND x.datetime BETWEEN @a AND @b
        ) GROUP BY product_id`,
      )
      .all({ business, a, b: end(b) });
    for (const r of rows) m.set(r.product_id, r);
    return m;
  };
  const now = sold(from, to);
  const before = sold(prev.from, prev.to);
  const stock = new Map(
    src
      .prepare(
        `SELECT product_id, sum(qty_delta) q, sum(qty_delta * coalesce(cost, 0)) v FROM stock_moves
         WHERE branch_id = ? AND datetime <= ? GROUP BY product_id`,
      )
      .all(branchId, end(to))
      .map((r) => [r.product_id, r]),
  );
  const last = new Map(
    src
      .prepare(
        `SELECT product_id, max(d) d FROM (
          SELECT l.product_id, substr(x.datetime, 1, 10) d FROM sale_lines l JOIN sales x ON x.id = l.sale_id
            WHERE x.business = @business AND x.datetime <= @b AND x.reversed_of IS NULL AND l.qty > 0
              AND NOT EXISTS (SELECT 1 FROM sales r WHERE r.reversed_of = x.id)
          UNION ALL
          SELECT l.product_id, substr(x.datetime, 1, 10) FROM opd_lines l JOIN opd x ON x.id = l.opd_id
            WHERE x.business = @business AND x.datetime <= @b AND x.reversed_of IS NULL AND l.qty > 0
              AND NOT EXISTS (SELECT 1 FROM opd r WHERE r.reversed_of = x.id)
        ) GROUP BY product_id`,
      )
      .all({ business, b: end(to) })
      .map((r) => [r.product_id, r.d]),
  );
  return products.map((p) => {
    const n = now.get(p.id) || {};
    const b = before.get(p.id) || {};
    const st = stock.get(p.id) || {};
    const q = p.is_service ? 0 : r3(st.q);
    return {
      key: keyOf(p),
      p,
      qty: r3(n.qty),
      amount: r2(n.amount),
      cost: r2(n.cost),
      prevQty: r3(b.qty),
      prevAmount: r2(b.amount),
      stock: q,
      // value as in the books (each move at the cost it went in or out at; negative stock shows
      // below zero, as in Stock value, so the figures tie with the books)
      stockValue: p.is_service ? 0 : r2(st.v),
      lastSold: last.get(p.id) || null,
    };
  });
}

function groupProducts(db, dir, { from, to, business = 'pets_medic', prev } = {}) {
  if (!isDay(from) || !isDay(to) || from > to) throw new Error('Choose the period');
  const before =
    prev && isDay(prev.from) && isDay(prev.to) ? prev : branchesDb.previousPeriod(from, to);
  return branchesDb.withSources(db, dir, (sources) => {
    const branches = [];
    const rows = new Map();
    for (const s of sources) {
      // Khosa Traders' own file never counts for The Pets Medic, and the other way round.
      if (!s.self && !s.kept && (s.info.code === 'KT') !== (business === 'khosa_traders')) continue;
      const code = s.info.code;
      branches.push({
        code,
        name: s.info.name,
        self: !!s.self,
        exported_at: s.info.exported_at,
        last_entry: s.info.last_entry,
      });
      for (const f of branchFigures(s.db, s.info.branch_id, { from, to, prev: before, business })) {
        let r = rows.get(f.key);
        if (!r) {
          r = {
            key: f.key,
            code: f.p.code || '',
            name: f.p.name,
            unit: f.p.unit || '',
            company: f.p.company || '',
            service: !!f.p.is_service,
            qty: 0,
            amount: 0,
            cost: 0,
            prevQty: 0,
            prevAmount: 0,
            stock: 0,
            stockValue: 0,
            lastSold: null,
            by: {},
          };
          rows.set(f.key, r);
        }
        if (s.self) r.name = f.p.name; // this PC's spelling wins
        r.by[code] = {
          qty: f.qty,
          amount: f.amount,
          stock: f.stock,
          stockValue: f.stockValue,
          lastSold: f.lastSold,
        };
        for (const k of ['qty', 'amount', 'cost', 'prevQty', 'prevAmount', 'stock', 'stockValue'])
          r[k] += f[k];
        if (f.lastSold && (!r.lastSold || f.lastSold > r.lastSold)) r.lastSold = f.lastSold;
      }
    }
    const all = [...rows.values()].map((r) => {
      for (const k of ['amount', 'cost', 'prevAmount', 'stockValue']) r[k] = r2(r[k]);
      for (const k of ['qty', 'prevQty', 'stock']) r[k] = r3(r[k]);
      r.margin = r.amount > 0 ? r2(((r.amount - r.cost) / r.amount) * 100) : null;
      r.change = r.prevAmount > 0 ? r2(((r.amount - r.prevAmount) / r.prevAmount) * 100) : null;
      return r;
    });

    // Classes by sales value
    const total = all.reduce((a, r) => a + Math.max(r.amount, 0), 0);
    const sold = all.filter((r) => r.amount > 0).sort((a, b) => b.amount - a.amount);
    let run = 0;
    sold.forEach((r, i) => {
      r.rank = i + 1;
      r.share = total ? r2((r.amount / total) * 100) : 0;
      const before = run;
      run += r.amount;
      r.class =
        before < HIGH_SHARE * total ? 'high' : before >= (1 - LOW_SHARE) * total ? 'low' : 'mid';
    });
    for (const r of all) if (!(r.amount > 0)) r.class = 'none';

    const goods = all.filter((r) => !r.service);
    const lists = {
      high: sold.filter((r) => r.class === 'high'),
      low: sold.filter((r) => r.class === 'low'),
      notSold: goods
        .filter((r) => !(r.amount > 0) && r.stock > 0)
        .sort((a, b) => b.stockValue - a.stockValue),
      stopped: all
        .filter((r) => r.prevAmount > 0 && !(r.amount > 0))
        .sort((a, b) => b.prevAmount - a.prevAmount),
      falling: sold
        .filter((r) => r.prevAmount > 0 && r.amount <= (1 - FALL) * r.prevAmount)
        .sort((a, b) => a.change - b.change),
      stuck: [],
    };
    for (const r of goods) {
      const selling = branches.filter((b) => r.by[b.code]?.qty > 0).map((b) => b.code);
      if (!selling.length) continue;
      for (const b of branches) {
        const x = r.by[b.code];
        if (x && x.stock > 0 && !(x.qty > 0))
          lists.stuck.push({
            key: r.key,
            name: r.name,
            unit: r.unit,
            at: b.code,
            atName: b.name,
            stock: x.stock,
            stockValue: x.stockValue,
            lastSold: x.lastSold,
            sellsAt: selling,
          });
      }
    }
    lists.stuck.sort((a, b) => b.stockValue - a.stockValue);
    return {
      from,
      to,
      prev: before,
      business,
      branches,
      rows: all.sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name)),
      lists,
      totals: {
        amount: r2(total),
        prevAmount: r2(all.reduce((a, r) => a + r.prevAmount, 0)),
        products: all.length,
        sold: sold.length,
        stockValue: r2(goods.reduce((a, r) => a + r.stockValue, 0)),
        notSoldValue: r2(lists.notSold.reduce((a, r) => a + r.stockValue, 0)),
      },
    };
  });
}

module.exports = { groupProducts, HIGH_SHARE, LOW_SHARE, FALL };
