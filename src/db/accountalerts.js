// Account alerts for one business: what the owner should act on today. Read-only; every alert is
// worked out from the account evaluations (src/db/evaluation.js) and the open orders. No cost.
//
//   dead      stopped buying (no bill for more than 90 days) but still owes        urgent
//   never     owes, and has never paid anything (account older than 30 days)        urgent
//   overdue   part of the balance is older than 90 days                             urgent
//   nopay     owes, and no payment for more than 30 days                            watch
//   late      oldest unpaid bill is 46–90 days old                                  watch
//   growing   balance is 3+ months of usual purchases, or billed far above paid     watch
//   order     a customer order has been waiting more than a day                     watch
//   slowing   a regular customer with no bill for 31–90 days                        note
//   lost      nothing owed, but no bill for more than 90 days (bought in the year)  note
//   advance   we hold the customer's money                                          note
//   supplier  we owe a supplier and the oldest purchase is more than 45 days old    watch

const { evaluate } = require('./evaluation');
const { docNumbers } = require('../docnumbers');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const fmt = (n) => Math.round(n).toLocaleString('en-US');
const DAY = 864e5;
// The owner's rules (Settings → Shop → Account rules). Defaults are the numbers the alerts began with.
//   slowDays   no bill for more than this: "buying less often"
//   deadDays   no bill for more than this: dormant (dead money if still owing, lost if not)
//   noPayDays  owes and no payment for more than this (also: never paid, account older than this)
//   lateDays   oldest unpaid bill (or purchase we owe) older than this
//   abcA/abcB  class A = accounts holding the first abcA % of the money, B up to abcB %
// "Older than 90 days" stays at 90: it is the last column of the ageing table.
const DEFAULT_RULES = {
  slowDays: 30,
  deadDays: 90,
  noPayDays: 30,
  lateDays: 45,
  abcA: 80,
  abcB: 95,
};
function cleanRules(raw) {
  const r = { ...DEFAULT_RULES };
  const src = raw && typeof raw === 'object' ? raw : {};
  const int = (k, lo, hi) => {
    const n = Math.round(Number(src[k]));
    if (Number.isFinite(n) && n >= lo && n <= hi) r[k] = n;
  };
  int('slowDays', 7, 365);
  int('deadDays', 14, 730);
  int('noPayDays', 7, 365);
  int('lateDays', 7, 365);
  int('abcA', 50, 95);
  int('abcB', 55, 99);
  if (r.deadDays <= r.slowDays) r.deadDays = r.slowDays + 1;
  if (r.abcB <= r.abcA) r.abcB = Math.min(99, r.abcA + 1);
  return r;
}
const titlesFor = (r) => ({
  nopay: `No payment for more than ${r.noPayDays} days`,
  late: `Oldest bill older than ${r.lateDays} days`,
});
const KINDS = {
  dead: { level: 'urgent', title: 'Dead money: stopped buying, still owes' },
  never: { level: 'urgent', title: 'Owes and has never paid' },
  overdue: { level: 'urgent', title: 'Older than 90 days' },
  nopay: { level: 'watch', title: 'No payment for more than 30 days' },
  late: { level: 'watch', title: 'Oldest bill 46–90 days' },
  growing: { level: 'watch', title: 'Balance is growing' },
  order: { level: 'watch', title: 'Orders waiting' },
  supplier: { level: 'watch', title: 'Suppliers waiting for payment' },
  slowing: { level: 'note', title: 'Buying less often' },
  lost: { level: 'note', title: 'Lost customers (nothing owed)' },
  advance: { level: 'note', title: 'Advance held' },
};
const LEVELS = ['urgent', 'watch', 'note'];

/** ABC (Pareto) class by balance: A = the accounts holding the first 80%, B the next 15%, C the rest. */
function abc(list, rules) {
  const { abcA, abcB } = cleanRules(rules);
  const owing = list.filter((p) => p.balance > 0).sort((a, b) => b.balance - a.balance);
  const total = owing.reduce((a, p) => a + p.balance, 0);
  const out = new Map();
  let run = 0;
  for (const p of owing) {
    // the account that crosses the line still belongs to the class it started in
    out.set(p.id, run < (total * abcA) / 100 ? 'A' : run < (total * abcB) / 100 ? 'B' : 'C');
    run += p.balance;
  }
  return out;
}

