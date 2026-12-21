// The full ledger of a customer or supplier: every debit and credit Retail Plus held for the
// account (read-only history) followed by the entries in these books, as one statement.
//
// Retail Plus rows are only shown, never posted. Where the Retail Plus closing balance is the
// opening balance entered here (the usual case: the opening was taken from it), the balance runs
// straight through and the opening line adds nothing. Where it is not (suppliers: their Retail
// Plus ledger was not brought in as a balance), the old rows keep their own running balance and a
// marker line shows where these books start.

const fs = require('node:fs');
const path = require('node:path');
const reports = require('./reports');
const master = require('./master');
const historyDb = require('./history');
const { rpAccount } = require('./custhistory');
const { slabsOf } = require('./slabs');
const { localNow } = require('./branches');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** The history file sits beside the books. */
function historyPathOf(db) {
  return db.name && db.name !== ':memory:'
    ? path.join(path.dirname(db.name), 'retailplus_history.sqlite')
    : null;
}

const TYPE_NAME = {
  'sale invoice': 'Sale Invoice',
  'customer reciept': 'Customer Receipt',
  'customer receipt': 'Customer Receipt',
  'opening balance': 'Opening Balance',
  'purchase invoice': 'Purchase Invoice',
  'supplier payment': 'Supplier Payment',
};
const tidy = (s) =>
  String(s || '')
    .replace(/\s+/g, ' ')
    .replace(/\s+,/g, ',')
    .replace(/[\s,|]+$/g, '')
    .trim();
const plain = (n) => String(Math.round(Number(n) * 1000) / 1000);

/** "NAME ( 31.000@950.0000)" lines of a Retail Plus invoice → "NAME 31 × 950". */
function itemLines(text) {
  return (
    String(text || '')
      .split(/\r?\n/)
      // "| remark" is the invoice remark Retail Plus puts after the items
      .map((l) =>
        l
          .replace(/\|\s*$/, '')
          .replace(/^\s*\|\s*/, '')
          .trim(),
      )
      .filter(Boolean)
      .map((l) => {
        const m = l.match(/^(.*?)\(\s*(-?[\d.]+)\s*@\s*(-?[\d.]+)\s*\)\s*$/);
        return m ? `${tidy(m[1])} ${plain(m[2])} × ${plain(m[3])}` : tidy(l);
      })
      .filter(Boolean)
  );
}

