// Day and month closing.
//
// Accounting rule used here:
//   * A closed day or month is locked: nothing new may be dated inside it, by anyone.
//   * A mistake found later is corrected TODAY: the reversal (or the correcting entry) is
//     dated today and points back at the original. The closed day keeps the figures it was
//     closed with, and today's day-end shows the correction under "Corrections to earlier
//     days". This is how a paper day book works: you never rub out a closed page.
//   * The counter closes its own day after counting the cash, and may reopen it with a
//     reason (a late customer), which the owner sees. Only the owner closes or reopens a month.
//   * A closed month cannot be reversed into at all; the owner corrects it with a journal
//     in the open month.

class PeriodError extends Error {}

const dayOf = (datetime) => String(datetime).slice(0, 10);
const monthOf = (datetime) => String(datetime).slice(0, 7);

function latest(db, table, col, branchId, value) {
  return db
    .prepare(
      `SELECT action FROM ${table} WHERE branch_id = ? AND ${col} = ? ORDER BY id DESC LIMIT 1`,
    )
    .get(branchId, value);
}
function isDayClosed(db, branchId, day) {
  return latest(db, 'day_closes', 'day', branchId, day)?.action === 'close';
}
function isMonthClosed(db, branchId, month) {
  return latest(db, 'month_closes', 'month', branchId, month)?.action === 'close';
}

