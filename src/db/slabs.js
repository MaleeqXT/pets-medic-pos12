// The table at the foot of every ledger (owner, 2026-12-20): how old the unpaid balance is, in
// steps of 15 days. Payments clear the oldest bill first; days are counted from the bill's date to
// the ledger's last day, so the columns always add up to the closing balance. Money paid ahead
// shows as a minus figure under the age of that payment.

const SLABS = [
  ['15 Days', 15],
  ['30 Days', 30],
  ['45 Days', 45],
  ['60 Days', 60],
  ['75 Days', 75],
  ['90 Days', 90],
  ['90+ Days', Infinity],
];
const paisa = (v) => Math.round((Number(v) || 0) * 100);
const dayOf = (datetime) => String(datetime).slice(0, 10);
const daysBetween = (from, to) =>
  Math.max(
    0,
    Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5),
  );

/** rows: every ledger row up to asOf, from the first one. → { asOf, columns: [{label, amount}], total } */
function slabsOf(rows, asOf) {
  // an entry and its reversal cancel each other, whatever lies between them
  const undone = new Set();
  const ids = new Set(rows.map((r) => r.ledgerId).filter(Boolean));
  for (const r of rows)
    if (r.reverses && ids.has(r.reverses)) undone.add(r.reverses).add(r.ledgerId);

  const bills = [];
  const payments = [];
  for (const r of rows) {
    if (r.ledgerId && undone.has(r.ledgerId)) continue;
    if (r.increase) bills.push({ day: dayOf(r.datetime), left: paisa(r.increase) });
    if (r.decrease) payments.push({ day: dayOf(r.datetime), left: paisa(r.decrease) });
  }
  const byDay = (a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0);
  bills.sort(byDay);
  payments.sort(byDay);
  let b = 0;
  let p = 0;
  while (b < bills.length && p < payments.length) {
    const used = Math.min(bills[b].left, payments[p].left);
    bills[b].left -= used;
    payments[p].left -= used;
    if (!bills[b].left) b++;
    if (!payments[p].left) p++;
  }

  const sums = SLABS.map(() => 0);
  const add = (lot, sign) => {
    const days = daysBetween(lot.day, asOf);
    sums[SLABS.findIndex(([, max]) => days <= max)] += sign * lot.left;
  };
  bills.forEach((lot) => add(lot, 1));
  payments.forEach((lot) => add(lot, -1));
  return {
    asOf,
    columns: SLABS.map(([label], i) => ({ label, amount: sums[i] / 100 })),
    total: sums.reduce((a, v) => a + v, 0) / 100,
  };
}

module.exports = { slabsOf, SLABS };
