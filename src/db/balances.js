// Customer and supplier balances on any date, and every statement at once (owner 2026-12-10:
// "all the customers of Khosa Traders and their balances … until October, November, December").
//
// Read-only. A balance comes from the same statement as the Ledger button (src/db/fullledger.js):
//   * on or after the cut-off: these books (the opening balance plus everything since);
//   * before the cut-off: customers from the old Retail Plus ledger (its running balance on that
//     day); suppliers have no figure, because Retail Plus kept only what was paid to them, not what
//     was owed, and these books start at the cut-off with no supplier balances.

const reports = require('./reports');
const master = require('./master');
const fullLedger = require('./fullledger');
const branches = require('./branches');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
const dmy = (d) => (isDay(d) ? d.split('-').reverse().join('/') : d);
const SIDES = { ar: ['customer', 'both'], ap: ['supplier', 'both'] };

function partiesOf(db, side, business) {
  const types = SIDES[side];
  if (!types) throw new Error('Customers or suppliers?');
  return db
    .prepare(
      `SELECT * FROM parties WHERE type IN (${types.map(() => '?').join(',')})
        AND (? IS NULL OR business = ?) ORDER BY name COLLATE NOCASE`,
    )
    .all(...types, business || null, business || null);
}
const isOpeningRow = (r) =>
  r.refTable === 'opening_entries' || /^Opening Balance/.test(r.ref || '');

/**
 * balancesAsOf(db, { side: 'ar'|'ap', business, asOf, historyPath })
 * → { asOf, cutoff, source: 'books'|'retailplus'|'none', message, rows, totals }
 * rows: every account of the side (zero and advance too), with contact details, the balance on
 * that day, ageing and days unpaid (these books only), last bill and last payment up to that day.
 */
function balancesAsOf(db, { side = 'ar', business, asOf, historyPath } = {}) {
  const day = isDay(asOf) ? asOf : new Date().toISOString().slice(0, 10);
  const cutoff = master.getCutoff(db) || null;
  const before = !!cutoff && day < cutoff;
  const source = !before ? 'books' : side === 'ar' ? 'retailplus' : 'none';
  if (source === 'none')
    return {
      asOf: day,
      cutoff,
      source,
      message: `No supplier balances before ${dmy(cutoff)}: these books start on that day, and Retail Plus kept only what was paid to suppliers, not what was owed.`,
      rows: [],
      totals: { owed: 0, advance: 0, net: 0, accounts: 0 },
    };
  const age = before
    ? new Map()
    : new Map(
        reports
          .ageing(db, { side, business: business || undefined, asOf: day })
          .map((a) => [a.party_id, a]),
      );
  const rows = partiesOf(db, side, business).map((p) => {
    const L = fullLedger.fullLedger(db, p.id, {
      to: day,
      historyPath,
      suppliers: true,
      slabs: false,
    });
    const old = L.rows.filter((r) => r.old && !r.marker);
    const balance = before
      ? round2(old.reduce((a, r) => a + r.increase - r.decrease, 0))
      : round2(L.balance);
    // last bill / last payment up to that day (Retail Plus rows count before the cut-off)
    const real = L.rows.filter((r) => !r.marker && !r.carried && !isOpeningRow(r) && !r.reversal);
    const lastOf = (k) => {
      const hit = real.filter((r) => r[k] > 0).pop();
      return hit ? hit.datetime.slice(0, 10) : '';
    };
    const a = age.get(p.id);
    return {
      party_id: p.id,
      name: p.name,
      business: p.business,
      phone: p.phone || '',
      whatsapp: p.whatsapp || '',
      farm: p.farm_name || '',
      address: p.address || '',
      credit_limit: p.credit_limit ?? null,
      active: !!p.active,
      balance,
      d0_30: a ? a.d0_30 : 0,
      d31_60: a ? a.d31_60 : 0,
      d61_90: a ? a.d61_90 : 0,
      d90_plus: a ? a.d90_plus : 0,
      // how long the oldest unpaid bill has been waiting; null = nothing owed
      days: a && a.oldest && balance > 0 ? Math.max(0, a.daysOldest) : null,
      lastBill: lastOf('increase'),
      lastPaid: lastOf('decrease'),
      fromRetailPlus: before && old.length > 0,
    };
  });
  const owed = round2(rows.filter((r) => r.balance > 0).reduce((s, r) => s + r.balance, 0));
  const advance = round2(-rows.filter((r) => r.balance < 0).reduce((s, r) => s + r.balance, 0));
  return {
    asOf: day,
    cutoff,
    source,
    message:
      source === 'retailplus'
        ? `Before ${dmy(cutoff)} the balances come from the old Retail Plus books (read-only).`
        : '',
    rows,
    totals: {
      owed,
      advance,
      net: round2(owed - advance),
      accounts: rows.filter((r) => Math.abs(r.balance) >= 0.005).length,
    },
  };
}

