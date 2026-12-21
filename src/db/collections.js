// Collections: who to call, what they promised, and what needs a decision. Built on the account
// alerts (src/db/accountalerts.js) and the follow-up notes (table follow_ups, append-only).
// Owner 2026-12-10, "Reorganise reminders":
//   today    promises due today or broken, and call-backs that are due. This is the bell: it can
//            reach zero, because noting what happened takes the account off it.
//   week     the biggest balances to chase that nobody is already following (CHASE_LIST of them).
//   promises every open promise, with how much has come in since it was made.
//   cleanup  dead money (stopped buying, still owes), and balances the customer disputes or the
//            owner was asked to decide on. A one-time job, not a daily alarm. No money moves here.
// No cost or profit: balances and payments only, so the counter may see it.

const { fullLedger } = require('./fullledger');
const { kindOf } = require('./evaluation');
const { PostingError } = require('./ledger');

const CHASE_LIST = 10;
// a call noted in the last QUIET_DAYS keeps the account off "this week" (unless it is a promise or call-back)
const QUIET_DAYS = 7;
const OUTCOMES = ['promise', 'call_back', 'dispute', 'confirmed', 'ask_owner', 'note'];
const OUTCOME_TEXT = {
  promise: 'Promised to pay',
  call_back: 'Call back',
  dispute: 'Says the balance is wrong',
  confirmed: 'Agrees the balance',
  ask_owner: 'Owner to decide',
  note: 'Note',
};
// alert kinds that mean "chase this account"
const CHASE = ['overdue', 'never', 'nopay', 'late', 'growing'];
const DAY = 864e5;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const days = (from, to) => Math.round((new Date(to) - new Date(from)) / DAY);
const nowLocal = () => {
  const d = new Date(),
    p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));

/** Money that came in on the account after the moment `since` (payments less their reversals). */
function paidSince(db, partyId, since) {
  const from = String(since).slice(0, 10);
  const L = fullLedger(db, partyId, { old: false, from, slabs: false });
  let paid = 0;
  for (const r of L.rows) {
    if (String(r.datetime) < String(since)) continue;
    const k = kindOf(r);
    if (k === 'payment') paid += r.decrease;
    else if (k === 'reversal') paid -= r.increase;
  }
  return round2(paid);
}

