// The single path for every money mutation.
//
// post(db, ctx, build) opens ONE SQLite transaction, lets `build` write the business
// row(s), then writes the ledger rows `build` returns — after checking that debits
// equal credits. If anything throws, nothing is written.

const BUSINESSES = ['pets_medic', 'khosa_traders'];
// 'Credit' = nothing received. Safe and Bank hold cash taken out of the till; they are
// money accounts like the others but are not offered as payment methods on a bill.
const MONEY_METHODS = ['Cash', 'JazzCash', 'EasyPaisa', 'Card', 'Bank', 'Safe'];

// Chart of accounts (per business; ar/ap are also per party).
const ACC = {
  inventory: 'inventory',
  ar: 'ar', // receivable; a negative balance = customer advance (liability)
  ap: 'ap', // payable;    a negative balance = supplier advance (asset)
  received: 'stock_received', // goods in stock whose supplier's bill the owner has not entered yet
  capital: 'capital',
  revRetail: 'revenue:retail',
  revOpd: 'revenue:opd', // consultation & services
  revOpdProducts: 'revenue:opd_products', // medicines given during an OPD visit
  cogs: 'cogs',
  stockAdjust: 'stock_adjust', // stock gain (credit) / loss (debit) from manual adjustments
  revOther: 'revenue:other', // other income, and discount received from suppliers
  drawings: 'drawings', // money the owner takes out: reduces capital, not profit
  interco: 'interco', // between the two businesses: a debit = the other business owes us
  discountAllowed: 'expense:Discount allowed',
  money: (method) => `money:${method}`,
  expense: (category) => `expense:${category}`,
  staff: (id) => `staff:${id}`, // salary advance the person owes (src/db/staff.js)
};

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

// Local wall-clock time as 'YYYY-MM-DD HH:MM:SS' (Pakistan time on the shop PCs).
function nowLocal() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 19)
    .replace('T', ' ');
}

class PostingError extends Error {}

const { assertOpen } = require('./periods');

function assertBusiness(business) {
  if (!BUSINESSES.includes(business)) throw new PostingError(`Unknown business "${business}"`);
}
function assertMoneyMethod(method) {
  if (!MONEY_METHODS.includes(method)) throw new PostingError(`Unknown payment method "${method}"`);
}

// Turn signed amounts into clean debit/credit pairs and drop zero lines.
function normalise(entries) {
  return entries
    .map((e) => {
      let debit = round2(e.debit || 0);
      let credit = round2(e.credit || 0);
      if (debit < 0) {
        credit += -debit;
        debit = 0;
      }
      if (credit < 0) {
        debit += -credit;
        credit = 0;
      }
      const net = round2(debit - credit);
      return { ...e, debit: net > 0 ? net : 0, credit: net < 0 ? -net : 0 };
    })
    .filter((e) => e.debit > 0 || e.credit > 0);
}

/**
 * ctx:   { branch_id, user_id, datetime? }
 * build: (ctx) => { ref_table, ref_id, business, note?, entries: [{account, debit?, credit?, party_id?, business?, reversed_of?}] }
 * An entry may name its own business (money moving from one business to the other).
 * The entries of each business must balance on their own.
 * Returns whatever `build` returned, plus the ledger row ids.
 */
function post(db, ctx, build) {
  if (!ctx || !ctx.branch_id) throw new PostingError('branch_id is required');
  // The online head office only shows what the branches send (owner, 2026-12-16).
  const ho = db.prepare("SELECT value FROM settings WHERE key = 'head_office'").pluck().get();
  if (ho === '1')
    throw new PostingError(
      'This is the online head office: it only shows the branches. Make entries on the branch PC.',
    );
  const fullCtx = { ...ctx, datetime: ctx.datetime || nowLocal() };

  return db.transaction(() => {
    // Closed days and months are locked (see periods.js).
    assertOpen(db, fullCtx.branch_id, fullCtx.datetime);
    const result = build(fullCtx);
    const { ref_table, ref_id, business, note } = result;
    assertBusiness(business);
    if (!ref_table || !ref_id) throw new PostingError('ref_table and ref_id are required');

    const entries = normalise(result.entries || []).map((e) => ({
      ...e,
      business: e.business || business,
    }));
    for (const b of new Set(entries.map((e) => e.business))) {
      assertBusiness(b);
      const mine = entries.filter((e) => e.business === b);
      const dr = round2(mine.reduce((a, e) => a + e.debit, 0));
      const cr = round2(mine.reduce((a, e) => a + e.credit, 0));
      if (Math.abs(dr - cr) > 0.001) {
        throw new PostingError(
          `Unbalanced entry for ${ref_table}#${ref_id} (${b}): debit ${dr} ≠ credit ${cr}`,
        );
      }
    }

    const ins = db.prepare(`
      INSERT INTO ledger (datetime, branch_id, user_id, business, account, party_id,
                          debit, credit, ref_table, ref_id, note, reversed_of)
      VALUES (@datetime, @branch_id, @user_id, @business, @account, @party_id,
              @debit, @credit, @ref_table, @ref_id, @note, @reversed_of)`);
    const ledger_ids = entries.map(
      (e) =>
        ins.run({
          datetime: fullCtx.datetime,
          branch_id: fullCtx.branch_id,
          user_id: fullCtx.user_id ?? null,
          business: e.business,
          account: e.account,
          party_id: e.party_id ?? null,
          debit: e.debit,
          credit: e.credit,
          ref_table,
          ref_id,
          note: note ?? null,
          reversed_of: e.reversed_of ?? null,
        }).lastInsertRowid,
    );

    assertCashInDrawer(db, fullCtx, ref_table, entries);
    return { ...result, entries, ledger_ids };
  })();
}

// Cash never goes below zero (owner, 2026-12-16): an entry that takes cash out of the drawer is
// refused when the branch's drawer (both businesses together, as at the day count) does not hold
// that much. Bank, JazzCash and the other methods are not a drawer and are not checked.
// Corrections never get stuck: reversals and opening entries are not checked. The owner can
// switch the rule off in Settings → Shop → Counter controls (ui.controls.cashNeverNegative).
function assertCashInDrawer(db, ctx, refTable, entries) {
  if (refTable === 'opening_entries' || entries.some((e) => e.reversed_of != null)) return;
  const cash = entries.filter((e) => e.account === 'money:Cash');
  const out = round2(cash.reduce((a, e) => a + e.credit - e.debit, 0));
  if (out <= 0) return;
  let ui = {};
  try {
    ui = JSON.parse(
      db.prepare("SELECT value FROM settings WHERE key = 'ui'").pluck().get() || '{}',
    );
  } catch {
    ui = {};
  }
  if (ui.controls && ui.controls.cashNeverNegative === false) return;
  const left = round2(
    db
      .prepare(
        `SELECT coalesce(sum(debit) - sum(credit), 0) FROM ledger
        WHERE account = 'money:Cash' AND branch_id = ? AND datetime <= ?`,
      )
      .pluck()
      .get(ctx.branch_id, ctx.datetime),
  );
  if (left < -0.001) {
    const had = round2(left + out);
    const rs = (n) => Math.round(n).toLocaleString('en-PK');
    throw new PostingError(
      `Only Rs ${rs(Math.max(0, had))} cash is in the drawer, so Rs ${rs(out)} cannot be paid out in cash. ` +
        'Pay the rest by another method (Bank, JazzCash…), or first record the cash that came in.',
    );
  }
}

module.exports = {
  post,
  ACC,
  BUSINESSES,
  MONEY_METHODS,
  PostingError,
  round2,
  nowLocal,
  assertBusiness,
  assertMoneyMethod,
};