const prettyMonth = (m) =>
  new Date(`${m}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

/** Throws if a posting dated `datetime` would fall in a closed day or month. */
function assertOpen(db, branchId, datetime) {
  const month = monthOf(datetime);
  if (isMonthClosed(db, branchId, month)) {
    throw new PeriodError(
      `${prettyMonth(month)} is closed. Date the entry in the open month, or ask the owner to reopen the month.`,
    );
  }
  const day = dayOf(datetime);
  if (isDayClosed(db, branchId, day)) {
    throw new PeriodError(
      `${day} has been closed. Reopen the day (Today → Close day) with a reason to add more entries.`,
    );
  }
}

/** Whether the record dated `datetime` may still be reversed (its month must be open). */
function assertReversible(db, branchId, datetime) {
  const month = monthOf(datetime);
  if (isMonthClosed(db, branchId, month)) {
    throw new PeriodError(
      `This entry is in ${prettyMonth(month)}, which is closed. The owner corrects it with a journal voucher in the current month.`,
    );
  }
}

function record(db, table, row) {
  const cols = Object.keys(row);
  return Number(
    db
      .prepare(
        `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((c) => '@' + c).join(', ')})`,
      )
      .run(row).lastInsertRowid,
  );
}

function closeDay(db, ctx, day, { note = null, summary = null } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '')) throw new PeriodError('Which day?');
  if (isDayClosed(db, ctx.branch_id, day)) throw new PeriodError(`${day} is already closed`);
  if (isMonthClosed(db, ctx.branch_id, monthOf(day)))
    throw new PeriodError(`${prettyMonth(monthOf(day))} is already closed`);
  return record(db, 'day_closes', {
    branch_id: ctx.branch_id,
    user_id: ctx.user_id ?? null,
    day,
    action: 'close',
    note,
    summary: summary ? JSON.stringify(summary) : null,
  });
}
function reopenDay(db, ctx, day, note) {
  if (!String(note || '').trim()) throw new PeriodError('Say why the day is being reopened');
  if (!isDayClosed(db, ctx.branch_id, day)) throw new PeriodError(`${day} is not closed`);
  if (isMonthClosed(db, ctx.branch_id, monthOf(day)))
    throw new PeriodError(
      `${prettyMonth(monthOf(day))} is closed; the owner must reopen the month first`,
    );
  return record(db, 'day_closes', {
    branch_id: ctx.branch_id,
    user_id: ctx.user_id ?? null,
    day,
    action: 'reopen',
    note: String(note).trim(),
  });
}

function closeMonth(db, ctx, month, { note = null, summary = null } = {}) {
  if (!/^\d{4}-\d{2}$/.test(month || '')) throw new PeriodError('Which month?');
  if (isMonthClosed(db, ctx.branch_id, month))
    throw new PeriodError(`${prettyMonth(month)} is already closed`);
  return record(db, 'month_closes', {
    branch_id: ctx.branch_id,
    user_id: ctx.user_id ?? null,
    month,
    action: 'close',
    note,
    summary: summary ? JSON.stringify(summary) : null,
  });
}
function reopenMonth(db, ctx, month, note) {
  if (!String(note || '').trim()) throw new PeriodError('Say why the month is being reopened');
  if (!isMonthClosed(db, ctx.branch_id, month))
    throw new PeriodError(`${prettyMonth(month)} is not closed`);
  return record(db, 'month_closes', {
    branch_id: ctx.branch_id,
    user_id: ctx.user_id ?? null,
    month,
    action: 'reopen',
    note: String(note).trim(),
  });
}

// Owner 2026-12-10: "day should auto close when date changes, and next day should start fresh".
// When the date has moved on, every earlier day of this branch that has entries and is still open
// is closed by the app itself (no user). The close carries `summary.auto = true` and whether the
// cash was counted that day, so the owner sees days that ended without a count. A day the counter
// reopened today (late customer) stays open until the date changes again.
const AUTO_NOTE = 'Closed automatically: the date changed';
function autoCloseDays(db, branchId, today) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today || '')) return [];
  const open = db
    .prepare(
      `SELECT day FROM (
         SELECT DISTINCT substr(datetime, 1, 10) AS day FROM ledger
          WHERE branch_id = @b AND ref_table <> 'opening_entries' AND substr(datetime, 1, 10) < @t
         UNION
         SELECT DISTINCT day FROM day_closes WHERE branch_id = @b AND day < @t
       ) d
       WHERE coalesce((SELECT action FROM day_closes c WHERE c.branch_id = @b AND c.day = d.day ORDER BY c.id DESC LIMIT 1), '') <> 'close'
         AND coalesce((SELECT substr(created_at, 1, 10) FROM day_closes c WHERE c.branch_id = @b AND c.day = d.day AND c.action = 'reopen' ORDER BY c.id DESC LIMIT 1), '') < @t
       ORDER BY day`,
    )
    .all({ b: branchId, t: today })
    .map((r) => r.day);
  const counted = db.prepare(
    'SELECT 1 FROM cash_counts WHERE branch_id = ? AND substr(datetime, 1, 10) = ? LIMIT 1',
  );
  const done = [];
  for (const day of open) {
    if (isMonthClosed(db, branchId, monthOf(day))) continue;
    const wasCounted = !!counted.get(branchId, day);
    record(db, 'day_closes', {
      branch_id: branchId,
      user_id: null,
      day,
      action: 'close',
      note: AUTO_NOTE + (wasCounted ? '' : ' (no cash count)'),
      summary: JSON.stringify({ auto: true, counted: wasCounted }),
    });
    done.push({ day, counted: wasCounted });
  }
  return done;
}

/** Days closed by the app (not by the counter) with no cash count, newest first. */
function autoClosedUncounted(db, branchId) {
  return db
    .prepare(
      `SELECT day FROM day_closes d WHERE branch_id = ? AND action = 'close'
        AND id = (SELECT max(id) FROM day_closes x WHERE x.branch_id = d.branch_id AND x.day = d.day)
        AND summary LIKE '%"auto":true%' AND summary LIKE '%"counted":false%'
        AND NOT EXISTS (SELECT 1 FROM cash_counts c WHERE c.branch_id = d.branch_id AND substr(c.datetime, 1, 10) = d.day)
      ORDER BY day DESC`,
    )
    .all(branchId)
    .map((r) => r.day);
}

/** Every close / reopen event, newest first, for the screens and the audit list. */
function history(db, branchId) {
  const q = (table, col) =>
    db
      .prepare(
        `SELECT c.*, u.name AS user_name FROM ${table} c LEFT JOIN users u ON u.id = c.user_id
    WHERE c.branch_id = ? ORDER BY c.id DESC`,
      )
      .all(branchId)
      .map((r) => ({
        id: r.id,
        at: r.created_at.slice(0, 16),
        period: r[col],
        action: r.action,
        note: r.note || '',
        user: r.user_name || '',
        summary: r.summary ? JSON.parse(r.summary) : null,
      }));
  return { days: q('day_closes', 'day'), months: q('month_closes', 'month') };
}

/** The set of closed days and months right now. */
function closedNow(db, branchId) {
  const days = db
    .prepare(
      `SELECT day FROM day_closes d WHERE branch_id = ? AND id = (SELECT max(id) FROM day_closes x WHERE x.branch_id = d.branch_id AND x.day = d.day) AND action = 'close'`,
    )
    .all(branchId)
    .map((r) => r.day);
  const months = db
    .prepare(
      `SELECT month FROM month_closes m WHERE branch_id = ? AND id = (SELECT max(id) FROM month_closes x WHERE x.branch_id = m.branch_id AND x.month = m.month) AND action = 'close'`,
    )
    .all(branchId)
    .map((r) => r.month);
  return { days, months };
}

module.exports = {
  PeriodError,
  assertOpen,
  assertReversible,
  isDayClosed,
  isMonthClosed,
  closeDay,
  reopenDay,
  closeMonth,
  reopenMonth,
  history,
  closedNow,
  autoCloseDays,
  autoClosedUncounted,
  AUTO_NOTE,
  dayOf,
  monthOf,
};