/**
 * allStatements(db, { side, business, from, to, historyPath })
 * → { from, to, parties: [{ party_id, name, broughtForward, rows, closing }] }
 * Every account's statement for the period, as the Ledger button shows it; accounts with
 * nothing in the period and a zero balance are left out.
 */
function allStatements(db, { side = 'ar', business, from, to, historyPath } = {}) {
  const f = isDay(from) ? from : undefined,
    t = isDay(to) ? to : undefined;
  const out = [];
  for (const p of partiesOf(db, side, business)) {
    const L = fullLedger.fullLedger(db, p.id, {
      from: f,
      to: t,
      historyPath,
      suppliers: true,
      slabs: false,
    });
    const rows = L.rows.map((r) => ({
      date: r.datetime.slice(0, 10),
      ref: r.ref,
      note: r.note || '', // Retail Plus rows already carry their items in the note
      increase: round2(r.increase),
      decrease: round2(r.decrease),
      balance: round2(r.balance),
      old: !!r.old,
      reversal: !!r.reversal,
      marker: !!r.marker,
    }));
    const closing = rows.length ? rows[rows.length - 1].balance : round2(L.broughtForward);
    if (!rows.length && Math.abs(L.broughtForward) < 0.005) continue;
    out.push({
      party_id: p.id,
      name: p.name,
      phone: p.phone || '',
      broughtForward: round2(L.broughtForward),
      rows,
      closing,
    });
  }
  return { from: f || '', to: t || '', parties: out };
}

// The same two for this PC and every branch copy the person may see (owner, 2026-12-23: the clinic's
// old credit customers did not show on another PC). Each row says whose books it is from.
const fromBranch = (s, opts) => ({ ...opts, historyPath: s.self ? opts.historyPath : null });
const tag = (s) => ({ src: s.info.code, srcName: s.info.name, self: !!s.self });
function everyBranch(db, dir, opts = {}) {
  return branches.withSources(db, dir, (sources) => {
    const all = sources.map((s) => {
      const R = balancesAsOf(s.db, fromBranch(s, opts));
      // another clinic in this PC's books: its own customers only, this PC's list is already there
      const rows = s.kept ? R.rows.filter((r) => r.balance || r.lastBill || r.lastPaid) : R.rows;
      return { ...R, rows: rows.map((r) => ({ ...r, ...tag(s) })) };
    });
    const used = all.filter((R) => R.rows.length);
    const main = used[0] || all[0] || balancesAsOf(db, opts);
    const sum = (k) => round2(used.reduce((a, R) => a + R.totals[k], 0));
    return {
      ...main,
      rows: used.flatMap((R) => R.rows).sort((a, b) => a.name.localeCompare(b.name)),
      totals: {
        owed: sum('owed'),
        advance: sum('advance'),
        net: sum('net'),
        accounts: sum('accounts'),
      },
    };
  });
}
function everyStatement(db, dir, opts = {}) {
  return branches.withSources(db, dir, (sources) => {
    const all = sources.map((s) => {
      const A = allStatements(s.db, fromBranch(s, opts));
      return { ...A, parties: A.parties.map((p) => ({ ...p, ...tag(s) })) };
    });
    return { ...(all[0] || { from: '', to: '' }), parties: all.flatMap((A) => A.parties) };
  });
}

module.exports = { balancesAsOf, allStatements, everyBranch, everyStatement, partiesOf };