function accountAlerts(db, opts = {}) {
  const business = opts.business;
  const today = opts.today || evaluate.todayLocal();
  const rules = cleanRules(opts.rules);
  const titles = titlesFor(rules);
  const parties = db
    .prepare('SELECT id, name, type, phone FROM parties WHERE business = ? AND active = 1')
    .all(business);
  const alerts = [];
  const add = (kind, e, text, amount, days) =>
    alerts.push({
      kind,
      level: KINDS[kind].level,
      party_id: e.party.id,
      name: e.party.name,
      supplier: e.supplier,
      text,
      amount: round2(amount),
      days: days ?? null,
      balance: e.balance,
    });
  const balances = [];
  let receivable = 0;
  let payable = 0;

  for (const p of parties) {
    let e;
    try {
      e = evaluate(db, p.id, {
        historyPath: opts.historyPath,
        suppliers: opts.suppliers,
        today,
        products: false,
        rules,
      });
    } catch {
      continue;
    }
    const bal = e.balance;
    if (e.supplier) {
      if (bal > 0) payable += bal;
      if (bal > 0 && e.open.days > rules.lateDays)
        add(
          'supplier',
          e,
          `We owe ${fmt(bal)}; the oldest unpaid purchase is ${e.open.days} days old.`,
          bal,
          e.open.days,
        );
      continue;
    }
    if (bal > 0) receivable += bal;
    balances.push({ id: p.id, balance: bal });
    const sinceBill = e.lastBill ? e.lastBill.days : null;
    const sincePay = e.lastPayment ? e.lastPayment.days : null;
    const old90 = e.open.ageing[3].amount;

    if (bal > 0) {
      const dead = e.activity.key === 'passive' || (!e.lastBill && e.daysKnown > rules.deadDays);
      if (dead)
        add(
          'dead',
          e,
          e.lastBill
            ? `No bill for ${sinceBill} days, still owes ${fmt(bal)}.${sincePay != null ? ` Last paid ${sincePay} days ago.` : ' Never paid.'}`
            : `No bill in these books or Retail Plus, still owes ${fmt(bal)}.`,
          bal,
          sinceBill,
        );
      else if (!e.lastPayment && e.daysKnown > rules.noPayDays)
        add(
          'never',
          e,
          `Owes ${fmt(bal)} and has not paid anything in ${e.daysKnown} days.`,
          bal,
          e.daysKnown,
        );
      if (!dead && old90 > 0)
        add(
          'overdue',
          e,
          `${fmt(old90)} of ${fmt(bal)} is older than 90 days (oldest ${e.open.days} days).`,
          old90,
          e.open.days,
        );
      else if (!dead && e.open.days > rules.lateDays)
        add('late', e, `Oldest unpaid bill is ${e.open.days} days old.`, bal, e.open.days);
      if (!dead && e.lastPayment && sincePay > rules.noPayDays)
        add(
          'nopay',
          e,
          `No payment for ${sincePay} days${e.rhythm.paymentGap ? ` (usually pays every ${e.rhythm.paymentGap} days)` : ''}.`,
          bal,
          sincePay,
        );
      if (!dead) {
        const m = e.rhythm.monthsOfPurchases;
        const t = e.trend;
        if (m != null && m >= 3)
          add('growing', e, `Balance equals ${m} months of usual purchases.`, bal, null);
        else if (t.billed90 > t.paid90 * 1.25 && bal > t.balance90 && bal - t.balance90 > 0.2 * bal)
          add(
            'growing',
            e,
            `Last 90 days: billed ${fmt(t.billed90)}, paid ${fmt(t.paid90)}. Balance up from ${fmt(t.balance90)}.`,
            bal - t.balance90,
            null,
          );
      }
    } else if (bal < 0) {
      add('advance', e, `We hold an advance of ${fmt(-bal)}.`, -bal, null);
    }
    if (e.activity.key === 'slow' && e.totals.bills >= 3)
      add(
        'slowing',
        e,
        `No bill for ${sinceBill} days${e.rhythm.billGap ? ` (used to buy every ${e.rhythm.billGap} days)` : ''}.`,
        bal > 0 ? bal : 0,
        sinceBill,
      );
    if (bal <= 0 && e.activity.key === 'passive' && sinceBill <= 365)
      add(
        'lost',
        e,
        `Last bought ${sinceBill} days ago and owes nothing: worth a call.`,
        0,
        sinceBill,
      );
  }

  // orders noted and not yet delivered / received
  const orders = db
    .prepare(
      `SELECT o.id, o.kind, o.datetime, o.party_id, p.name FROM orders o JOIN parties p ON p.id = o.party_id
       WHERE o.business = ? AND o.status = 'open'`,
    )
    .all(business);
  const noOf = docNumbers(db);
  for (const o of orders) {
    const days = Math.round((new Date(today) - new Date(o.datetime.slice(0, 10))) / DAY);
    if (days < (o.kind === 'sale' ? 1 : 7)) continue;
    alerts.push({
      kind: 'order',
      level: 'watch',
      party_id: o.party_id,
      name: o.name,
      supplier: o.kind === 'purchase',
      order_id: o.id,
      text:
        o.kind === 'sale'
          ? `Customer order ${noOf('orders', o.id)} has been waiting ${days} day(s).`
          : `Order ${noOf('orders', o.id)} to this supplier is ${days} days old and not received.`,
      amount: 0,
      days,
      balance: 0,
    });
  }

  const order = (a) => LEVELS.indexOf(a.level) * 1e15 - a.amount;
  alerts.sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name));

  const classes = abc(balances, rules);
  const classTotals = { A: { n: 0, amount: 0 }, B: { n: 0, amount: 0 }, C: { n: 0, amount: 0 } };
  for (const b of balances) {
    const c = classes.get(b.id);
    if (!c) continue;
    classTotals[c].n++;
    classTotals[c].amount = round2(classTotals[c].amount + b.balance);
  }
  const of = (kind) => alerts.filter((a) => a.kind === kind);
  const total = (list) => round2(list.reduce((a, x) => a + x.amount, 0));
  const groups = Object.keys(KINDS)
    .map((k) => ({
      kind: k,
      ...KINDS[k],
      title: titles[k] || KINDS[k].title,
      count: of(k).length,
      amount: total(of(k)),
    }))
    .filter((g) => g.count);
  const urgentParties = new Set(alerts.filter((a) => a.level === 'urgent').map((a) => a.party_id));
  return {
    business,
    today,
    rules,
    alerts,
    groups,
    counts: {
      urgent: alerts.filter((a) => a.level === 'urgent').length,
      watch: alerts.filter((a) => a.level === 'watch').length,
      note: alerts.filter((a) => a.level === 'note').length,
      urgentAccounts: urgentParties.size,
    },
    summary: {
      receivable: round2(receivable),
      payable: round2(payable),
      dead: total(of('dead')),
      deadPct: receivable ? round2((total(of('dead')) / receivable) * 100) : 0,
      over90: round2(total(of('overdue')) + total(of('dead'))),
      neverPaid: total(of('never')),
      abc: classTotals,
    },
  };
}

module.exports = { accountAlerts, abc, KINDS, DEFAULT_RULES, cleanRules };