/** Retail Plus's voucher wording, without repeating the voucher number already in the reference. */
function plainText(t) {
  let m;
  if ((m = t.match(/^Purchase Invoice # ?\S+ \| Supplier Bill #? ?(.*)$/i)))
    return m[1] ? 'Supplier bill ' + m[1] : '';
  if ((m = t.match(/^Customer Receipt Voucher # ?\S+ and Received By ?,? ?(.*)$/i))) return m[1];
  if ((m = t.match(/^Supplier Payment Voucher # ?\S+ ?,? ?(.*)$/i))) return m[1];
  if (/^Supplier Payment Against Purchase Invoice/i.test(t)) return 'Paid with the invoice';
  if (/^Cash Recieved Against Sale Invoice/i.test(t)) return 'Cash received against this invoice';
  return t;
}

/** One Retail Plus ledger row in the shape of a statement row (amount = dr − cr). */
function oldRow(r) {
  const type = TYPE_NAME[tidy(r.v_type).toLowerCase()] || tidy(r.v_type) || 'Entry';
  const detail = r.v_detail ?? r.v_det ?? '';
  const isItems = /@/.test(detail) || r.l_det;
  const lines = isItems ? itemLines(r.l_det || detail) : [];
  const text = isItems && !r.l_det ? '' : plainText(tidy(detail));
  const note = [type === 'Opening Balance' ? '' : text, lines.join('; ')]
    .filter(Boolean)
    .join(' · ');
  return {
    datetime: `${String(r.v_date || '').slice(0, 10)} 00:00:00`,
    ref: type + (r.v_id != null && r.v_id !== '' ? ` RP-${r.v_id}` : ' (Retail Plus)'),
    refTable: 'retailplus',
    refId: r.v_id ?? null,
    note,
    lines,
    reversal: false,
    old: true,
    amount: round2(Number(r.dr || 0) - Number(r.cr || 0)),
    user: '',
  };
}

/**
 * fullLedger(db, partyId, { from, to, historyPath?, old?, slabs? })
 * Same shape as reports.partyLedger, with the Retail Plus rows in front and `history` describing
 * them, and `slabs` (how old the closing balance is; slabs: false leaves it out).
 */
function fullLedger(db, partyId, opts = {}) {
  const L = withHistory(db, partyId, opts);
  if (opts.slabs === false) return L;
  // the age of a balance needs every entry, also those before the period shown
  const all = opts.from ? withHistory(db, partyId, { ...opts, from: undefined }) : L;
  const separate = all.history && !all.history.chained; // an old ledger not brought into these books
  return {
    ...L,
    slabs: slabsOf(
      separate ? all.rows.filter((r) => !r.old) : all.rows,
      opts.to || localNow().slice(0, 10),
    ),
  };
}

function withHistory(db, partyId, opts = {}) {
  const L = reports.partyLedger(db, partyId, { from: opts.from, to: opts.to });
  const hp = opts.historyPath === undefined ? historyPathOf(db) : opts.historyPath;
  if (opts.old === false || !hp || !fs.existsSync(hp)) return L;

  const kind = L.party.type === 'supplier' ? 'supplier' : 'customer';
  let acc;
  try {
    acc = rpAccount(hp, L.party, null, kind);
  } catch {
    return L; // an export without that table: the statement of these books still works
  }
  if (!acc.id) return L;
  if (kind === 'supplier' && opts.suppliers === false) return L; // the counter: customers only

  const cutoff = master.getCutoff(db) || '9999-12-31';
  const from = opts.from || '0000-01-01';
  const to = opts.to || '9999-12-31';
  const all = historyDb
    .query(hp, 'ledger', { kind, id: acc.id })
    .map(oldRow)
    .filter((r) => r.datetime.slice(0, 10) <= cutoff) // later rows are already in these books
    // the account's opening balance first, then by date (Retail Plus lets a receipt be back-dated)
    .sort(
      (a, b) =>
        (b.ref.startsWith('Opening Balance') ? 1 : 0) -
          (a.ref.startsWith('Opening Balance') ? 1 : 0) || a.datetime.localeCompare(b.datetime),
    );
  if (!all.length) return L;
  const day = (r) => r.datetime.slice(0, 10);
  const oldBefore = round2(all.filter((r) => day(r) < from).reduce((a, r) => a + r.amount, 0));
  const oldClose = round2(all.reduce((a, r) => a + r.amount, 0));
  const shown = all.filter((r) => day(r) >= from && day(r) <= to);

  // the opening balance entered in these books for this account (reversals net out)
  const sign = kind === 'supplier' ? -1 : 1;
  const account = kind === 'supplier' ? 'ap' : 'ar';
  const openSum = (before) =>
    round2(
      sign *
        db
          .prepare(
            `SELECT coalesce(sum(debit - credit), 0) AS b FROM ledger
            WHERE party_id = ? AND account = ? AND ref_table = 'opening_entries' ${before ? 'AND datetime < ?' : ''}`,
          )
          .get(...(before ? [partyId, account, before] : [partyId, account])).b,
    );
  const opening = openSum();
  const chained = Math.abs(oldClose - opening) < 1;
  const history = {
    account: acc.name,
    entries: shown.length,
    closing: oldClose,
    opening,
    chained,
    upTo: master.getCutoff(db) || '',
  };
  if (!shown.length && !chained) return { ...L, history };

  const withRun = (rows, start) => {
    let run = start;
    return rows.map((r) => {
      run = round2(run + r.amount);
      const { amount, ...rest } = r;
      return {
        ...rest,
        increase: amount > 0 ? amount : 0,
        decrease: amount < 0 ? -amount : 0,
        balance: run,
      };
    });
  };

  if (chained) {
    // one unbroken balance: old rows, then these books with the opening line adding nothing
    const broughtForward = round2(
      oldBefore + L.broughtForward - (opts.from ? openSum(opts.from) : 0),
    );
    const oldRows = withRun(shown, broughtForward);
    let run = oldRows.length ? oldRows[oldRows.length - 1].balance : broughtForward;
    const rows = L.rows.map((r) => {
      if (r.refTable === 'opening_entries')
        return {
          ...r,
          note: 'Balance carried forward from Retail Plus (the entries above)',
          increase: 0,
          decrease: 0,
          balance: run,
          carried: true,
        };
      run = round2(run + r.increase - r.decrease);
      return { ...r, balance: run };
    });
    return { ...L, broughtForward, rows: [...oldRows, ...rows], balance: run, history };
  }

  // not the same figure: the old ledger keeps its own balance, then these books start
  const oldRows = withRun(shown, oldBefore);
  const marker = {
    datetime: `${history.upTo || day(shown[shown.length - 1])} 00:00:00`,
    ref: 'These books start here',
    refTable: 'retailplus',
    refId: null,
    note: `The Retail Plus ledger above ended at ${Math.round(oldClose).toLocaleString('en-US')}. That figure was not brought into these books; they start from ${Math.round(L.broughtForward).toLocaleString('en-US')}.`,
    lines: [],
    reversal: false,
    old: true,
    marker: true,
    increase: 0,
    decrease: 0,
    balance: L.broughtForward,
    user: '',
  };
  return {
    ...L,
    broughtForward: oldBefore,
    rows: [...oldRows, marker, ...L.rows],
    history,
  };
}

module.exports = { fullLedger, historyPathOf, itemLines };
