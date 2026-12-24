// Customers and suppliers between two dates (owner, 2026-12-23): who took how much on credit, what
// they paid and what is left, and each account's own ledger with the items on every bill, for this PC
// and every branch copy the person may see. Read only; admin only (a supplier's bills show the cost).
//
// The figures are those of the Ledger button (src/db/fullledger.js), so the list, the ledgers and the
// statement always agree: opening + taken - paid = balance.

const branches = require('../db/branches');
const { localNow } = branches;
const { fullLedger } = require('../db/fullledger');
const { slabsOf } = require('../db/slabs');
const { partiesOf } = require('../db/balances');
const { creditCustomersAll } = require('../db/creditcustomers');
const rpFormat = require('./rpformat');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');

/** Opening, taken, paid and balance of one ledger. A reversal takes away what it cancels. */
function figures(L) {
  const rows = L.history && !L.history.chained ? L.rows.filter((r) => !r.old) : L.rows;
  const counted = rows.filter((r) => !r.marker && !r.carried && r.refTable !== 'opening_entries');
  const net = (plus, minus) =>
    round2(counted.reduce((a, r) => a + (r.reversal ? -(r[minus] || 0) : r[plus] || 0), 0));
  const taken = net('increase', 'decrease'),
    paid = net('decrease', 'increase');
  const closing = round2(L.balance);
  // a bill or payment that was reversed is neither counted nor the last one
  const undone = new Set(counted.map((r) => r.reverses).filter(Boolean));
  const live = counted.filter((r) => !r.reversal && !undone.has(r.ledgerId));
  const last = (k) => {
    const hit = live.filter((r) => r[k] > 0).pop();
    return hit ? hit.datetime.slice(0, 10) : '';
  };
  return {
    opening: round2(closing - taken + paid),
    taken,
    paid,
    closing,
    bills: live.filter((r) => r.increase > 0).length,
    lastBill: last('increase'),
    lastPaid: last('decrease'),
  };
}

const hasEntries = (db, id) =>
  !!db.prepare('SELECT 1 FROM ledger WHERE party_id = ? LIMIT 1').get(id);
/** Runs fn(source, party, ledger) for every account asked for, branch by branch. */
function eachLedger(db, dir, opts, fn) {
  const { side = 'ar', business, historyPath, only, slabs = false } = opts;
  const from = isDay(opts.from) ? opts.from : undefined,
    to = isDay(opts.to) ? opts.to : undefined;
  const wanted = only && new Set(only.map((x) => `${x.src}:${Number(x.id)}`));
  return branches.withSources(db, dir, (sources) =>
    sources.flatMap((s) =>
      partiesOf(s.db, side, business)
        .filter((p) =>
          wanted ? wanted.has(`${s.info.code}:${p.id}`) : !s.kept || hasEntries(s.db, p.id),
        )
        .map((p) =>
          fn(
            s,
            p,
            fullLedger(s.db, p.id, {
              from,
              to,
              suppliers: true,
              slabs,
              historyPath: s.self ? historyPath : null,
            }),
          ),
        ),
    ),
  );
}

/** Bills paid at once: they leave no mark on the account, so the statement lists them in between
    with the balance unchanged. */
function paidAtOnce(db, p, opts) {
  const list = [
    ['sales', 'customer_id', 'total'],
    ['opd', 'customer_id', 'amount'],
    ['purchases', 'supplier_id', 'total'],
  ].flatMap(([table, key, total]) =>
    db
      .prepare(
        `SELECT '${table}' AS refTable, x.id AS refId, x.datetime, x.note, x.${total} AS total, x.payment_method AS method
          FROM ${table} x WHERE x.${key} = ? AND x.${total} > 0 AND x.paid >= x.${total} AND x.reversed_of IS NULL
            AND NOT EXISTS (SELECT 1 FROM ${table} y WHERE y.reversed_of = x.id)
            AND substr(x.datetime, 1, 10) BETWEEN ? AND ?`,
      )
      .all(p.id, isDay(opts.from) ? opts.from : '0000', isDay(opts.to) ? opts.to : '9999'),
  );
  return list.map((r) => ({ ...r, increase: 0, decrease: 0, atOnce: r.total }));
}
/** The rows of the statement: the ledger's own and, when asked for, the bills paid at once. */
function statementRows(db, p, L, opts) {
  if (!opts.paid) return L.rows;
  const rows = [...L.rows];
  for (const r of paidAtOnce(db, p, opts)) {
    let at = rows.length;
    while (at && rows[at - 1].datetime > r.datetime) at--;
    rows.splice(at, 0, { ...r, balance: at ? rows[at - 1].balance : L.broughtForward });
  }
  return rows;
}

