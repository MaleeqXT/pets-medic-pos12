const { readMySqlConfig } = require('./branch-mysql');

/**
 * Keeps the MySQL products table (phpMyAdmin) the same as the product list in the books. SQLite
 * stays the original: with Laravel or MySQL off, the shop works on and the copy catches up later.
 * Laravel reads the books itself (ProductController), so only "the list changed" is sent.
 */
function startProductMySql(db, dataDir, fallbackConfigPath = null) {
  const { laravelUrl, laravelToken } = readMySqlConfig(dataDir, fallbackConfigPath) || {};
  if (!laravelUrl) return null;
  const read = db
    .prepare(
      `SELECT id, code, name, urdu_name, company, category, supplier, unit, cost, sale_price, trade_price,
              low_alert, is_service, business, active, extra,
              (SELECT value FROM settings WHERE key = 'current_branch_id') AS branch
       FROM products ORDER BY id`,
    )
    .raw();
  let queue = Promise.resolve();
  let lastSaved;
  let lastError;
  let closed = false;

  function flush() {
    queue = queue.then(async () => {
      if (closed || !db.open) return false;
      try {
        const list = JSON.stringify(read.all());
        if (list === lastSaved) return true;
        const response = await fetch(new URL('/api/products/sync', laravelUrl), {
          method: 'POST',
          headers: { Accept: 'application/json', Authorization: `Bearer ${laravelToken}` },
          redirect: 'error',
          signal: AbortSignal.timeout(20000),
        });
        if (!response.ok)
          throw Object.assign(new Error('sync failed'), {
            code: `Laravel HTTP ${response.status}`,
          });
        lastSaved = list;
        lastError = undefined;
        return true;
      } catch (error) {
        const code = error.code || error.name;
        if (lastError !== code) console.error(`Product MySQL sync will retry (${code}).`);
        lastError = code;
        return false;
      }
    });
    return queue;
  }

  void flush();
  const timer = setInterval(() => void flush(), 15000).unref();
  return {
    flush,
    stop() {
      closed = true;
      clearInterval(timer);
    },
  };
}

module.exports = { startProductMySql };
