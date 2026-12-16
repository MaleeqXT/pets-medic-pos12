// Counter controls: the limits the owner sets in Settings → Shop → Counter controls.
// They are checked where the entry is saved (transactions.js / ipc.js), not only on screen.

const { getUi } = require('./state');

const DEFAULTS = {
  priceReason: true, // a price different from the list price needs a reason
  discountPct: 10, // a discount above this % of the bill needs a reason (0 = every discount)
  expenseNote: true, // every expense needs a note ("Miscellaneous" always does)
  counterTodayOnly: true, // the counter reverses only today's entries; older ones need the owner
  cashNeverNegative: true, // no entry may take out more cash than the drawer holds (ledger.js)
};

function getControls(db) {
  const c = getUi(db).controls || {};
  const out = { ...DEFAULTS };
  if (typeof c.priceReason === 'boolean') out.priceReason = c.priceReason;
  if (typeof c.expenseNote === 'boolean') out.expenseNote = c.expenseNote;
  if (typeof c.counterTodayOnly === 'boolean') out.counterTodayOnly = c.counterTodayOnly;
  if (typeof c.cashNeverNegative === 'boolean') out.cashNeverNegative = c.cashNeverNegative;
  const pct = Number(c.discountPct);
  if (
    c.discountPct !== undefined &&
    c.discountPct !== null &&
    Number.isFinite(pct) &&
    pct >= 0 &&
    pct <= 100
  )
    out.discountPct = pct;
  return out;
}

/** Cleans what the owner typed in Settings into a controls object. */
function cleanControls(input = {}) {
  const pct = Number(input.discountPct);
  return {
    priceReason: !!input.priceReason,
    discountPct: Number.isFinite(pct) ? Math.min(100, Math.max(0, pct)) : DEFAULTS.discountPct,
    expenseNote: !!input.expenseNote,
    counterTodayOnly: !!input.counterTodayOnly,
    cashNeverNegative: input.cashNeverNegative === undefined ? true : !!input.cashNeverNegative,
  };
}

// "Miscellaneous", "Misc.", "Misc exp" … always need a note, whatever the setting.
const isMisc = (category) => /^\s*misc/i.test(String(category || ''));

const localDay = (d = new Date()) =>
  new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

/** May the counter (no owner PIN) reverse an entry dated `datetime`? Today only, or this month
 *  when the owner has switched "today only" off. */
function counterMayReverse(controls, datetime, today = localDay()) {
  const d = String(datetime || '').slice(0, 10);
  return controls.counterTodayOnly ? d === today : d.slice(0, 7) === today.slice(0, 7);
}

// Entries the counter may reverse at all. Stock transfers, purchases, adjustments and opening
// entries are reversed by the owner only; so are journal vouchers.
const COUNTER_REVERSIBLE = [
  'sales',
  'opd',
  'expenses',
  'payments',
  'sale_returns',
  'vouchers',
  'staff_advances',
];

/** Why the counter (no owner PIN) may not reverse table#id, or null when it may. */
function counterReverseRefusal(db, table, id, today = localDay()) {
  if (!COUNTER_REVERSIBLE.includes(table))
    return table === 'stock_transfers'
      ? 'Stock transfers are reversed by the owner only. Owner PIN required.'
      : 'Owner PIN required';
  if (
    table === 'vouchers' &&
    db.prepare('SELECT kind FROM vouchers WHERE id = ?').get(id)?.kind === 'journal'
  )
    return 'Owner PIN required';
  const orig = db.prepare(`SELECT datetime FROM ${table} WHERE id = ?`).get(id);
  const c = getControls(db);
  if (orig && !counterMayReverse(c, orig.datetime, today))
    return c.counterTodayOnly
      ? "Only today's entries can be reversed at the counter. Ask the owner to reverse older ones."
      : 'Only entries from this month can be reversed at the counter. The owner can reverse older ones.';
  return null;
}

const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');

module.exports = {
  DEFAULTS,
  COUNTER_REVERSIBLE,
  getControls,
  cleanControls,
  isMisc,
  localDay,
  counterMayReverse,
  counterReverseRefusal,
  isDay,
};