/** Every account with its figures; rows: true adds every entry with its items. */
function accountLedgers(db, dir, opts = {}) {
  return eachLedger(db, dir, opts, (s, p, L) => ({
    src: s.info.code,
    srcName: s.info.name,
    self: !!s.self,
    id: p.id,
    name: p.name,
    phone: p.phone || '',
    farm: p.farm_name || '',
    address: p.address || '',
    active: !!p.active,
    ...figures(L),
    entries: opts.rows
      ? statementRows(s.db, p, L, opts).map((r) => ({
          date: r.datetime.slice(0, 10),
          time: r.datetime.slice(11, 16),
          ...rpFormat.voucherOf(s.db, r, p.name, { costs: true }),
          up: round2(r.increase),
          down: round2(r.decrease),
          balance: round2(r.balance),
          reversal: !!r.reversal,
          kind: r.refTable,
          note: r.note || '',
          atOnce: r.atOnce ? { total: r.atOnce, method: r.method } : undefined,
        }))
      : undefined,
  }));
}

/** The ledgers as one printed document: every account starts on its own page. */
function accountLedgersHtml(db, dir, opts = {}) {
  const pages = eachLedger(db, dir, { ...opts, slabs: true }, (s, p, L) =>
    rpFormat.ledgerPage(s.db, L, { from: opts.from, to: opts.to, costs: true, place: s.info.name }),
  );
  if (!pages.length) throw new Error('No account to print');
  if (opts.credit) {
    // the list of these customers goes in front of their ledgers
    const wanted = opts.only && new Set(opts.only.map((x) => `${x.src}:${Number(x.id)}`));
    const spec = { business: opts.business, asOf: opts.to };
    const rows = creditCustomersAll(db, dir, spec).filter(
      (x) => !wanted || wanted.has(`${x.src}:${x.id}`),
    );
    pages.unshift(rpFormat.creditPage(rows, spec));
  }
  return rpFormat.ledgerBook(pages, opts.business);
}

const sameName = (n) =>
  String(n || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
/**
 * One statement for an account that also stands in another branch's books (owner, 2026-12-23: the
 * counter showed 0 for a customer who owed Satellite Town). Its entries there and here, by date, with
 * one running balance; each row carries its wording and items, as its number means another bill here.
 * null = no other branch has entries for it: this PC's own ledger is the whole statement.
 */
function wholeLedger(db, dir, id, { from, to, costs, historyPath, suppliers } = {}) {
  const p = db.prepare('SELECT * FROM parties WHERE id = ?').get(id);
  if (!p) return null;
  const side = p.type === 'supplier' ? 'ap' : 'ar';
  const until = isDay(to) ? to : undefined;
  return branches.withSources(db, dir, (sources) => {
    const parts = sources.flatMap((s) =>
      partiesOf(s.db, side, p.business)
        .filter((x) =>
          s.self
            ? x.id === p.id
            : sameName(x.name) === sameName(p.name) && (x.type === 'supplier') === (side === 'ap'),
        )
        .map((x) => ({
          s,
          L: fullLedger(s.db, x.id, {
            to: until,
            suppliers,
            slabs: false,
            historyPath: s.self ? historyPath : null,
          }),
        })),
    );
    if (!parts.some((x) => !x.s.self && x.L.rows.length)) return null;
    const own = parts.find((x) => x.s.self);
    // an old ledger that was never brought into these books keeps its own balance: not joined
    if (own?.L.history && !own.L.history.chained) return null;
    const all = parts
      .flatMap(({ s, L }) =>
        L.rows.map((r) => {
          const written = rpFormat.voucherOf(s.db, r, L.party.name, { costs });
          return {
            ...r,
            ledgerId: r.ledgerId && `${s.info.code}:${r.ledgerId}`,
            reverses: r.reverses && `${s.info.code}:${r.reverses}`,
            written,
            ...(s.self ? {} : { away: true, goods: written.goods || [] }),
          };
        }),
      )
      .sort((x, y) => (x.datetime < y.datetime ? -1 : x.datetime > y.datetime ? 1 : 0));
    let balance = 0,
      broughtForward = 0;
    const rows = [];
    for (const r of all) {
      balance = round2(balance + (r.increase || 0) - (r.decrease || 0));
      if (isDay(from) && r.datetime.slice(0, 10) < from) broughtForward = balance;
      else rows.push({ ...r, balance });
    }
    return {
      ...own.L,
      broughtForward,
      rows,
      balance,
      places: parts
        .filter((x) => x.L.rows.length)
        .map((x) => ({ name: x.s.info.name, self: !!x.s.self, balance: round2(x.L.balance) })),
      slabs: slabsOf(all, until || localNow().slice(0, 10)),
    };
  });
}

module.exports = { accountLedgers, accountLedgersHtml, wholeLedger };
