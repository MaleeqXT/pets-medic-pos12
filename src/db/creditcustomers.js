// Credit customers at the foot of the reports (owner, 2026-12-22): everyone who still owes, the
// oldest unpaid bill first, with the days passed and the payments received since that bill.
// Payments clear the oldest bill first (reports.ageing), the same rule as ageing and the slabs.
// Read only. Each branch's customers stay in their own list.

const reports = require('./reports');
const branches = require('./branches');

const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

/** The customers of one set of books who owe money on the day asOf, oldest unpaid bill first. */
function creditCustomers(db, { business, asOf }) {
  const until = `${asOf} 23:59:59`;
  const received = db.prepare(`
    SELECT substr(p.datetime, 1, 10) AS date, substr(p.datetime, 12, 5) AS time,
      p.payment_method AS method, p.amount, coalesce(p.discount, 0) AS discount
    FROM payments p
    WHERE p.party_id = ? AND p.direction = 'in' AND p.reversed_of IS NULL
      AND substr(p.datetime, 1, 10) >= ? AND p.datetime <= ?
      AND NOT EXISTS (SELECT 1 FROM payments r WHERE r.reversed_of = p.id AND r.datetime <= ?)
    ORDER BY p.datetime, p.id`);
  // the last time they took something on credit, and the last time they paid
  const lastBill = db.prepare(`
    SELECT substr(l.datetime, 1, 10) AS date, round(l.debit, 2) AS amount FROM ledger l
    WHERE l.party_id = ? AND l.account = 'ar' AND l.debit > 0 AND l.reversed_of IS NULL
      AND l.ref_table IN ('sales', 'opd') AND l.datetime <= ?
      AND NOT EXISTS (SELECT 1 FROM ledger r WHERE r.reversed_of = l.id AND r.datetime <= ?)
    ORDER BY l.datetime DESC, l.id DESC LIMIT 1`);
  const lastPayment = db.prepare(`
    SELECT substr(p.datetime, 1, 10) AS date, p.payment_method AS method, p.amount,
      coalesce(p.discount, 0) AS discount FROM payments p
    WHERE p.party_id = ? AND p.direction = 'in' AND p.reversed_of IS NULL AND p.datetime <= ?
      AND NOT EXISTS (SELECT 1 FROM payments r WHERE r.reversed_of = p.id AND r.datetime <= ?)
    ORDER BY p.datetime DESC, p.id DESC LIMIT 1`);
  return reports
    .ageing(db, { side: 'ar', business: business || undefined, asOf })
    .filter((a) => a.balance > 0 && a.oldest)
    .map((a) => {
      const payments = received.all(a.party_id, a.oldest, until, until);
      return {
        id: a.party_id,
        name: a.name,
        phone: a.phone,
        business: a.business,
        balance: a.balance,
        since: a.oldest,
        days: Math.max(0, a.daysOldest),
        lastPaid: a.lastPaid || '',
        lastBill: lastBill.get(a.party_id, until, until) || null,
        lastPayment: lastPayment.get(a.party_id, until, until) || null,
        payments,
        received: round2(payments.reduce((t, p) => t + p.amount, 0)),
      };
    });
}

/** The same for this PC and every branch copy the person may see: one list, each row with its branch. */
function creditCustomersAll(db, dir, { business, asOf, branch }) {
  return branches.withSources(db, dir, (sources) =>
    sources
      .filter((s) => !branch || s.info.code === branch)
      .flatMap((s) =>
        creditCustomers(s.db, { business, asOf }).map((x) => ({
          ...x,
          src: s.info.code,
          branch: s.info.name,
        })),
      )
      .sort((a, b) => b.days - a.days || b.balance - a.balance),
  );
}

module.exports = { creditCustomers, creditCustomersAll };
