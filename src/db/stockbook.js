// The stock part of every day and period report (owner, 2026-12-24): what the cashier wrote down as
// arrived, and everything else that changed the stock without a sale, each with the person's name,
// so nothing can come in or go out unseen. Sales are in the sales summary. Read only, no cost.

const branches = require('./branches');
const { docNumbers } = require('../docnumbers');
const { KIND } = require('./ownerchecks');

const hasTable = (db, t) =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const hasColumn = (db, t, col) =>
  !!db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name = ?').get(t, col);
const userOf = (id) => `(SELECT name FROM users WHERE id = ${id})`;

/** Deliveries written down in the period. */
function deliveries(db, P) {
  if (!hasTable(db, 'stock_receipts')) return [];
  const noOf = docNumbers(db);
  const packs = hasColumn(db, 'stock_receipt_lines', 'packs') ? 'l.packs, l.pack_size' : '0, 0';
  const lines = db.prepare(`SELECT p.name, p.unit, l.qty, l.expiry, ${packs}
    FROM stock_receipt_lines l JOIN products p ON p.id = l.product_id WHERE l.receipt_id = ? ORDER BY l.id`);
  return db
    .prepare(
      `SELECT x.*, ${userOf('x.user_id')} AS by, ${userOf('x.decided_by')} AS decidedBy,
        (SELECT name FROM parties WHERE id = x.supplier_id) AS supplier
      FROM stock_receipts x WHERE x.business = @business AND x.datetime BETWEEN @from AND @to
      ORDER BY x.datetime, x.id`,
    )
    .all(P)
    .map((x) => ({
      id: x.id,
      no: noOf('stock_receipts', x.id),
      date: x.datetime.slice(0, 10),
      time: x.datetime.slice(11, 16),
      by: x.by || '',
      supplier: x.supplier || x.supplier_name || '',
      billNo: x.bill_no || '',
      note: x.note || '',
      status: x.status,
      decidedBy: x.decidedBy || '',
      decidedNote: x.decided_note || '',
      lines: lines.all(x.id).map((l) => ({
        name: l.name,
        unit: l.unit,
        qty: l.qty,
        expiry: l.expiry || '',
        packs: l.packs || null,
        packSize: l.pack_size || null,
      })),
    }));
}

// Where a movement's own record keeps the other side: a supplier, a customer or a branch.
const PARTY = {
  stock_receipts: '(SELECT name FROM parties WHERE id = r.supplier_id)',
  purchases: '(SELECT name FROM parties WHERE id = r.supplier_id)',
  purchase_returns: '(SELECT name FROM parties WHERE id = r.supplier_id)',
  sale_returns: '(SELECT name FROM parties WHERE id = r.customer_id)',
  stock_transfers: '(SELECT name FROM branches WHERE id = r.other_branch_id)',
  adjustments: "''",
  opening_entries: "''",
};
/** Everything that changed the stock in the period, sales left out. qty: + came in, - went out. */
function movements(db, P) {
  const noOf = docNumbers(db);
  // A delivery of the cashier went into stock when it was written down (it is in the first list). Of
  // its purchase only what the owner changed counts here, or that it was taken out again.
  const came = hasTable(db, 'stock_receipts')
    ? db
        .prepare(
          `SELECT coalesce(sum(m.qty_delta), 0) FROM stock_moves m JOIN stock_receipts g ON g.id = m.ref_id
        WHERE m.ref_table = 'stock_receipts' AND m.reversed_of IS NULL AND g.purchase_id = ? AND m.product_id = ?`,
        )
        .pluck()
    : null;
  return Object.entries(PARTY)
    .filter(([t]) => hasTable(db, t))
    .flatMap(([t, party]) =>
      db
        .prepare(
          `SELECT m.id AS move, m.ref_id AS id, m.datetime, ${KIND} AS kind, m.qty_delta AS qty,
            m.reversed_of IS NOT NULL AS reversal, m.product_id, p.name, p.unit, ${party} AS party,
            ${userOf('r.user_id')} AS by, r.note
          FROM stock_moves m JOIN products p ON p.id = m.product_id JOIN ${t} r ON r.id = m.ref_id
          WHERE m.ref_table = '${t}' AND m.business = @business AND m.datetime BETWEEN @from AND @to
            ${t === 'stock_receipts' ? "AND m.reversed_of IS NOT NULL AND (r.status = 'rejected' OR NOT EXISTS (SELECT 1 FROM purchase_lines pl WHERE pl.purchase_id = r.purchase_id AND pl.product_id = m.product_id))" : ''}`,
        )
        .all(P)
        .map((x) => ({
          ...x,
          table: t,
          qty: t === 'purchases' && came ? x.qty - came.get(x.id, x.product_id) : x.qty,
        }))
        .filter((x) => Math.abs(x.qty) > 1e-9),
    )
    .sort((a, b) => a.datetime.localeCompare(b.datetime) || a.move - b.move)
    .map((x) => ({
      table: x.table,
      id: x.id,
      no: noOf(x.table, x.id),
      date: x.datetime.slice(0, 10),
      time: x.datetime.slice(11, 16),
      kind: x.kind,
      name: x.name,
      unit: x.unit,
      qty: Math.round(x.qty * 1000) / 1000,
      reversal: !!x.reversal,
      party: x.party || '',
      by: x.by || '',
      note: x.note || '',
    }));
}

/** One set of books, one business. → { noted: [delivery], moved: [movement] } */
function stockBook(db, { business, from, to }) {
  const P = { business, from, to: `${to} 23:59:59.999` };
  return { noted: deliveries(db, P), moved: movements(db, P) };
}

/** The same for every branch the person may see (or one); each row says its branch. */
function stockBookAll(db, dir, { business, from, to, branch }) {
  return branches.withSources(db, dir, (sources) => {
    const out = { noted: [], moved: [] };
    for (const s of sources.filter((x) => !branch || x.info.code === branch)) {
      const book = stockBook(s.db, { business, from, to });
      const at = (x) => ({ ...x, src: s.info.code, branch: s.info.name });
      out.noted.push(...book.noted.map(at));
      out.moved.push(...book.moved.map(at));
    }
    const when = (a, b) => (a.date + a.time).localeCompare(b.date + b.time);
    out.noted.sort(when);
    out.moved.sort(when);
    return out;
  });
}

module.exports = { stockBook, stockBookAll };
