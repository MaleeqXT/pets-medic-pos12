// Retail Plus history: a read-only copy of every Retail Plus table, kept in its own SQLite
// file beside the books (retailplus_history.sqlite). Nothing here is ever posted into the
// ledger, so old mistakes cannot leak into the new books. The owner can still look up any
// old bill or account, and the trend report puts the old months next to the new ones.
//
// The folder comes from scripts/export-retailplus.ps1: one CSV per table + manifest.json.

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

// ---------- CSV ----------

/** Parses RFC 4180 CSV (quoted fields, "" escapes, newlines inside quotes). Returns rows of strings. */
function parseCsv(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows = [];
  let row = [],
    field = '',
    i = 0,
    quoted = false;
  while (i < text.length) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"') {
      quoted = true;
      i++;
      continue;
    }
    if (ch === ',') {
      row.push(field);
      field = '';
      i++;
      continue;
    }
    if (ch === '\r') {
      i++;
      continue;
    }
    if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i++;
      continue;
    }
    field += ch;
    i++;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const q = (name) => '"' + String(name).replace(/"/g, '""') + '"';

// ---------- import ----------

/**
 * Loads every CSV in `folder` into a fresh history file. The old file is kept as .previous
 * until the new one is complete, so a failed import never leaves the owner with nothing.
 */
function importFolder(folder, historyPath) {
  const files = fs.readdirSync(folder).filter((f) => f.toLowerCase().endsWith('.csv'));
  if (!files.length)
    throw new Error(
      'No CSV files in that folder. Choose the folder made by "Export Retail Plus data".',
    );
  let manifest = null;
  try {
    manifest = JSON.parse(
      fs.readFileSync(path.join(folder, 'manifest.json'), 'utf8').replace(/^﻿/, ''),
    );
  } catch {
    /* optional */
  }

  const tmp = historyPath + '.new';
  if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  const h = new Database(tmp);
  let tables = 0,
    rows = 0;
  const warnings = [];
  try {
    h.exec('CREATE TABLE _info (key TEXT PRIMARY KEY, value TEXT)');
    for (const file of files) {
      const name = path.basename(file, path.extname(file)).toLowerCase();
      const data = parseCsv(fs.readFileSync(path.join(folder, file), 'utf8'));
      if (!data.length) {
        warnings.push(`${file}: empty`);
        continue;
      }
      const cols = data[0].map((c, i) => (c.trim() || `col${i + 1}`).toLowerCase());
      h.exec(`CREATE TABLE ${q(name)} (${cols.map((c) => q(c) + ' TEXT').join(', ')})`);
      const ins = h.prepare(`INSERT INTO ${q(name)} VALUES (${cols.map(() => '?').join(', ')})`);
      h.transaction(() => {
        for (let r = 1; r < data.length; r++) {
          const vals = data[r];
          if (vals.length === 1 && vals[0] === '') continue;
          if (vals.length !== cols.length) {
            warnings.push(
              `${file} line ${r + 1}: ${vals.length} values for ${cols.length} columns`,
            );
            continue;
          }
          ins.run(vals.map((v) => (v === '' ? null : v)));
          rows++;
        }
      })();
      tables++;
    }
    const info = {
      importedAt: new Date(Date.now() - new Date().getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 19)
        .replace('T', ' '),
      folder,
      tables,
      rows,
      exportedAt: manifest?.exportedAt || null,
      server: manifest?.server || null,
      warnings: warnings.slice(0, 50),
    };
    const range = dateRange(h);
    Object.assign(info, range);
    h.prepare('INSERT INTO _info (key, value) VALUES (?, ?)').run('info', JSON.stringify(info));
    h.close();
    closeHistory(); // the kept-open copy would stop Windows from replacing the file
    if (fs.existsSync(historyPath)) fs.renameSync(historyPath, historyPath + '.previous');
    fs.renameSync(tmp, historyPath);
    return info;
  } catch (e) {
    try {
      h.close();
    } catch {
      /* already closed */
    }
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    throw e;
  }
}

// ---------- reading ----------

// The history file is read-only and changes only when a new export is brought in, but alerts,
// evaluations and statements ask it something for every account (150+ times in a row). Opening
// the file and preparing the same SQL each time took ~3 s on the Khosa Traders books, so one
// connection is kept open with its prepared statements, keyed by the file's size and time.
// `close()` on it does nothing; `closeHistory()` really closes it (before an import replaces the
// file: Windows cannot rename a file that is open).
let opened = null; // { path, key, raw, h }
function fileKey(historyPath) {
  try {
    const st = fs.statSync(historyPath);
    return `${st.mtimeMs}|${st.size}`;
  } catch {
    return null;
  }
}
function closeHistory() {
  if (!opened) return;
  try {
    opened.raw.close();
  } catch {
    /* already closed */
  }
  opened = null;
}
function open(historyPath) {
  const key = fileKey(historyPath);
  if (!key) return null;
  if (opened && opened.path === historyPath && opened.key === key) return opened.h;
  closeHistory();
  const raw = new Database(historyPath, { readonly: true, fileMustExist: true });
  const statements = new Map();
  const h = {
    prepare(sql) {
      let st = statements.get(sql);
      if (!st) {
        st = raw.prepare(sql);
        if (statements.size > 500) statements.clear();
        statements.set(sql, st);
      }
      return st;
    },
    close() {}, // kept open for the next question; see closeHistory
  };
  opened = { path: historyPath, key, raw, h };
  return h;
}
function columns(h, table) {
  try {
    return new Set(
      h
        .prepare(`PRAGMA table_info(${q(table)})`)
        .all()
        .map((c) => c.name),
    );
  } catch {
    return new Set();
  }
}
const has = (h, table, ...cols) => {
  const c = columns(h, table);
  return c.size > 0 && cols.every((x) => c.has(x));
};
const num = (col) => `coalesce(CAST(${col} AS REAL), 0)`;

function dateRange(h) {
  if (!has(h, 'tblsi', 's_date')) return { firstSale: null, lastSale: null };
  const r = h
    .prepare('SELECT min(substr(s_date,1,10)) AS a, max(substr(s_date,1,10)) AS b FROM tblsi')
    .get();
  return { firstSale: r.a, lastSale: r.b };
}

// Each monthly figure: [label, table, date column, amount expression]. Missing tables are skipped.
const MONTHLY = [
  ['sales', 'tblsi', 's_date', 'n_total'],
  ['costOfSales', 'tblsi', 's_date', 't_cost'],
  ['recovered', 'tblcusrecpt', 'cus_date', 'cus_amt'],
  ['purchases', 'tblpi', 'p_date', 'g_total'],
  ['supplierPaid', 'tblsuppay', 'sp_date', 'sp_amt'],
  ['expenses', 'tblacctran', 'v_date', 'v_amt'],
  ['otherIncome', 'tbliacctran', 'v_date', 'v_amt'],
];

/** Month-by-month totals from the Retail Plus copy (all businesses together, as Retail Plus kept them). */
function monthly(historyPath, { to, months = 12 } = {}) {
  const h = open(historyPath);
  if (!h) return null;
  try {
    const out = new Map();
    const used = [];
    for (const [key, table, dcol, acol] of MONTHLY) {
      if (!has(h, table, dcol, acol)) continue;
      used.push(`${key}: ${table}.${acol}`);
      for (const r of h
        .prepare(
          `SELECT substr(${q(dcol)},1,7) AS m, round(sum(${num(q(acol))}), 2) AS v FROM ${q(table)}
          WHERE ${q(dcol)} IS NOT NULL ${to ? 'AND substr(' + q(dcol) + ',1,10) <= @to' : ''} GROUP BY m`,
        )
        .all({ to })) {
        if (!/^\d{4}-\d{2}$/.test(r.m || '')) continue;
        if (!out.has(r.m)) out.set(r.m, { month: r.m });
        out.get(r.m)[key] = r.v;
      }
    }
    if (has(h, 'tblsi', 's_date')) {
      for (const r of h
        .prepare('SELECT substr(s_date,1,7) AS m, count(*) AS n FROM tblsi GROUP BY m')
        .all()) {
        if (out.has(r.m)) out.get(r.m).salesBills = r.n;
      }
    }
    const list = [...out.values()].sort((a, b) => a.month.localeCompare(b.month)).slice(-months);
    for (const m of list) {
      if (m.sales != null && m.costOfSales != null)
        m.grossProfit = Math.round((m.sales - m.costOfSales) * 100) / 100;
      // Only when expenses were found, or "net profit" would just repeat gross profit.
      if (m.grossProfit != null && m.expenses != null)
        m.netProfit = Math.round((m.grossProfit + (m.otherIncome || 0) - m.expenses) * 100) / 100;
    }
    return { months: list, sources: used };
  } finally {
    h.close();
  }
}

/**
 * Totals of the Retail Plus copy between two days (both included). Same sources as `monthly`.
 * Returns null when no history file is loaded.
 */
function rangeTotals(historyPath, { from, to } = {}) {
  const h = open(historyPath);
  if (!h) return null;
  try {
    const out = { from, to };
    const used = [];
    for (const [key, table, dcol, acol] of MONTHLY) {
      if (!has(h, table, dcol, acol)) continue;
      used.push(`${key}: ${table}.${acol}`);
      out[key] =
        h
          .prepare(
            `SELECT round(sum(${num(q(acol))}), 2) AS v FROM ${q(table)}
            WHERE substr(${q(dcol)},1,10) BETWEEN @from AND @to`,
          )
          .get({ from, to }).v || 0;
    }
    if (has(h, 'tblsi', 's_date'))
      out.salesBills = h
        .prepare('SELECT count(*) AS n FROM tblsi WHERE substr(s_date,1,10) BETWEEN @from AND @to')
        .get({ from, to }).n;
    if (out.sales != null && out.costOfSales != null)
      out.grossProfit = Math.round((out.sales - out.costOfSales) * 100) / 100;
    if (out.grossProfit != null && out.expenses != null)
      out.netProfit =
        Math.round((out.grossProfit + (out.otherIncome || 0) - out.expenses) * 100) / 100;
    out.sources = used;
    return out;
  } finally {
    h.close();
  }
}

/**
 * The old-books side of a report over two periods. The new books start the day after `cutoff`
 * (their opening balances are the Retail Plus closing balances of that day), so the old figures
 * cover each period only up to and including the cut-off day. Nothing is posted anywhere.
 *   → null (no history / no cut-off / neither period reaches back) or
 *     { cutoff, cur, prev } where each side is null or rangeTotals of its old part.
 */
function forPeriods(historyPath, cutoff, cur, prev) {
  if (!historyPath || !cutoff || !fs.existsSync(historyPath)) return null;
  const side = (p) => {
    if (!p || !p.from || !p.to || p.from > cutoff) return null;
    const to = p.to < cutoff ? p.to : cutoff;
    const t = rangeTotals(historyPath, { from: p.from, to });
    return t && { ...t, whole: p.to <= cutoff };
  };
  const out = { cutoff, cur: side(cur), prev: side(prev) };
  return out.cur || out.prev ? out : null;
}

/**
 * Look-ups for the history screen.
 *   tables                              every table with its row count
 *   table   { name, search, offset }    any table, 200 rows a page, optional text search
 *   sales   { from, to, search }        old bills with the customer name
 *   invoice { id }                      lines of one old bill
 *   parties { kind: 'customer'|'supplier', search }   with the balance Retail Plus held
 *   ledger  { kind, id }                one customer / supplier ledger from Retail Plus
 */
// The history file never changes after it is imported, so the two small lookups that statements,
// evaluations and alerts repeat for every account (the list of accounts, one account's ledger) are
// kept in memory, keyed by the file's size and time. A new import is a new key.
const MEMO = new Map();
function query(historyPath, what, opts = {}) {
  if (what !== 'parties' && what !== 'ledger') return queryNow(historyPath, what, opts);
  let st = null;
  try {
    st = fs.statSync(historyPath);
  } catch {
    st = null;
  }
  if (!st) return queryNow(historyPath, what, opts);
  const key = `${historyPath}|${st.mtimeMs}|${st.size}|${what}|${JSON.stringify(opts)}`;
  if (!MEMO.has(key)) {
    if (MEMO.size > 3000) MEMO.clear();
    MEMO.set(key, queryNow(historyPath, what, opts));
  }
  return MEMO.get(key).map((r) => ({ ...r }));
}
function queryNow(historyPath, what, opts = {}) {
  const h = open(historyPath);
  if (!h) throw new Error('No Retail Plus history imported yet (Settings → Retail Plus history).');
  try {
    if (what === 'tables') {
      return h
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name <> '_info' ORDER BY name",
        )
        .all()
        .map((t) => ({
          name: t.name,
          rows: h.prepare(`SELECT count(*) AS n FROM ${q(t.name)}`).get().n,
        }));
    }
    if (what === 'table') {
      const cols = [...columns(h, opts.name)];
      if (!cols.length) throw new Error(`No table "${opts.name}"`);
      const search = String(opts.search || '').trim();
      const where = search ? 'WHERE ' + cols.map((c) => `${q(c)} LIKE @s`).join(' OR ') : '';
      const total = h
        .prepare(`SELECT count(*) AS n FROM ${q(opts.name)} ${where}`)
        .get({ s: `%${search}%` }).n;
      const rows = h
        .prepare(`SELECT * FROM ${q(opts.name)} ${where} LIMIT 200 OFFSET @o`)
        .all({ s: `%${search}%`, o: Number(opts.offset) || 0 });
      return { columns: cols, rows, total };
    }
    if (what === 'sales') {
      if (!has(h, 'tblsi', 's_id', 's_date', 'n_total'))
        throw new Error('This export has no sales table (tblsi)');
      const cus = has(h, 'tblcus', 'cus_id', 'cus_name');
      return h
        .prepare(
          `SELECT s.s_id AS bill, substr(s.s_date,1,10) AS date, ${has(h, 'tblsi', 's_time') ? 's.s_time' : "''"} AS time,
          ${cus ? "coalesce(c.cus_name, '')" : "''"} AS customer, ${has(h, 'tblsi', 'wc_name') ? "coalesce(s.wc_name,'')" : "''"} AS walk_in,
          ${has(h, 'tblsi', 'mop') ? 's.mop' : "''"} AS method, ${num('s.n_total')} AS total,
          ${has(h, 'tblsi', 'rec') ? num('s.rec') : 'NULL'} AS received, ${has(h, 'tblsi', 'bal') ? num('s.bal') : 'NULL'} AS balance
        FROM tblsi s ${cus ? 'LEFT JOIN tblcus c ON c.cus_id = s.cus_id' : ''}
        WHERE substr(s.s_date,1,10) BETWEEN @from AND @to
          ${opts.search ? `AND (s.s_id = @search ${cus ? 'OR c.cus_name LIKE @like' : ''})` : ''}
        ORDER BY s.s_date DESC, CAST(s.s_id AS INTEGER) DESC LIMIT 1000`,
        )
        .all({
          from: opts.from || '0000-01-01',
          to: opts.to || '9999-12-31',
          search: String(opts.search || ''),
          like: `%${opts.search || ''}%`,
        });
    }
    if (what === 'invoice') {
      if (!has(h, 'tblsdetail', 's_id', 'p_code', 'qty'))
        throw new Error('This export has no sale lines (tblsdetail)');
      const pro = has(h, 'tblpro', 'p_code', 'p_nameeng');
      return h
        .prepare(
          `SELECT d.p_code AS code, ${pro ? 'p.p_nameeng' : "''"} AS product, ${num('d.qty')} AS qty,
          ${has(h, 'tblsdetail', 's_price') ? num('d.s_price') : 'NULL'} AS price, ${has(h, 'tblsdetail', 'total_dis') ? num('d.total_dis') : '0'} AS discount,
          ${has(h, 'tblsdetail', 'l_total') ? num('d.l_total') : 'NULL'} AS amount
        FROM tblsdetail d ${pro ? 'LEFT JOIN tblpro p ON p.p_code = d.p_code' : ''} WHERE d.s_id = @id`,
        )
        .all({ id: String(opts.id) });
    }
    if (what === 'parties') {
      const sup = opts.kind === 'supplier';
      const [t, id, name, led] = sup
        ? ['tblsupp', 'sup_id', 'sup_name', 'tblsupleadger']
        : ['tblcus', 'cus_id', 'cus_name', 'tblcleadger'];
      if (!has(h, t, id, name))
        throw new Error(`This export has no ${sup ? 'supplier' : 'customer'} table`);
      const ledOk = has(h, led, 'dr', 'cr') && (has(h, led, 'c_id') || has(h, led, 's_id'));
      const key = has(h, led, 'c_id') ? 'c_id' : 's_id';
      return h
        .prepare(
          `SELECT p.${id} AS id, p.${name} AS name,
          ${ledOk ? `(SELECT round(sum(${num('dr')}) - sum(${num('cr')}), 2) FROM ${led} l WHERE l.${key} = p.${id})` : 'NULL'} AS balance
        FROM ${t} p ${opts.search ? `WHERE p.${name} LIKE @like` : ''} ORDER BY p.${name}`,
        )
        .all({ like: `%${opts.search || ''}%` });
    }
    if (what === 'customerLines') {
      // every line of every old bill of one Retail Plus customer (for the purchase history)
      if (
        !has(h, 'tblsi', 's_id', 's_date', 'cus_id') ||
        !has(h, 'tblsdetail', 's_id', 'p_code', 'qty')
      )
        throw new Error('This export has no sales tables (tblsi, tblsdetail)');
      const pro = has(h, 'tblpro', 'p_code', 'p_nameeng');
      return h
        .prepare(
          `SELECT s.s_id AS bill, substr(s.s_date,1,10) AS date,
          ${has(h, 'tblsi', 'wc_name') ? "trim(coalesce(s.wc_name,''))" : "''"} AS taken_by,
          ${has(h, 'tblsi', 'mop') ? "coalesce(s.mop,'')" : "''"} AS method,
          d.p_code AS code, ${pro ? "coalesce(p.p_nameeng, 'Item ' || d.p_code)" : "'Item ' || d.p_code"} AS product,
          ${num('d.qty')} AS qty, ${has(h, 'tblsdetail', 's_price') ? num('d.s_price') : 'NULL'} AS price,
          ${has(h, 'tblsdetail', 'l_total') ? num('d.l_total') : `${num('d.qty')} * ${num('d.s_price')}`} AS amount
        FROM tblsi s JOIN tblsdetail d ON d.s_id = s.s_id
          ${pro ? 'LEFT JOIN tblpro p ON p.p_code = d.p_code' : ''}
        WHERE s.cus_id = @id AND substr(s.s_date,1,10) BETWEEN @from AND @to
        ORDER BY s.s_date, CAST(s.s_id AS INTEGER), d.rowid`,
        )
        .all({ id: String(opts.id), from: opts.from || '0000-01-01', to: opts.to || '9999-12-31' });
    }
    if (what === 'ledger') {
      const led = opts.kind === 'supplier' ? 'tblsupleadger' : 'tblcleadger';
      const cols = columns(h, led);
      const key = cols.has('c_id') ? 'c_id' : 's_id';
      if (!cols.size) throw new Error(`This export has no ${led}`);
      let run = 0;
      return h
        .prepare(
          `SELECT * FROM ${led} WHERE ${key} = @id ORDER BY ${cols.has('v_date') ? 'v_date' : 'rowid'}, rowid`,
        )
        .all({ id: String(opts.id) })
        .map((r) => {
          run = Math.round((run + Number(r.dr || 0) - Number(r.cr || 0)) * 100) / 100;
          return { ...r, running: run };
        });
    }
    throw new Error(`Unknown history query "${what}"`);
  } finally {
    h.close();
  }
}

module.exports = { parseCsv, importFolder, monthly, query, rangeTotals, forPeriods, closeHistory };
