const fs = require('node:fs');
const path = require('node:path');
const { createConnection } = require('mysql2/promise');

// branch-mysql.json next to the books, else the project's own; null when there is none.
function readMySqlConfig(dataDir, fallbackConfigPath = null) {
  const dataConfigPath = path.join(dataDir, 'branch-mysql.json');
  const configPath = fs.existsSync(dataConfigPath) ? dataConfigPath : fallbackConfigPath;
  if (!configPath || !fs.existsSync(configPath)) return null;
  return JSON.parse(fs.readFileSync(configPath, 'utf8'));
}

function startBranchMySql(db, dataDir, fallbackConfigPath = null) {
  const config = readMySqlConfig(dataDir, fallbackConfigPath);
  if (!config) return null;

  const { host, port, user, password, database, serverPublicKey, laravelUrl, laravelToken } =
    config;
  const mysqlConfig = {
    host,
    port,
    user,
    password,
    database,
    serverPublicKey,
    connectTimeout: 3000,
  };
  const readBranches = db.prepare('SELECT id, name, code, business FROM branches ORDER BY id');
  const readRemoved = db.prepare(`SELECT d.id FROM branch_deletions d
    WHERE NOT EXISTS (SELECT 1 FROM branches b WHERE b.id = d.id) ORDER BY d.id`);
  const readSnapshot = db.transaction(() => ({
    rows: readBranches.raw().all(),
    removed: readRemoved.pluck().all(),
  }));
  let queue = Promise.resolve();
  let lastSaved;
  let lastError;
  let closed = false;

  // The SQLite rows are the durable source for retries. Publish the whole small catalogue
  // on startup and whenever it changes, including changes made by another POS process.
  function flush(force = false) {
    queue = queue.then(async () => {
      if (closed || !db.open) return false;
      let connection;
      try {
        if (!force && JSON.stringify(readSnapshot()) === lastSaved) return true;
        if (laravelUrl) {
          const response = await fetch(new URL('/api/branches/sync', laravelUrl), {
            method: 'POST',
            headers: { Accept: 'application/json', Authorization: `Bearer ${laravelToken}` },
            redirect: 'error',
            signal: AbortSignal.timeout(12000),
          });
          if (!response.ok) {
            throw Object.assign(new Error('Laravel branch sync failed'), {
              code: `Laravel HTTP ${response.status}`,
            });
          }
          const { rows, removed } = await response.json();
          // Laravel reads SQLite after acquiring the MySQL lock. Cache the snapshot it committed.
          lastSaved = JSON.stringify({ rows, removed });
          lastError = undefined;
          return true;
        }
        connection = await createConnection(mysqlConfig);
        const query = (sql, values) => connection.query({ sql, timeout: 5000 }, values);
        // Serialize the mirror across the web server and desktop app before reading SQLite.
        const [[{ locked }]] = await query('SELECT GET_LOCK(?, 4) AS locked', [database]);
        if (!locked) throw new Error('MySQL branch table is busy');
        if (closed) return false;
        const snapshot = readSnapshot();
        const { rows, removed } = snapshot;
        await query('START TRANSACTION');
        if (removed.length) await query('DELETE FROM branches WHERE id IN (?)', [removed]);
        if (rows.length) {
          await query(
            `INSERT INTO branches (id, name, code, business) VALUES ?
              ON DUPLICATE KEY UPDATE name = VALUES(name), code = VALUES(code), business = VALUES(business)`,
            [rows],
          );
        }
        await query('COMMIT');
        lastSaved = JSON.stringify(snapshot);
        lastError = undefined;
        return true;
      } catch (error) {
        const code = error.code || error.name;
        if (lastError !== code) console.error(`Branch MySQL sync will retry (${code}).`);
        lastError = code;
        return false;
      } finally {
        connection?.destroy();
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

module.exports = { readMySqlConfig, startBranchMySql };
