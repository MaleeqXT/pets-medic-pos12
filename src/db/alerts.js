// "Needs attention" list for the owner's dashboard. Each alert says what is wrong, how big
// it is, and which screen to open. Nothing here changes data.
//
// level: 'danger' (act now), 'warn' (this week), 'info'

const { ageing, clockCheck, lateCorrections, overCreditLimit, dataHealth } = require('./reports');
const { getUi } = require('./state');
const { closedNow, autoClosedUncounted } = require('./periods');

const BUSINESS_NAMES = { pets_medic: 'Pets Medic', khosa_traders: 'Khosa Traders' };
const fmt = (n) => Math.round(n).toLocaleString('en-US');

function localToday() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

// business = only what is about that one: The Pets Medic's pages never name Khosa Traders' customers or
// stock (owner, 2026-12-23). What is about the whole PC (clock, closing, backups) is always there.
function alerts(db, { branch_id, backup, branchFiles, now = null, business: only = null } = {}) {
  const names = Object.keys(BUSINESS_NAMES).filter((b) => !only || b === only);
  const ours = (r) => !only || !r.business || r.business === only;
  const out = [];
  const add = (level, title, detail, open) => out.push({ level, title, detail, open });
  const today = now ? now.slice(0, 10) : localToday();

  // ---- the PC clock ----
  const clock = clockCheck(db, now);
  if (clock.behind)
    add(
      'danger',
      'The PC clock is behind the books',
      `The last entry was saved at ${clock.last} but the PC says ${clock.now}. Set the date and time right before saving anything.`,
      null,
    );

  // ---- product list and days to tidy (the lists are in Reports → Exceptions) ----
  const health = dataHealth(db, branch_id || 1, today)
    .map((g) => ({ ...g, rows: g.rows.filter(ours) }))
    .filter((g) => g.rows.length);
  if (health.length)
    add(
      'info',
      `${health.reduce((n, g) => n + g.rows.length, 0)} things to tidy in the product list and days`,
      health.map((g) => `${g.title}: ${g.rows.length}`).join('; '),
      { tab: 'Reports', report: 'exc' },
    );

  // ---- stock the counter received, waiting for the owner's costs ----
  for (const business of names) {
    const w = db
      .prepare(
        "SELECT count(*) n, min(substr(datetime,1,10)) d FROM stock_receipts WHERE status = 'pending' AND business = ?",
      )
      .get(business);
    if (w.n)
      add(
        'warn',
        `${BUSINESS_NAMES[business]}: ${w.n} deliver${w.n === 1 ? 'y' : 'ies'} from the counter to approve`,
        `Stock received at the counter since ${w.d.split('-').reverse().join('/')}; it is not in stock until you add the costs and approve.`,
        { tab: 'Stock', stock: 'counter', business },
      );
  }

  // ---- older entries corrected today ----
  const late = lateCorrections(db, branch_id, today).filter(ours);
  if (late.length)
    add(
      'warn',
      `${late.length} older entr${late.length === 1 ? 'y' : 'ies'} reversed today`,
      late
        .slice(0, 4)
        .map(
          (r) =>
            `${r.entry} of ${r.dated} (${fmt(r.amount)}${r.reason ? ', "' + r.reason + '"' : ''})`,
        )
        .join('; ') + (late.length > 4 ? '…' : ''),
      { tab: 'Reports', report: 'exc' },
    );

  // ---- money owed to us, by age ----
  for (const business of names) {
    const rows = ageing(db, { side: 'ar', business, asOf: today });
    const over90 = rows.filter((r) => r.d90_plus > 0),
      over60 = rows.filter((r) => r.d61_90 > 0);
    const sum = (list, k) => list.reduce((a, r) => a + r[k], 0);
    if (over90.length) {
      add(
        'danger',
        `${BUSINESS_NAMES[business]}: ${fmt(sum(over90, 'd90_plus'))} owed for over 90 days`,
        `${over90.length} customer(s), oldest ${over90[0].name} (${over90[0].daysOldest} days)`,
        { tab: 'Reports', report: 'custhist', business },
      );
    }
    if (over60.length) {
      add(
        'warn',
        `${BUSINESS_NAMES[business]}: ${fmt(sum(over60, 'd61_90'))} owed for 61–90 days`,
        `${over60.length} customer(s). Send reminders before it turns 90.`,
        { tab: 'Reports', report: 'custhist', business },
      );
    }
  }

  // ---- credit limits ----
  for (const business of names) {
    const over = overCreditLimit(db, business);
    if (over.length)
      add(
        'danger',
        `${BUSINESS_NAMES[business]}: ${over.length} customer(s) over their credit limit`,
        over
          .slice(0, 4)
          .map((r) => `${r.customer} owes ${fmt(r.owes)} (limit ${fmt(r.limit)})`)
          .join('; ') + (over.length > 4 ? '…' : ''),
        { tab: 'Parties', business },
      );
  }

  // ---- stock ----
  const lowDefault = Number(getUi(db).lowStock ?? 5);
  const stock = db
    .prepare(
      `SELECT p.name, p.unit, p.business, p.low_alert, coalesce(sum(m.qty_delta), 0) AS qty, count(m.id) AS moves
    FROM products p LEFT JOIN stock_moves m ON m.product_id = p.id AND m.branch_id = ?
    WHERE p.active = 1 AND p.is_service = 0 GROUP BY p.id`,
    )
    .all(branch_id);
  const counted = stock.filter((p) => p.moves > 0 && ours(p));
  const negative = counted.filter((p) => p.qty < 0);
  if (negative.length)
    add(
      'danger',
      `${negative.length} item(s) below zero stock`,
      'Sold before the stock was entered. Enter the purchase or count the shelf.',
      { tab: 'Stock', stock: 'count' },
    );
  // Running low (5 left, or the product's own low alert): each one with what is left
  // (owner, 2026-12-19).
  const left = (p) =>
    `${p.name}: ${Math.round(p.qty * 100) / 100} ${p.unit || ''} left`.replace('  ', ' ');
  const some = (list, text) =>
    list.slice(0, 8).map(text).join(', ') + (list.length > 8 ? ` and ${list.length - 8} more` : '');
  for (const business of names) {
    const mine = counted.filter((p) => p.business === business).sort((a, b) => a.qty - b.qty);
    const low = mine.filter((p) => p.qty > 0 && p.qty <= (p.low_alert ?? lowDefault));
    const none = mine.filter((p) => p.qty <= 0);
    const open = { tab: 'Stock', stock: 'reorder', business };
    if (low.length)
      add(
        'warn',
        `${BUSINESS_NAMES[business]}: ${low.length} product(s) running low, order soon`,
        some(low, left),
        open,
      );
    if (none.length)
      add(
        'warn',
        `${BUSINESS_NAMES[business]}: ${none.length} product(s) out of stock`,
        some(none, (p) => p.name),
        open,
      );
  }

  // ---- closing ----
  const closed = closedNow(db, branch_id);
  const lastDay = db
    .prepare(
      `SELECT max(substr(datetime,1,10)) d FROM ledger WHERE branch_id = ? AND substr(datetime,1,10) < ? AND ref_table <> 'opening_entries'`,
    )
    .get(branch_id, today).d;
  if (lastDay && !closed.days.includes(lastDay))
    add(
      'warn',
      `${lastDay} was not closed`,
      'The counter should count the cash and press Close day every evening.',
      { tab: 'Reports', report: 'exc' },
    );
  // Days the app closed by itself when the date changed, with no cash count (last 7 days).
  const weekAgo = new Date(`${today}T00:00:00`);
  weekAgo.setDate(weekAgo.getDate() - 7);
  const since = `${weekAgo.getFullYear()}-${String(weekAgo.getMonth() + 1).padStart(2, '0')}-${String(weekAgo.getDate()).padStart(2, '0')}`;
  const noCount = autoClosedUncounted(db, branch_id).filter((d) => d >= since);
  if (noCount.length)
    add(
      'warn',
      noCount.length === 1
        ? `${noCount[0]} closed without a cash count`
        : `${noCount.length} days closed without a cash count`,
      `The app closed ${noCount.join(', ')} when the date changed. The counter should count the cash before leaving each evening.`,
      { tab: 'Reports', report: 'exc' },
    );
  const prevMonth = (() => {
    const d = new Date(`${today.slice(0, 7)}-01T00:00:00`);
    d.setMonth(d.getMonth() - 1);
    return d.toISOString().slice(0, 7);
  })();
  const hadEntries = db
    .prepare(
      "SELECT 1 FROM ledger WHERE substr(datetime,1,7) = ? AND ref_table <> 'opening_entries' LIMIT 1",
    )
    .get(prevMonth);
  if (hadEntries && Number(today.slice(8)) > 7 && !closed.months.includes(prevMonth)) {
    add(
      'info',
      `${prevMonth} is still open`,
      'Once its figures are final, close it in Settings → Books so nothing changes it.',
      { tab: 'Settings', settings: 'books' },
    );
  }

  // ---- orders waiting ----
  const stale = db
    .prepare(
      `SELECT kind, count(*) n FROM orders WHERE status = 'open' AND datetime < datetime('now','localtime','-7 days')
        AND (@only IS NULL OR business = @only) GROUP BY kind`,
    )
    .all({ only });
  for (const s of stale)
    add(
      'info',
      `${s.n} ${s.kind === 'sale' ? 'customer' : 'supplier'} order(s) open for over a week`,
      'Close them as done or cancelled.',
      { tab: 'Dashboard' },
    );

  // ---- backups ----
  if (backup) {
    if (backup.last?.problem)
      add('danger', 'The last backup had a problem', backup.last.problem, {
        tab: 'Settings',
        settings: 'pc',
      });
    if (!backup.secondFolder)
      add(
        'warn',
        'Backups are only on this PC',
        'Choose a second folder (USB or another drive) in Settings → This PC.',
        { tab: 'Settings', settings: 'pc' },
      );
    else if (!backup.secondLast || Date.now() - new Date(backup.secondLast) > 7 * 864e5)
      add(
        'warn',
        'No backup copied to the second folder for 7 days',
        `Plug in ${backup.secondFolder} and open the app.`,
        { tab: 'Settings', settings: 'pc' },
      );
  }

  // ---- branch files brought in to this PC ----
  for (const b of branchFiles || []) {
    if (b.daysOld >= 2)
      add(
        'warn',
        `${b.name}: no file for ${b.daysOld} days`,
        `Last file covers up to ${b.lastEntry || '?'}.`,
        { tab: 'Branches' },
      );
  }

  const rank = { danger: 0, warn: 1, info: 2 };
  // stock to order comes before the other warnings, so the short list on Day book shows it
  const order = (a) => rank[a.level] * 2 + (a.open?.stock === 'reorder' ? 0 : 1);
  return out.sort((a, b) => order(a) - order(b));
}

module.exports = { alerts };
