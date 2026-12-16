'use strict';
/**
 * Keeps MySQL (phpMyAdmin) the same as every branch this PC receives (owner, 2026-12-16: the
 * online head office; the same day "everything connected to the database": every PC with branch
 * copies). `skip` returns this PC's own branch code, whose rows its own books already fill. Online sync writes each branch's live copy to `branches/<CODE>.sqlite`; when a copy
 * changes, Laravel is told which branch to copy (BooksController / ProductController read the
 * copy themselves, so only "branch QR changed" is sent). Rows are kept apart by `pc_branch`, the
 * branch's own number, exactly as when that branch PC copies its own books.
 * SQLite stays the original: with Laravel or MySQL off, the dashboard works on and MySQL catches up.
 */
const fs = require('node:fs');
const path = require('node:path');

const CODE = /^([A-Za-z0-9-]{1,12})\.sqlite$/;

function startBranchCopiesMySql(
  dir,
  { laravelUrl, laravelToken } = {},
  { every = 5000, skip = () => null } = {},
) {
  if (!laravelUrl || !laravelToken) return null;
  const copied = new Map(); // code → stamp of the copy last sent to MySQL
  let busy = false;
  let closed = false;
  let lastError;
  let waitUntil = 0;

  const send = async (route, body) => {
    const response = await fetch(new URL(route, laravelUrl), {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${laravelToken}`,
      },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(300000),
    });
    if (!response.ok)
      throw Object.assign(new Error('copy failed'), { code: `Laravel HTTP ${response.status}` });
  };

  // A copy has changed when its file (or its write-ahead log) has.
  const stampOf = (file) =>
    [file, `${file}-wal`]
      .map((f) => fs.statSync(f, { throwIfNoEntry: false }))
      .map((st) => (st ? `${st.size}:${st.mtimeMs}` : '-'))
      .join('|');

  async function flush() {
    if (closed || !fs.existsSync(dir)) return true;
    for (const name of fs.readdirSync(dir)) {
      const m = CODE.exec(name);
      if (!m) continue;
      const code = m[1].toUpperCase();
      if (code === String(skip() || '').toUpperCase()) continue;
      const stamp = stampOf(path.join(dir, name));
      if (copied.get(code) === stamp) continue;
      try {
        await send('/api/books/sync', { branch: code, full: !copied.has(code) });
        await send('/api/products/sync', { branch: code });
        copied.set(code, stamp);
        lastError = undefined;
      } catch (error) {
        const why = error.code || error.name;
        if (lastError !== why && !closed)
          console.error(`MySQL copy of branch ${code} will retry (${why}).`);
        lastError = why;
        waitUntil = Date.now() + 15000;
        return false;
      }
    }
    return true;
  }

  const timer = setInterval(async () => {
    if (busy || Date.now() < waitUntil) return;
    busy = true;
    try {
      await flush();
    } finally {
      busy = false;
    }
  }, every);
  if (timer.unref) timer.unref();
  return {
    flush,
    stop() {
      closed = true;
      clearInterval(timer);
    },
  };
}

module.exports = { startBranchCopiesMySql };