function addFollowUp(db, ctx, f) {
  const outcome = String(f.outcome || '');
  if (!OUTCOMES.includes(outcome)) throw new PostingError('Choose what happened');
  const party = db.prepare('SELECT id, type FROM parties WHERE id = ?').get(Number(f.party_id));
  if (!party) throw new PostingError('Account not found');
  const note = String(f.note ?? '').trim() || null;
  const at = ctx.datetime || nowLocal();
  const today = at.slice(0, 10);
  let amount = null,
    pdate = null,
    next = null;
  if (outcome === 'promise') {
    amount = Number(String(f.promise_amount ?? '').replace(/,/g, ''));
    if (!(amount > 0)) throw new PostingError('How much did they promise?');
    amount = round2(amount);
    pdate = String(f.promise_date || '');
    if (!isDate(pdate)) throw new PostingError('By which date did they promise to pay?');
    if (today && pdate < today) throw new PostingError('The promised date is already past');
  }
  if (outcome === 'call_back') {
    next = String(f.next_date || '');
    if (!isDate(next)) throw new PostingError('When should they be called again?');
    if (today && next < today) throw new PostingError('The call-back date is already past');
  }
  if (['dispute', 'ask_owner', 'note'].includes(outcome) && !note)
    throw new PostingError('Write a few words about it');
  return Number(
    db
      .prepare(
        `INSERT INTO follow_ups (created_at, user_id, branch_id, party_id, outcome, promise_amount, promise_date, next_date, note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        at,
        ctx.user_id ?? null,
        ctx.branch_id ?? null,
        party.id,
        outcome,
        amount,
        pdate,
        next,
        note,
      ).lastInsertRowid,
  );
}

/** Every note on one account, newest first. */
function followUps(db, partyId) {
  return db
    .prepare(
      `SELECT f.*, u.name AS user_name FROM follow_ups f LEFT JOIN users u ON u.id = f.user_id
       WHERE f.party_id = ? ORDER BY f.id DESC`,
    )
    .all(Number(partyId))
    .map((f) => ({ ...f, outcome_text: OUTCOME_TEXT[f.outcome] }));
}

/** A: the result of accountAlerts for the same business and day. */
function collections(db, A) {
  const today = A.today;
  const latest = new Map();
  for (const f of db
    .prepare(
      `SELECT f.* FROM follow_ups f JOIN parties p ON p.id = f.party_id
       WHERE p.business = ? AND f.id IN (SELECT max(id) FROM follow_ups GROUP BY party_id)`,
    )
    .all(A.business))
    latest.set(f.party_id, { ...f, outcome_text: OUTCOME_TEXT[f.outcome] });
  const lastMsg = new Map(
    db
      .prepare(
        `SELECT party_id, max(created_at) AS at FROM message_log WHERE party_id IS NOT NULL GROUP BY party_id`,
      )
      .all()
      .map((r) => [r.party_id, r.at.slice(0, 10)]),
  );

  // one row per customer account with alerts
  const acc = new Map();
  for (const a of A.alerts) {
    if (a.supplier || a.kind === 'order') continue;
    const r = acc.get(a.party_id) || {
      party_id: a.party_id,
      name: a.name,
      balance: a.balance,
      kinds: [],
      reasons: [],
    };
    r.kinds.push(a.kind);
    r.reasons.push(a.text);
    acc.set(a.party_id, r);
  }
  const balanceOf = (id) =>
    acc.get(id)?.balance ??
    round2(
      db
        .prepare(
          `SELECT coalesce(sum(debit - credit), 0) AS b FROM ledger WHERE party_id = ? AND account = 'ar'`,
        )
        .get(id)?.b,
    );
  const nameOf = (id) => db.prepare('SELECT name FROM parties WHERE id = ?').get(id)?.name || '';

  const todayList = [],
    promises = [],
    cleanup = [];
  const following = new Set(); // accounts someone is already following
  for (const [id, f] of latest) {
    const age = days(f.created_at.slice(0, 10), today);
    const row = {
      party_id: id,
      name: acc.get(id)?.name || nameOf(id),
      balance: balanceOf(id),
      last: f,
    };
    if (f.outcome === 'promise') {
      const paid = paidSince(db, id, f.created_at);
      const status =
        paid >= f.promise_amount - 0.5
          ? 'kept'
          : f.promise_date < today
            ? 'broken'
            : f.promise_date === today
              ? 'due'
              : 'waiting';
      const p = { ...row, paid, status, late: Math.max(0, days(f.promise_date, today)) };
      // a kept promise drops off after 30 days; the account can come back on the chase list
      if (status !== 'kept' || age <= 30) promises.push(p);
      if (status === 'due' || status === 'broken') todayList.push({ ...p, why: status });
      if (status === 'waiting') following.add(id);
    } else if (f.outcome === 'call_back') {
      if (f.next_date <= today) todayList.push({ ...row, why: 'call_back' });
      else following.add(id);
    } else if (f.outcome === 'dispute' || f.outcome === 'ask_owner') {
      if (row.balance > 0) cleanup.push({ ...row, why: f.outcome });
      following.add(id);
    } else if (age < QUIET_DAYS) following.add(id);
  }

  // dead money: a one-time clean-up list (unless already noted as disputed / owner to decide)
  for (const r of acc.values())
    if (r.kinds.includes('dead') && !cleanup.some((c) => c.party_id === r.party_id))
      cleanup.push({
        party_id: r.party_id,
        name: r.name,
        balance: r.balance,
        last: latest.get(r.party_id) || null,
        why: 'dead',
        reason: r.reasons[r.kinds.indexOf('dead')],
      });

  // this week: biggest balances that need chasing and that nobody is following yet
  const due = new Set(todayList.map((t) => t.party_id));
  const chase = [...acc.values()]
    .filter(
      (r) =>
        r.balance > 0 &&
        !r.kinds.includes('dead') &&
        r.kinds.some((k) => CHASE.includes(k)) &&
        !following.has(r.party_id) &&
        !due.has(r.party_id),
    )
    .sort((a, b) => b.balance - a.balance)
    .map((r) => ({
      party_id: r.party_id,
      name: r.name,
      balance: r.balance,
      reasons: r.reasons.filter((_, i) => CHASE.includes(r.kinds[i])),
      last: latest.get(r.party_id) || null,
      lastMessage: lastMsg.get(r.party_id) || null,
    }));

  const ORDER = { broken: 0, due: 1, call_back: 2 };
  todayList.sort((a, b) => ORDER[a.why] - ORDER[b.why] || b.balance - a.balance);
  const PORDER = { broken: 0, due: 1, waiting: 2, kept: 3 };
  promises.sort(
    (a, b) =>
      PORDER[a.status] - PORDER[b.status] || a.last.promise_date.localeCompare(b.last.promise_date),
  );
  const CORDER = { ask_owner: 0, dispute: 1, dead: 2 };
  cleanup.sort((a, b) => CORDER[a.why] - CORDER[b.why] || b.balance - a.balance);
  const sum = (l, k = 'balance') => round2(l.reduce((s, r) => s + (r[k] || 0), 0));
  const open = promises.filter((p) => p.status !== 'kept');
  return {
    today: todayList,
    week: chase.slice(0, CHASE_LIST),
    weekMore: Math.max(0, chase.length - CHASE_LIST),
    promises,
    cleanup,
    counts: {
      today: todayList.length,
      week: Math.min(chase.length, CHASE_LIST),
      chase: chase.length,
      promisesOpen: open.length,
      cleanup: cleanup.length,
    },
    totals: {
      week: sum(chase.slice(0, CHASE_LIST)),
      promised: round2(open.reduce((s, p) => s + p.last.promise_amount, 0)),
      promisedPaid: round2(open.reduce((s, p) => s + p.paid, 0)),
      cleanup: sum(cleanup),
    },
  };
}

module.exports = {
  collections,
  addFollowUp,
  followUps,
  paidSince,
  OUTCOMES,
  OUTCOME_TEXT,
  CHASE_LIST,
};
