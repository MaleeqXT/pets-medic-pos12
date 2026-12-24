// The books behind the owner's drop-down (owner, 2026-12-24): all businesses, Khosa Traders, The Pets
// Medic with all its branches, or one branch. Every report then reads one read-only set of books:
//
//   openScope(db, dir, { business, branch })
//     null                    this PC's own books are all there is: read them as always
//     { db, places }          a database in memory, filled from the chosen branches' books
//
// Nothing here is ever saved, and nothing in the real books changes. In the joined books
//   - an entry of another branch has its id plus SLOT x the branch's place in the branch list, so
//     two branches' bill 5 stay two bills and docNo still prints the real number (ownId);
//   - an entry of this PC keeps its id; so a screen can still reverse this PC's entries, and an id of
//     another branch is unknown to every action that saves;
//   - a product is one product when business, unit and code (or else name) are the same;
//   - customers, suppliers and staff stay apart per branch, with their own balances.

const Database = require('better-sqlite3');
const branches = require('./branches');
const { PARENT } = require('./bizscope');
const { normUnit } = require('../units');
const { SLOT, ownId } = require('../docnumbers');

const BUSINESSES = ['pets_medic', 'khosa_traders'];
// logs and files of one PC, not figures
const SKIP = new Set(
  'activity_log print_log branch_imports branch_changes branch_deletions export_info sync_info product_changes'.split(
    ' ',
  ),
);
const OWN_ONLY = new Set(['settings', 'branches']); // this PC's
const FIRST = ['products']; // the others point at them
const text = (s) =>
  String(s || '')
    .trim()
    .toLowerCase();

const HERE = 100; // another clinic's entries in this PC's own books: never the same ids as its copy
const slotOf = (db, branchId) =>
  db.prepare('SELECT count(*) FROM branches WHERE id <= ?').pluck().get(branchId);
/** place in the branch list → code, for the screens: { 1: "ST", … } */
const slotCodes = (db) =>
  Object.fromEntries(
    db
      .prepare('SELECT code FROM branches ORDER BY id')
      .pluck()
      .all()
      .flatMap((code, i) => [
        [i + 1, code],
        [i + 1 + HERE, code],
      ]),
  );

