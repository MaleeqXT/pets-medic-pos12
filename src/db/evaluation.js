// Evaluation of one account (customer or supplier): how they buy, how they pay, what is still
// open and for how long, and what to do about it. Read-only: it is worked out from the full
// ledger (the old Retail Plus entries where they run into these books, then these books).
// No cost or profit: only what was billed and what was paid.

const { fullLedger } = require('./fullledger');
const custHistory = require('./custhistory');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const DAY = 864e5;
const dayOf = (s) => String(s || '').slice(0, 10);
const daysBetween = (a, b) => Math.round((new Date(dayOf(b)) - new Date(dayOf(a))) / DAY);
const addDays = (d, n) =>
  new Date(new Date(dayOf(d)).getTime() + n * DAY).toISOString().slice(0, 10);
const median = (a) => {
  if (!a.length) return null;
  const s = a.slice().sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};
const todayLocal = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

// How long without a bill before an account is called slowing / dormant, and the ageing columns.
// These two are the defaults; the owner's own numbers come in as opts.rules (see accountalerts.js).
const ACTIVE_DAYS_DEFAULT = 30;
const SLOW_DAYS_DEFAULT = 90;
const BUCKETS = [
  ['0–30 days', 0, 30],
  ['31–60 days', 31, 60],
  ['61–90 days', 61, 90],
  ['Over 90 days', 91, Infinity],
];

/** What a statement row is: a bill, a payment, a return, a reversal, or the opening balance. */
function kindOf(r) {
  if (r.marker || r.carried) return 'skip';
  if (r.refTable === 'opening_entries' || /^Opening Balance/i.test(r.ref)) return 'opening';
  if (r.reversal) return 'reversal';
  if (r.refTable === 'sale_returns' || r.refTable === 'purchase_returns') return 'return';
  if (r.increase > 0) return 'bill';
  if (r.decrease > 0) return 'payment';
  return 'skip';
}

/**
 * evaluate(db, partyId, { historyPath?, suppliers?, today? })
 * `suppliers: false` (the counter) leaves a supplier's old Retail Plus ledger out, as on statements.
 */
