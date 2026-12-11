// Supplier payment plan (owner 2026-12-08). A suggestion only: it posts nothing and pays nobody.
//
// Given what each supplier is owed, split by age (the payables ageing rows), and the money the
// owner can spare now, it says how much to pay each supplier. The rule is the one a careful
// owner uses: the oldest debts first. All the "over 90 days" amounts are covered before any
// "61–90" amount, and so on; inside one age band the supplier whose oldest bill is the oldest
// is paid first. A supplier in advance (negative balance) is left out.
//
// Used by the Supplier payment plan report (renderer) and its test.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PAYPLAN = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const BANDS = ['d90_plus', 'd61_90', 'd31_60', 'd0_30']; // oldest first
  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

  /**
   * plan(rows, budget) → { rows, budget, planned, left, owed, afterOwed, covered }
   *   rows     ageing rows: { party_id, name, balance, oldest, d0_30, d31_60, d61_90, d90_plus }
   *   budget   money available now (0 or less → nothing is planned)
   * Each returned row carries `pay` (suggested payment), `after` (still owed after it) and
   * `payBy` (how much of each band the payment covers).
   * covered = the oldest band that is paid off completely for everybody (or null).
   */
  function plan(rows, budget) {
    const list = (rows || [])
      .filter((r) => r.balance > 0)
      .map((r) => ({ ...r, pay: 0, payBy: {} }))
      .sort((a, b) => String(a.oldest || '9999').localeCompare(String(b.oldest || '9999')));
    let left = Math.max(0, r2(budget));
    const total = left;
    let covered = null;
    let allSoFar = true;
    for (const band of BANDS) {
      let bandFull = true;
      for (const r of list) {
        const due = r2(r[band]);
        if (due <= 0) continue;
        const pay = Math.min(due, left);
        if (pay > 0) {
          r.pay = r2(r.pay + pay);
          r.payBy[band] = r2(pay);
          left = r2(left - pay);
        }
        if (pay < due) bandFull = false;
      }
      if (allSoFar && bandFull && list.some((r) => r2(r[band]) > 0)) covered = band;
      if (!bandFull) allSoFar = false;
    }
    for (const r of list) r.after = r2(r.balance - r.pay);
    const owed = r2(list.reduce((a, r) => a + r.balance, 0));
    const planned = r2(total - left);
    return {
      rows: list,
      budget: total,
      planned,
      left: r2(left),
      owed,
      afterOwed: r2(owed - planned),
      covered,
    };
  }

  return { plan, BANDS };
});