const tablesOf = (db) =>
  db
    .prepare(
      "SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    )
    .pluck()
    .all();
const columnsOf = (db, table) =>
  db.prepare("SELECT * FROM pragma_table_info(?, 'main')").all(table);

// Empty tables like the real ones, without their rules: what is copied in was checked when it was saved.
function emptyBooks(db) {
  const out = new Database(':memory:');
  out.pragma('foreign_keys = OFF');
  const tables = tablesOf(db).filter((t) => !SKIP.has(t));
  for (const t of tablesOf(db))
    out.exec(
      `CREATE TABLE "${t}" (${columnsOf(db, t)
        .map((c) => `"${c.name}" ${c.type}${c.pk ? ' PRIMARY KEY' : ''}`)
        .join(', ')})`,
    );
  const indexes = db
    .prepare("SELECT sql FROM main.sqlite_master WHERE type = 'index' AND sql IS NOT NULL")
    .pluck()
    .all();
  for (const sql of indexes) out.exec(sql.replace(/^CREATE UNIQUE INDEX/i, 'CREATE INDEX'));
  out.pragma(`user_version = ${db.pragma('user_version', { simple: true })}`);
  return { out, tables };
}

// Only the chosen business's rows (the same rules as src/db/bizscope.js).
function rowsWhere(table, columns, business, has) {
  if (!business) return '';
  if (table === 'vouchers') return `WHERE business = '${business}' OR to_business = '${business}'`;
  if (columns.includes('business')) return `WHERE business = '${business}'`;
  const parent = PARENT[table];
  return parent && has(parent[1])
    ? `WHERE ${parent[0]} IN (SELECT id FROM "${parent[1]}" WHERE business = '${business}')`
    : '';
}

/** Copies one branch's rows into the joined books. */
function addSource(out, main, tables, source, { home, business, products }) {
  const { db: src, info, self } = source;
  const shift = self ? 0 : SLOT * (slotOf(main, info.branch_id) + (source.kept ? HERE : 0));
  const there = new Set(tablesOf(src));
  const productId = new Map(); // id in that branch → id in the joined books
  const taken = new Set();
  for (const table of [...FIRST, ...tables.filter((t) => !FIRST.includes(t))]) {
    if (OWN_ONLY.has(table) || !there.has(table)) continue;
    const theirs = columnsOf(src, table).map((c) => c.name);
    const columns = columnsOf(main, table)
      .map((c) => c.name)
      .filter((c) => theirs.includes(c));
    const at = (name) => columns.indexOf(name);
    const refs = main
      .prepare('SELECT "from" AS col, "table" AS other FROM pragma_foreign_key_list(?, \'main\')')
      .all(table)
      .filter((r) => r.other !== 'branches' && at(r.col) >= 0);
    const moved = refs.filter((r) => r.other !== 'products').map((r) => at(r.col));
    if (at('ref_id') >= 0) moved.push(at('ref_id'));
    const toProduct = refs.filter((r) => r.other === 'products').map((r) => at(r.col));
    const [id, account, branch, lines] = ['id', 'account', 'branch_id', 'lines'].map(at);
    const insert = out.prepare(
      `INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
    );
    const rows = src
      .prepare(
        `SELECT ${columns.map((c) => `"${c}"`).join(', ')} FROM "${table}" ${rowsWhere(table, columns, business, (t) => there.has(t))}`,
      )
      .raw()
      .iterate();
    for (const row of rows) {
      if (table === 'products') {
        const [biz, unit, code, name] = ['business', 'unit', 'code', 'name'].map((c) => row[at(c)]);
        const kind = `${biz}|${normUnit(unit)}|`;
        const keys = [`${kind}c:${text(code)}`, `${kind}n:${text(name)}`];
        const known = products.get(text(code) ? keys[0] : keys[1]) ?? products.get(keys[1]);
        const mine = row[id];
        // the same branch never has one product twice: two of its own stay two
        if (known != null && !self && !taken.has(known)) {
          productId.set(mine, known);
          taken.add(known);
          continue;
        }
        row[id] = mine + shift;
        productId.set(mine, row[id]);
        taken.add(row[id]);
        for (const k of keys) if (!products.has(k)) products.set(k, row[id]);
        insert.run(row);
        continue;
      }
      if (shift) {
        if (id >= 0) row[id] += shift;
        for (const i of moved) if (row[i] != null) row[i] += shift;
        if (account >= 0 && String(row[account]).startsWith('staff:'))
          row[account] = `staff:${Number(row[account].slice(6)) + shift}`;
        if (table === 'vouchers' && row[lines])
          row[lines] = JSON.stringify(
            JSON.parse(row[lines]).map((l) =>
              l.party_id ? { ...l, party_id: l.party_id + shift } : l,
            ),
          );
      }
      for (const i of toProduct)
        if (row[i] != null) row[i] = productId.get(row[i]) ?? row[i] + shift;
      // stock on hand is counted for the PC's own branch: here that means all the chosen ones
      if (table === 'stock_moves')
        row[branch] =
          row[branch] === info.branch_id ? home : row[branch] === home ? 0 : row[branch];
      insert.run(row);
    }
  }
  return productId;
}

// One product kept in several branches: its cost is the average over what they hold, so quantity x
// cost is worth what the branches' own books say.
function averageCosts(out, used) {
  const parts = new Map();
  for (const { db, info, productId } of used) {
    const qty = new Map(
      db
        .prepare(
          'SELECT product_id, sum(qty_delta) FROM stock_moves WHERE branch_id = ? GROUP BY 1',
        )
        .raw()
        .all(info.branch_id),
    );
    for (const [id, cost] of db.prepare('SELECT id, cost FROM products').raw().iterate()) {
      const joined = productId.get(id);
      if (joined == null) continue;
      if (!parts.has(joined)) parts.set(joined, []);
      parts.get(joined).push({ qty: qty.get(id) || 0, cost: cost || 0 });
    }
  }
  const save = out.prepare('UPDATE products SET cost = ? WHERE id = ?');
  for (const [id, list] of parts) {
    if (list.length < 2) continue;
    const costs = list.map((x) => x.cost);
    const qty = list.reduce((a, x) => a + x.qty, 0);
    const mean = qty ? list.reduce((a, x) => a + x.qty * x.cost, 0) / qty : null;
    const fair = mean != null && mean >= Math.min(...costs) && mean <= Math.max(...costs);
    save.run(fair ? mean : list.find((x) => x.cost)?.cost || 0, id);
  }
}

function build(db, dir, { business, branch }) {
  return branches.withSources(db, branch ? { ...dir, only: branch } : dir, (sources) => {
    const places = sources.map((s) => ({ code: s.info.code, name: s.info.name, self: !!s.self }));
    if (sources.length === 1 && sources[0].self) return { db: null, places };
    const { out, tables } = emptyBooks(db);
    const home = branches.thisBranch(db).id;
    const products = new Map();
    out.transaction(() => {
      for (const table of OWN_ONLY) {
        const columns = columnsOf(db, table).map((c) => c.name);
        const insert = out.prepare(
          `INSERT INTO ${table} (${columns.map((c) => `"${c}"`).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
        );
        for (const row of db.prepare(`SELECT * FROM ${table}`).raw().all()) insert.run(row);
      }
      const used = sources.map((s) => ({
        ...s,
        productId: addSource(out, db, tables, s, { home, business, products }),
      }));
      averageCosts(out, used);
    })();
    out.pragma('query_only = ON');
    return { db: out, places };
  });
}

/** Keeps the last few sets of books until something is saved (stamp = src/main/answers.js). */
function makeScopes() {
  const kept = new Map();
  return {
    open(db, dir, { business = null, branch = null } = {}, stamp = null) {
      const biz = BUSINESSES.includes(business) ? business : null;
      const who = [dir?.business || '', dir?.codes ? [...dir.codes].sort().join() : '*'];
      const key = JSON.stringify([stamp, biz, branch, db.place?.code, ...who]);
      let x = stamp != null && kept.get(key);
      if (x) return x;
      x = build(db, dir, { business: biz, branch: branch || null });
      if (stamp == null) return x;
      // not closed here: a report may still be reading it; it goes when nobody holds it any more
      for (const k of kept.keys()) if (JSON.parse(k)[0] !== stamp) kept.delete(k);
      if (kept.size >= 6) kept.delete(kept.keys().next().value);
      kept.set(key, x);
      return x;
    },
  };
}

module.exports = { makeScopes, slotCodes, slotOf, SLOT, ownId };
