'use strict';
// Reports are worked out once and kept until something is saved (owner, 2026-12-23: the POS must be
// fast and no page may show a loading screen). An answer is used again only while its stamp is the
// same: any write to these books (by this program or another), a newer branch copy, a new Retail
// Plus history or a new day changes the stamp, and everything kept is thrown away.
const fs = require('node:fs');
const path = require('node:path');

// Actions that only read, and whose answer depends on nothing but the books, the question and the
// person asking. (Not here: anything that says "x minutes ago" or looks at the backup folder.)
const KEPT = new Set(
  `ownerReport trace traceLines findDocument traceParties statementOf entry latestDay dayBook dayEnd soldBetween periodBooks cashierShifts
   cashierShift returnsList combined groupProducts accounts exceptions scopeState partyLedger accountAlerts
   partyEvaluation compare cashFlow trialBalance stockValueAt expensesByMonth monthly creditCustomers stockBook
   ageing balancesAsOf accountLedgers allStatements dataHealth branchAccounts customerPurchases historyQuery`
    .split(/\s+/)
    .map((name) => `db:${name}`),
);
const MOST = 200;

function makeAnswers(db, { branchDir, historyPath }) {
  const writes = db.prepare('SELECT total_changes()').pluck();
  const fileStamp = (file) => {
    const st = fs.statSync(file, { throwIfNoEntry: false });
    return st ? `${st.size}.${st.mtimeMs}` : '-';
  };
  const branchFiles = () =>
    fs.existsSync(branchDir)
      ? fs
          .readdirSync(branchDir)
          .filter((f) => /\.sqlite(-wal)?$/.test(f))
          .map((f) => f + fileStamp(path.join(branchDir, f)))
      : [];
  /** The same text = nothing has changed. A few checks look at the clock: at most 10 minutes. */
  const stamp = () =>
    [
      writes.get(),
      db.pragma('data_version', { simple: true }),
      ...branchFiles(),
      fileStamp(historyPath),
      Math.floor(Date.now() / 600000),
      new Date().toDateString(),
    ].join('|');

  let now = null;
  const kept = new Map(); // question → answer, oldest first
  return {
    stamp,
    keeps: (channel) => KEPT.has(channel),
    async answer(channel, args, who, work) {
      const before = stamp();
      if (before !== now) {
        kept.clear();
        now = before;
      }
      const key = JSON.stringify([channel, args, who]);
      if (kept.has(key)) return kept.get(key);
      const data = await work();
      if (stamp() === before && now === before) {
        kept.set(key, data);
        if (kept.size > MOST) kept.delete(kept.keys().next().value);
      }
      return data;
    },
  };
}

module.exports = { makeAnswers };
