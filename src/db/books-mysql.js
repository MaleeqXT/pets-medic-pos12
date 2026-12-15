/**
 * Keeps a copy of every table of the books in MySQL (phpMyAdmin). SQLite stays the original: with
 * Laravel or MySQL off, the shop works on and the copy catches up later. Laravel reads the books
 * itself (app/Support/BooksCopy.php), so only "something changed" is sent.
 * `practice` = the path of practice books; they go to a MySQL database of their own.
 */
function startBooksMySql(
  db,
  { laravelUrl, laravelToken } = {},
  { practice = null, every = 3000 } = {},
) {
  if (!laravelUrl || !laravelToken) return null;
  // moves when this program writes, and when another program (desktop app, web server) does
  const writes = db.prepare('SELECT total_changes()').pluck();
  const stamp = () => `${writes.get()}:${db.pragma('data_version', { simple: true })}`;
  let queue = Promise.resolve();
  let copied = null; // null = not copied since the start: compare every row once
  let lastError;
  let waitUntil = 0;
  let closed = false;

  function flush() {
    queue = queue.then(async () => {
      if (closed || !db.open) return false;
      try {
        const now = stamp();
        if (now === copied) return true;
        const response = await fetch(new URL('/api/books/sync', laravelUrl), {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Authorization: `Bearer ${laravelToken}`,
          },
          body: JSON.stringify({ full: copied === null, practice }),
          redirect: 'error',
          signal: AbortSignal.timeout(300000),
        });
        if (!response.ok)
          throw Object.assign(new Error('sync failed'), {
            code: `Laravel HTTP ${response.status}`,
          });
        copied = now;
        lastError = undefined;
        return true;
      } catch (error) {
        const code = error.code || error.name;
        if (lastError !== code && !closed)
          console.error(`MySQL copy of the books will retry (${code}).`);
        lastError = code;
        waitUntil = Date.now() + 15000;
        return false;
      }
    });
    return queue;
  }

  let busy = false;
  const timer = setInterval(async () => {
    if (busy || Date.now() < waitUntil) return;
    busy = true;
    await flush();
    busy = false;
  }, every).unref();
  return {
    flush,
    stop() {
      closed = true;
      clearInterval(timer);
    },
  };
}

module.exports = { startBooksMySql };
