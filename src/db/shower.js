'use strict';
/* Showers (owner, 2026-12-24): bathing a pet is sold as a product ticked "Shower". Nothing is bought
   for it, so its profit is a share of the price: the "Shower markup %" in Settings. A Rs 1,000 shower
   at 25% = Rs 250 profit, the rest is not profit. This is a figure for the Owner report only: the
   ledger, net profit and the balance sheet are made from real entries and do not use it. */
const { getUi } = require('./state');

const DEFAULT_MARKUP = 25;
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const key = (name) => String(name).trim().toUpperCase();

/** The percentage from Settings, 0 to 100. */
function showerMarkup(db) {
  const v = Number(getUi(db).showerMarkup ?? DEFAULT_MARKUP);
  return Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : DEFAULT_MARKUP;
}
/** Names of the products ticked as shower. A branch file made before this change has none. */
function showerNames(db) {
  const has = db.prepare("SELECT 1 FROM pragma_table_info('products') WHERE name = 'is_shower'");
  if (!has.get()) return [];
  return db
    .prepare("SELECT name FROM products WHERE is_shower = 1 AND business = 'pets_medic'")
    .pluck()
    .all()
    .map(key);
}
/** From what a branch sold (drill.soldProducts): how many showers, for how much. */
function showersIn(sold, names) {
  const rows = sold.filter((x) => x.unit !== 'SERVICE' && names.has(key(x.name)));
  return {
    qty: r2(rows.reduce((t, x) => t + x.qty, 0)),
    amount: r2(rows.reduce((t, x) => t + x.amount, 0)),
  };
}
const showerProfit = (amount, pct) => r2((amount * pct) / 100);

module.exports = { DEFAULT_MARKUP, showerMarkup, showerNames, showersIn, showerProfit };