function evaluate(db, partyId, opts = {}) {
  const today = opts.today || todayLocal();
  const ACTIVE_DAYS =
    Number(opts.rules?.slowDays) > 0 ? Number(opts.rules.slowDays) : ACTIVE_DAYS_DEFAULT;
  const SLOW_DAYS = Math.max(
    ACTIVE_DAYS + 1,
    Number(opts.rules?.deadDays) > 0 ? Number(opts.rules.deadDays) : SLOW_DAYS_DEFAULT,
  );
  const L = fullLedger(db, partyId, {
    historyPath: opts.historyPath,
    suppliers: opts.suppliers,
    slabs: false,
  });
  const supplier = L.party.type === 'supplier';
  // an old ledger whose balance was not brought in is another set of books: leave it out
  const separate = L.history && !L.history.chained;
  const rows = L.rows.filter((r) => !(separate && r.old)).map((r) => ({ ...r, kind: kindOf(r) }));
  const used = rows.filter((r) => r.kind !== 'skip');

  const bills = used.filter((r) => r.kind === 'bill');
  const pays = used.filter((r) => r.kind === 'payment');
  const returns = used.filter((r) => r.kind === 'return');
  const reversals = used.filter((r) => r.kind === 'reversal');
  const sum = (list, k) => round2(list.reduce((a, r) => a + r[k], 0));
  const opening = round2(
    used.filter((r) => r.kind === 'opening').reduce((a, r) => a + r.increase - r.decrease, 0) +
      (separate ? L.broughtForward : 0),
  );
  // a reversed bill or payment is taken back out of the totals
  const billed = round2(
    sum(bills, 'increase') - sum(returns, 'decrease') - sum(reversals, 'decrease'),
  );
  const paid = round2(sum(pays, 'decrease') - sum(reversals, 'increase'));
  const balance = L.balance;

  const first = used.length ? dayOf(used[0].datetime) : null;
  const firstDated = used.reduce(
    (m, r) => (m && m < dayOf(r.datetime) ? m : dayOf(r.datetime)),
    '',
  );
  const since = firstDated || first;
  const lastOf = (list) =>
    list.reduce((m, r) => (m && dayOf(m.datetime) >= dayOf(r.datetime) ? m : r), null);
  const lastBill = lastOf(bills);
  const lastPay = lastOf(pays);
  const daysSinceBill = lastBill ? daysBetween(lastBill.datetime, today) : null;
  const daysSincePay = lastPay ? daysBetween(lastPay.datetime, today) : null;

  // gaps between payment days (several receipts on one day count once)
  const payDays = [...new Set(pays.map((r) => dayOf(r.datetime)))].sort();
  const gaps = payDays.slice(1).map((d, i) => daysBetween(payDays[i], d));
  const billDays = [...new Set(bills.map((r) => dayOf(r.datetime)))].sort();
  const billGaps = billDays.slice(1).map((d, i) => daysBetween(billDays[i], d));

  // What is still open, oldest first: every payment clears the oldest open amount (FIFO).
  const open = [];
  let advance = 0;
  const charge = (date, amount) => {
    let a = amount;
    if (advance > 0) {
      const u = Math.min(advance, a);
      advance = round2(advance - u);
      a = round2(a - u);
    }
    if (a > 0) open.push({ date, amount: a });
  };
  const settle = (amount) => {
    let a = amount;
    while (a > 0.005 && open.length) {
      const u = Math.min(open[0].amount, a);
      open[0].amount = round2(open[0].amount - u);
      a = round2(a - u);
      if (open[0].amount <= 0.005) open.shift();
    }
    if (a > 0.005) advance = round2(advance + a);
  };
  if (separate && L.broughtForward) {
    if (L.broughtForward > 0) charge(since || today, L.broughtForward);
    else advance = -L.broughtForward;
  }
  let peak = { balance: 0, date: null };
  for (const r of used) {
    const d = dayOf(r.datetime);
    if (r.increase > 0) charge(d, r.increase);
    if (r.decrease > 0) settle(r.decrease);
    if (r.balance > peak.balance) peak = { balance: r.balance, date: d };
  }
  const ageing = BUCKETS.map(([label, lo, hi]) => ({
    label,
    amount: round2(
      open
        .filter((o) => {
          const n = Math.max(0, daysBetween(o.date, today));
          return n >= lo && n <= hi;
        })
        .reduce((a, o) => a + o.amount, 0),
    ),
  }));
  const oldestOpen = balance > 0 && open.length ? open[0].date : null;
  const daysOldest = oldestOpen ? Math.max(0, daysBetween(oldestOpen, today)) : 0;

  // Month by month, the last 12 months
  const months = [];
  const start = new Date(today.slice(0, 7) + '-01T00:00:00Z');
  for (let i = 11; i >= 0; i--) {
    const d = new Date(start);
    d.setUTCMonth(d.getUTCMonth() - i);
    months.push({ month: d.toISOString().slice(0, 7), billed: 0, paid: 0, bills: 0, payments: 0 });
  }
  const mIndex = new Map(months.map((m) => [m.month, m]));
  for (const r of used) {
    const m = mIndex.get(r.datetime.slice(0, 7));
    if (!m) continue;
    if (r.kind === 'bill') {
      m.billed = round2(m.billed + r.increase);
      m.bills++;
    } else if (r.kind === 'payment') {
      m.paid = round2(m.paid + r.decrease);
      m.payments++;
    } else if (r.kind === 'return') m.billed = round2(m.billed - r.decrease);
    else if (r.kind === 'reversal') {
      m.billed = round2(m.billed - r.decrease);
      m.paid = round2(m.paid - r.increase);
    }
  }
  // balance at the end of each month = the last running balance on or before it
  const dated = used.slice().sort((a, b) => dayOf(a.datetime).localeCompare(dayOf(b.datetime)));
  const balanceAt = (day) => {
    // payments and bills change the balance by the same amounts in any order, so sum up to the day
    let b = separate ? L.broughtForward : 0;
    for (const r of dated) {
      if (dayOf(r.datetime) > day) break;
      b += r.increase - r.decrease;
    }
    return round2(b);
  };
  for (const m of months) {
    const end = new Date(m.month + '-01T00:00:00Z');
    end.setUTCMonth(end.getUTCMonth() + 1);
    end.setUTCDate(0);
    const e = end.toISOString().slice(0, 10);
    m.balance = balanceAt(e < today ? e : today);
  }
  const activeMonths = months.filter((m) => m.bills > 0).length;
  const within = (list, k, days) =>
    round2(
      list.filter((r) => dayOf(r.datetime) > addDays(today, -days)).reduce((a, r) => a + r[k], 0),
    );
  const billed90 = within(bills, 'increase', 90);
  const paid90 = within(pays, 'decrease', 90);
  const billed180 = within(bills, 'increase', 180);
  const avgMonthly = round2(billed180 / 6);
  const balance90 = balanceAt(addDays(today, -90));
  const monthsOfPurchases = balance > 0 && avgMonthly > 0 ? round2(balance / avgMonthly) : null;

  // ---- verdicts ----
  const typicalGap = gaps.length >= 2 ? median(gaps) : null;
  let activity;
  if (!bills.length)
    activity = { key: 'none', label: supplier ? 'No purchases yet' : 'No bills yet' };
  else if (since && daysBetween(since, today) <= ACTIVE_DAYS && bills.length <= 3)
    activity = { key: 'new', label: 'New account' };
  else if (daysSinceBill <= ACTIVE_DAYS) activity = { key: 'active', label: 'Active' };
  else if (daysSinceBill <= SLOW_DAYS) activity = { key: 'slow', label: 'Slowing down' };
  else activity = { key: 'passive', label: 'Passive (dormant)' };

  let paying;
  const noPayDays = lastPay ? daysSincePay : since ? daysBetween(since, today) : 0;
  if (balance <= 0)
    paying =
      balance < 0
        ? { key: 'advance', label: 'In advance' }
        : { key: 'clear', label: 'Nothing due' };
  else if (
    daysOldest > 90 ||
    (!lastPay && noPayDays > 30) ||
    (typicalGap && noPayDays > typicalGap * 3 && noPayDays > 45)
  )
    paying = { key: 'poor', label: supplier ? 'Long overdue' : 'Poor payer / overdue' };
  else if (daysOldest > 45 || (typicalGap && noPayDays > typicalGap * 1.5 && noPayDays > 21))
    paying = { key: 'slow', label: supplier ? 'Getting late' : 'Slow payer' };
  else paying = { key: 'good', label: supplier ? 'Up to date' : 'Pays on time' };

  // ---- extras from the books: discounts allowed, the customer's products ----
  let discounts = 0;
  try {
    discounts = round2(
      db
        .prepare(
          `SELECT coalesce(sum(CASE WHEN reversed_of IS NULL THEN discount ELSE -discount END), 0) AS d
           FROM payments WHERE party_id = ?`,
        )
        .get(partyId).d,
    );
  } catch {
    discounts = 0;
  }
  let products = [];
  if (!supplier && opts.products !== false) {
    try {
      products = custHistory
        .purchases(db, opts.historyPath, { party_id: partyId })
        .products.slice(0, 8)
        .map((p) => ({
          product: p.product,
          unit: p.unit,
          qty: p.qty,
          amount: p.amount,
          bills: p.bills,
          last: p.last,
          lastPrice: p.lastPrice,
        }));
    } catch {
      products = [];
    }
  }

  const fmt = (n) => Math.round(n).toLocaleString('en-US');
  const them = supplier ? 'We' : 'They';
  const notes = [];
  const note = (tone, text) => notes.push({ tone, text });
  if (balance > 0) {
    if (supplier)
      note(
        daysOldest > 45 ? 'warn' : 'info',
        `We owe ${fmt(balance)}; the oldest unpaid purchase is ${daysOldest} day(s) old.`,
      );
    else if (daysOldest > 90)
      note(
        'bad',
        `${fmt(ageing[3].amount)} of the balance is older than 90 days. Oldest unpaid bill: ${daysOldest} days.`,
      );
    else if (daysOldest > 45) note('warn', `The oldest unpaid bill is ${daysOldest} days old.`);
    else note('good', `Nothing is older than ${Math.max(daysOldest, 1)} day(s).`);
  }
  if (balance < 0)
    note(
      'good',
      supplier
        ? `We have an advance of ${fmt(-balance)} with this supplier.`
        : `The customer has an advance of ${fmt(-balance)} with us.`,
    );
  if (balance > 0 && !lastPay) note('bad', `${them} have never paid anything on this account.`);
  if (lastPay && balance > 0) {
    if (typicalGap && daysSincePay > typicalGap * 1.5 && daysSincePay > 21)
      note(
        'warn',
        `Last payment was ${daysSincePay} days ago; the usual gap between payments is ${typicalGap} days.`,
      );
    else
      note(
        'info',
        `Last payment ${fmt(lastPay.decrease)} was ${daysSincePay} day(s) ago${typicalGap ? `; the usual gap is ${typicalGap} days` : ''}.`,
      );
  }
  if (!supplier && activity.key === 'passive' && balance > 0)
    note(
      'bad',
      `Stopped buying ${daysSinceBill} days ago but still owes ${fmt(balance)}: recover before selling again.`,
    );
  if (!supplier && activity.key === 'slow')
    note('warn', `No bill for ${daysSinceBill} days: the customer is buying less often.`);
  if (monthsOfPurchases != null && !supplier) {
    if (monthsOfPurchases >= 3)
      note(
        'bad',
        `The balance equals ${monthsOfPurchases} months of this customer's usual purchases.`,
      );
    else if (monthsOfPurchases >= 1.5)
      note('warn', `The balance equals ${monthsOfPurchases} months of usual purchases.`);
  }
  if (!supplier && balance > 0 && avgMonthly === 0 && bills.length)
    note('warn', 'No purchases in the last 6 months, yet a balance is open.');
  if (billed90 > 0 || paid90 > 0) {
    if (billed90 > paid90 * 1.25 && balance > balance90)
      note(
        'warn',
        `Last 90 days: billed ${fmt(billed90)}, paid ${fmt(paid90)}. The balance grew from ${fmt(balance90)} to ${fmt(balance)}.`,
      );
    else if (paid90 > billed90 && balance < balance90)
      note(
        'good',
        `Last 90 days: paid ${fmt(paid90)} against ${fmt(billed90)} billed. The balance came down from ${fmt(balance90)}.`,
      );
    else note('info', `Last 90 days: billed ${fmt(billed90)}, paid ${fmt(paid90)}.`);
  }
  if (reversals.length)
    note(
      'info',
      `${reversals.length} entr${reversals.length === 1 ? 'y was' : 'ies were'} reversed on this account.`,
    );
  if (discounts > 0) note('info', `Discounts allowed on payments so far: ${fmt(discounts)}.`);
  if (separate && L.history.entries)
    note(
      'info',
      'The old Retail Plus ledger of this account was not brought into these books, so it is not counted here.',
    );

  return {
    party: L.party,
    supplier,
    today,
    balance,
    since,
    daysKnown: since ? daysBetween(since, today) : 0,
    activity,
    paying,
    totals: {
      opening,
      billed,
      paid,
      collected:
        billed + Math.max(opening, 0) > 0
          ? round2((paid / (billed + Math.max(opening, 0))) * 100)
          : null,
      bills: bills.length,
      payments: pays.length,
      returns: returns.length,
      reversals: reversals.length,
      discounts,
      avgBill: bills.length ? round2(sum(bills, 'increase') / bills.length) : 0,
      biggestBill: bills.reduce((m, r) => Math.max(m, r.increase), 0),
      avgPayment: pays.length ? round2(sum(pays, 'decrease') / pays.length) : 0,
      biggestPayment: pays.reduce((m, r) => Math.max(m, r.decrease), 0),
    },
    lastBill: lastBill
      ? {
          date: dayOf(lastBill.datetime),
          amount: lastBill.increase,
          ref: lastBill.ref,
          days: daysSinceBill,
        }
      : null,
    lastPayment: lastPay
      ? {
          date: dayOf(lastPay.datetime),
          amount: lastPay.decrease,
          ref: lastPay.ref,
          days: daysSincePay,
        }
      : null,
    rhythm: {
      paymentGap: typicalGap,
      longestPaymentGap: gaps.length ? Math.max(...gaps) : null,
      billGap: billGaps.length >= 2 ? median(billGaps) : null,
      activeMonths,
      avgMonthly,
      monthsOfPurchases,
    },
    open: { oldest: oldestOpen, days: daysOldest, ageing },
    peak,
    trend: { balance90, billed90, paid90 },
    months,
    products,
    recentPayments: pays
      .slice()
      .sort((a, b) => dayOf(b.datetime).localeCompare(dayOf(a.datetime)))
      .slice(0, 6)
      .map((r) => ({ date: dayOf(r.datetime), amount: r.decrease, ref: r.ref, note: r.note })),
    notes,
    history: L.history || null,
  };
}

evaluate.todayLocal = todayLocal;
module.exports = { evaluate, kindOf };
