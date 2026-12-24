// Branch files: how each branch PC sends its books to the others, and how any PC (usually the
// owner's, at Satellite Town) reads them all together.
//
// A branch file is a complete, read-only copy of that PC's database (SQLite, made with
// VACUUM INTO) plus an export_info table saying which branch, when, and up to which entry.
// Since 0.2.43 (owner, 2026-12-07) it travels as an Excel workbook (.xlsx): formatted sheets of
// the day for people, and the database itself, gzipped, base64 and checksummed, in a
// "veryHidden" sheet for the app. Editing the visible sheets changes nothing the app reads; a
// changed or damaged data sheet fails the checksum and is refused. Old .pmbranch files still load.
// The receiving PC keeps the newest file per branch in userData/branches/<CODE>.sqlite (the one
// before it as <CODE>.previous.sqlite) and never copies its rows into its own books: the
// combined reports read every file side by side, so nothing can be imported twice and each
// branch's books stay exactly as that branch recorded them.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const { migrate } = require('./connection');
const { openBooks } = require('./bizscope');
const { getSetting, setSetting } = require('./state');
const reports = require('./reports');

const FORMAT = 'petsmedic-branch-v1';
const EXT = '.pmbranch';

function localNow() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 23)
    .replace('T', ' '); // with milliseconds
}
const daysBetween = (a, b) =>
  Math.floor((new Date(b.slice(0, 10)) - new Date(a.slice(0, 10))) / 864e5);
const thisBranch = (db) => {
  const id = Number(getSetting(db, 'current_branch_id', '1'));
  return (
    db.prepare('SELECT id, name, code FROM branches WHERE id = ?').get(id) || {
      id,
      name: `Branch ${id}`,
      code: `B${id}`,
    }
  );
};

// The Pets Medic's branch on this PC (setting `pm_branch`, owner 2026-12-23): a clinic's code, or '*' =
// all of them; null = never chosen. A PC whose own branch is Khosa Traders may work for The Pets Medic
// too: its clinic entries then go by this name, never by Khosa Traders'. Document numbers keep the PC's
// own branch, so two PCs can never make the same number.
const PETS = 'pets_medic',
  KHOSA = 'khosa_traders';
const homeBusiness = (db, id) =>
  db.prepare('SELECT business FROM branches WHERE id = ?').pluck().get(id) || null;
const clinicSetting = (db) => {
  const code = getSetting(db, 'pm_branch', null);
  if (code || !lockedBySetting(db)) return code || null;
  const me = thisBranch(db); // a clinic's own PC, locked to it
  return homeBusiness(db, me.id) === PETS ? me.code : null;
};
/** What this PC is called on the pages and papers of one business. */
function placeName(db, business, noClinic = 'All branches') {
  const me = thisBranch(db);
  const home = homeBusiness(db, me.id);
  if (!business || !home || home === business) return me.name;
  if (business === KHOSA) return 'Khosa Traders';
  const code = clinicSetting(db);
  return (
    (code && db.prepare('SELECT name FROM branches WHERE code = ?').pluck().get(code)) || noClinic
  );
}
/** The books as one business sees them (dir.view): books of the other business that hold none of its
 *  entries are left out, and the rest go by their clinic's name. */
function viewSources(db, sources, dir) {
  // one branch picked in the owner's drop-down: its books and nothing else
  if (dir?.only) sources = sources.filter((s) => isBranch(db, s, dir.only));
  return businessSources(db, sources, dir?.view);
}
// A PC of the other business that is set to a clinic counts as that clinic.
const isBranch = (db, s, code) =>
  s.info.code === code ||
  s.info.clinic === code ||
  (s.self && homeBusiness(db, s.info.branch_id) !== PETS && clinicSetting(db) === code);
function businessSources(db, sources, business) {
  if (!business) return sources;
  const home = (s) => homeBusiness(db, s.info.branch_id);
  const names = new Set(sources.filter((s) => home(s) === business).map((s) => s.info.name));
  const others = sources.some((s) => !s.self && home(s) === business);
  return sources.flatMap((s) => {
    if (s.kept && business !== PETS) return []; // only another clinic's entries in these books
    if (!home(s) || home(s) === business) return [s];
    const used = s.db.prepare('SELECT 1 FROM ledger WHERE business = ? LIMIT 1').get(business);
    if (!used && (!s.self || others)) return []; // with no other books, this PC's own (empty) page
    const where = s.self || s.kept ? 'this PC' : 'other PC';
    let name = placeName(s.db, business, s.self ? 'This PC' : 'Other PC');
    if (names.has(name)) name += ` (${where})`;
    return [{ ...s, info: { ...s.info, name } }];
  });
}

// The online "head office" copy (owner, 2026-12-16): it keeps no books of its own (no entries are
// made there) and shows only the branches it receives over online sync. Setting `head_office` = '1'.
const isHeadOffice = (db) => getSetting(db, 'head_office', '0') === '1';
// This PC's own books as a source, or none on the head office (its empty books are not a branch).
const selfSources = (db, me) =>
  isHeadOffice(db)
    ? []
    : [
        {
          db,
          self: true,
          info: {
            branch_id: me.id,
            code: me.code,
            name: me.name,
            exported_at: null,
            last_entry: lastEntry(db),
          },
        },
      ];
// A stored branch copy is skipped when it is this PC's own branch (never on the head office).
const ownCopy = (db, me, info) =>
  !isHeadOffice(db) && info.branch_id === (db.place ? db.place.homeId : me.id);

/** This PC's books, the other clinics' entries in them, and the newest copy of every other branch. */
function allSources(db, dir) {
  const me = thisBranch(db);
  const here = selfSources(db, me);
  for (const s of db.siblings ? db.siblings() : [])
    if (!dir?.codes || dir.codes.has(s.info.clinic)) here.push(s);
  const codes = new Set(here.map((s) => s.info.code));
  const sources = [...here];
  for (const { file, info } of storedFiles(dir, db)) {
    if (ownCopy(db, me, info)) continue;
    const { mtimeMs, size } = fs.statSync(file);
    const version = [file, mtimeMs, size, dir?.business || ''].join('|');
    // entries of that clinic were made on this PC too: two sets of books, two names
    const twice = codes.has(info.code)
      ? { code: `${info.code}.pc`, clinic: info.code, name: `${info.name} (other PC)` }
      : {};
    sources.push({ db: openCopy(dir, file), info: { ...info, ...twice }, version });
  }
  return sources;
}
const closeSources = (sources) => {
  for (const s of sources) if (!s.self && !s.kept) s.db.close();
};

function branchFields({ business, name, code } = {}) {
  if (business !== 'pets_medic' && business !== 'khosa_traders')
    throw new Error('Choose a business for the branch');
  name = typeof name === 'string' ? name.trim() : '';
  code = typeof code === 'string' ? code.trim().toUpperCase() : '';
  if (!name || name.length > 80) throw new Error('Enter a branch name of up to 80 characters');
  if (!/^[A-Z](?:[A-Z0-9]|-(?=[A-Z0-9])){1,7}$/.test(code))
    throw new Error(
      'Use 2 to 8 characters for the branch code. Start with a letter and put dashes between letters or numbers.',
    );

  // Branch files and transfers carry the numeric ID. The same business and code get the
  // same ID on every PC, regardless of the order branches were registered.
  const key = (business === 'pets_medic' ? '1' : '2') + code;
  // Encode dashes as a 37th digit above the entire range of existing base-36 IDs.
  const id = code.includes('-')
    ? 36 ** 9 +
      [...key].reduce((value, char) => value * 37 + (char === '-' ? 36 : parseInt(char, 36)), 0)
    : parseInt(key, 36);
  return { id, name, code, business };
}

function checkBranchDuplicates(db, { name, code }, exceptId = 0) {
  if (
    db
      .prepare('SELECT 1 FROM branches WHERE code = ? COLLATE NOCASE AND id <> ?')
      .get(code, exceptId)
  )
    throw new Error('Another branch already uses this code');
  if (
    db
      .prepare('SELECT 1 FROM branches WHERE name = ? COLLATE NOCASE AND id <> ?')
      .get(name, exceptId)
  )
    throw new Error('Another branch already uses this name');
}

function createBranch(db, fields) {
  const branch = branchFields(fields);
  return db
    .transaction(() => {
      checkBranchDuplicates(db, branch);
      db.prepare(
        'INSERT INTO branches (id, name, code, business) VALUES (@id, @name, @code, @business)',
      ).run(branch);
      return branch;
    })
    .immediate();
}

function registeredBranch(db, id) {
  const branch = db
    .prepare('SELECT id, name, code, business FROM branches WHERE id = ?')
    .get(Number(id));
  if (!branch) throw new Error('This branch is no longer in the list');
  return branch;
}

function checkBranchCanChangeIdentity(db, branch, dir) {
  if (branch.id === thisBranch(db).id) throw new Error('This PC is using this branch');
  if (
    dir &&
    ['.sqlite', '.previous.sqlite', '.sqlite.building'].some((ext) =>
      fs.existsSync(path.join(dir, branch.code + ext)),
    )
  )
    throw new Error('This branch has reports or an online sync in progress');
}

function updateBranch(db, id, fields, dir) {
  const next = branchFields(fields);
  return db
    .transaction(() => {
      const current = registeredBranch(db, id);
      const changingIdentity = current.code !== next.code || current.business !== next.business;
      if (changingIdentity) checkBranchCanChangeIdentity(db, current, dir);
      else next.id = current.id;
      checkBranchDuplicates(db, next, current.id);
      try {
        db.prepare(
          'UPDATE branches SET id = @id, name = @name, code = @code, business = @business WHERE id = @oldId',
        ).run({ ...next, oldId: current.id });
      } catch (error) {
        if (error.code === 'SQLITE_CONSTRAINT_FOREIGNKEY')
          throw new Error('This branch has saved entries or assignments. You can change its name.');
        throw error;
      }
      if (next.id !== current.id)
        db.prepare('INSERT OR IGNORE INTO branch_deletions (id) VALUES (?)').run(current.id);
      return next;
    })
    .immediate();
}

function deleteBranch(db, id, dir) {
  return db
    .transaction(() => {
      const branch = registeredBranch(db, id);
      checkBranchCanChangeIdentity(db, branch, dir);
      try {
        db.prepare('DELETE FROM branches WHERE id = ?').run(branch.id);
      } catch (error) {
        if (error.code === 'SQLITE_CONSTRAINT_FOREIGNKEY')
          throw new Error('This branch has saved entries or assignments and cannot be deleted');
        throw error;
      }
      db.prepare('INSERT OR IGNORE INTO branch_deletions (id) VALUES (?)').run(branch.id);
      return branch;
    })
    .immediate();
}

function lastEntry(db) {
  return (
    db.prepare("SELECT max(datetime) d FROM ledger WHERE ref_table <> 'opening_entries'").get().d ||
    null
  );
}

// ---------- at the branch: write the file ----------
const DATA_SHEET = 'PM branch data';
const CHUNK = 30000; // characters per cell (Excel allows 32,767)
const isXlsx = (file) => /\.xlsx$/i.test(String(file));
const tmpFile = (tag) =>
  path.join(
    os.tmpdir(),
    `pmbranch-${tag}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`,
  );

/**
 * Writes the branch file. outFile ending .xlsx = the Excel branch file (opts.sheets / title /
 * subtitle / business are the visible sheets, as for writeWorkbook); anything else = the plain
 * SQLite copy (.pmbranch, as before).
 */
function exportBranchFile(db, outFile, opts = {}) {
  if (!isXlsx(outFile)) return exportSqlite(db, outFile, opts);
  const tmp = tmpFile('out');
  try {
    const info = exportSqlite(db, tmp, opts);
    const raw = fs.readFileSync(tmp);
    const packed = zlib.gzipSync(raw, { level: 9 }).toString('base64');
    const rows = [
      ['Pets Medic POS branch data. The app reads this sheet; do not edit it.'],
      ['format', FORMAT],
      ['info', JSON.stringify(info)],
      ['sha256', crypto.createHash('sha256').update(raw).digest('hex')],
      ['bytes', String(raw.length)],
    ];
    for (let i = 0; i < packed.length; i += CHUNK) rows.push(['part', packed.slice(i, i + CHUNK)]);
    const W = require('./workbook');
    const part = `${outFile}.part`;
    W.writeWorkbook(part, opts.sheets || {}, {
      business: opts.business,
      title: opts.title,
      subtitle: opts.subtitle,
      hidden: [{ name: DATA_SHEET, rows }],
    });
    if (fs.existsSync(outFile)) fs.unlinkSync(outFile);
    fs.renameSync(part, outFile);
    return info;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/** The database packed in an Excel branch file, written to a temp .sqlite (caller removes it). */
function sqliteFromXlsx(file) {
  const XLSX = require('xlsx');
  let ws;
  try {
    ws = XLSX.readFile(file, { sheets: [DATA_SHEET] }).Sheets[DATA_SHEET];
  } catch {
    throw new Error('This is not a branch file');
  }
  if (!ws)
    throw new Error(
      'This Excel file is not a branch file (it has no app data inside). Use the file saved with "Save day files" or "Send branch file".',
    );
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
  const get = (k) => rows.find((r) => r[0] === k)?.[1];
  if (get('format') !== FORMAT) throw new Error('This is not a branch file');
  let raw;
  try {
    const packed = rows
      .filter((r) => r[0] === 'part')
      .map((r) => String(r[1]))
      .join('');
    raw = zlib.gunzipSync(Buffer.from(packed, 'base64'));
  } catch {
    raw = null;
  }
  if (
    !raw ||
    String(raw.length) !== String(get('bytes')) ||
    crypto.createHash('sha256').update(raw).digest('hex') !== get('sha256')
  )
    throw new Error(
      'This branch file was changed or damaged after it was saved. Ask the branch to save it again.',
    );
  const tmp = tmpFile('in');
  fs.writeFileSync(tmp, raw);
  return tmp;
}

function exportSqlite(db, outFile, { appVersion } = {}) {
  const tmp = `${outFile}.part`;
  if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
  const info = branchInfo(db, { appVersion });
  const x = new Database(tmp);
  try {
    x.exec('CREATE TABLE export_info (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    x.prepare("INSERT INTO export_info (key, value) VALUES ('info', ?)").run(JSON.stringify(info));
  } finally {
    x.close();
  }
  if (fs.existsSync(outFile)) fs.unlinkSync(outFile);
  fs.renameSync(tmp, outFile);
  return info;
}

// What a branch file says about the books in it: which branch, when, last entry, last closed
// day, counts. Also written into the live copies kept by online sync (src/db/sync.js).
function branchInfo(db, { appVersion, exportedAt } = {}) {
  const b = thisBranch(db);
  const lastClosed = db
    .prepare('SELECT day, action FROM day_closes WHERE branch_id = ? ORDER BY id DESC')
    .all(b.id);
  const closedDays = new Set();
  for (const r of lastClosed.slice().reverse())
    r.action === 'close' ? closedDays.add(r.day) : closedDays.delete(r.day);
  return {
    format: FORMAT,
    branch_id: b.id,
    code: b.code,
    name: b.name,
    exported_at: exportedAt || localNow(),
    last_entry: lastEntry(db),
    last_closed_day: [...closedDays].sort().pop() || null,
    schema: db.pragma('user_version', { simple: true }),
    app: appVersion || null,
    counts: Object.fromEntries(
      ['sales', 'opd', 'expenses', 'payments', 'purchases', 'stock_transfers', 'ledger'].map(
        (t) => [t, db.prepare(`SELECT count(*) n FROM ${t}`).get().n],
      ),
    ),
  };
}
const suggestedName = (db) => `${thisBranch(db).code}_${localNow().slice(0, 10)}${EXT}`;
// Branch files are saved as Excel since 0.2.43; .pmbranch is still read.
const XLSX_EXT = '.xlsx';

// ---------- at the receiving PC: read and keep the file ----------
function readInfo(file) {
  if (isXlsx(file)) {
    const tmp = sqliteFromXlsx(file);
    try {
      return readInfo(tmp);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }
  let x;
  try {
    x = new Database(file, { readonly: true, fileMustExist: true });
  } catch {
    throw new Error('This is not a branch file');
  }
  try {
    const has = x
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'export_info'")
      .get();
    const row = has && x.prepare("SELECT value FROM export_info WHERE key = 'info'").get();
    const info = row ? JSON.parse(row.value) : null;
    if (!info || info.format !== FORMAT)
      throw new Error('This is not a branch file (made with "Send branch file")');
    // files sent before v12 (2026-12-06) still carry the old spelling
    if (info.branch_id === 2 && info.name === 'Queen Road') info.name = 'Queens Road';
    return info;
  } catch (e) {
    if (/not a branch file/.test(e.message)) throw e;
    throw new Error('This is not a branch file');
  } finally {
    x.close();
  }
}

// Which branches a person may see (owner, 2026-12-19). Every report that reads the other
// branches' books gets them through storedFiles, so giving it limitTo(dir, codes) in place of the
// folder hides the rest everywhere. codes = null: all of them. This PC's own books always show.
// business: an account that works for one business only sees that business's branches, and their
// books are opened with that business's rows only (src/db/bizscope.js).
const limitTo = (dir, codes, business = null, view = business) => ({
  dir,
  view, // the business being looked at: names and leaves out books (viewSources)
  codes: codes && new Set(codes),
  business,
});
const ofBusiness = (dir, db, code) =>
  !dir?.business ||
  db.prepare('SELECT business FROM branches WHERE code = ?').pluck().get(code) === dir.business;
const maySee = (dir, db, code) =>
  ((!dir?.codes || dir.codes.has(code)) && ofBusiness(dir, db, code)) ||
  (!isHeadOffice(db) && thisBranch(db).code === code);
const openCopy = (dir, file) => openBooks(file, dir?.business);

function storedFiles(folder, db) {
  const dir = folder.dir || folder;
  if (!fs.existsSync(dir)) return [];
  const currentName = db?.prepare('SELECT name FROM branches WHERE id = ? AND code = ?');
  return fs
    .readdirSync(dir)
    .filter((f) => /^[A-Za-z0-9-]+\.sqlite$/.test(f))
    .map((f) => {
      const file = path.join(dir, f);
      try {
        const info = readInfo(file);
        info.name = currentName?.get(info.branch_id, info.code)?.name ?? info.name;
        return { file, info };
      } catch {
        return null;
      }
    })
    .filter(
      (f) =>
        f &&
        (!folder.codes || folder.codes.has(f.info.code)) &&
        (!folder.only || folder.only === f.info.code) &&
        ofBusiness(folder, db, f.info.code),
    );
}

function importBranchFile(
  db,
  ctx,
  file,
  dir,
  { allowOlder = false, fileName = null, maySee = () => true } = {},
) {
  if (isXlsx(file)) {
    const tmp = sqliteFromXlsx(file);
    try {
      return importBranchFile(db, ctx, tmp, dir, {
        allowOlder,
        fileName: path.basename(file),
        maySee,
      });
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }
  const info = readInfo(file);
  const me = thisBranch(db);
  if (ownCopy(db, me, info))
    throw new Error(`This file is from ${me.name} — this PC. Bring files from the other branches.`);
  const known = db.prepare('SELECT id, name, code FROM branches WHERE id = ?').get(info.branch_id);
  if (!known || known.code !== info.code)
    throw new Error(`Unknown branch in the file (${info.name})`);
  if (!maySee(known.code)) throw new Error(`You do not have access to ${known.name}.`);
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, `${known.code}.sqlite`);
  const current = fs.existsSync(target) ? readInfo(target) : null;
  if (current && current.exported_at === info.exported_at)
    throw new Error(`This ${known.name} file is already in (made ${info.exported_at}).`);
  if (current && current.exported_at > info.exported_at && !allowOlder) {
    const err = new Error(
      `This ${known.name} file (made ${info.exported_at}) is OLDER than the one already in (made ${current.exported_at}).`,
    );
    err.older = true;
    throw err;
  }
  // Work on a copy; bring an older app's file up to this app's schema (never the other way).
  const incoming = path.join(dir, `${known.code}.incoming.sqlite`);
  fs.copyFileSync(file, incoming);
  try {
    const x = new Database(incoming);
    try {
      migrate(x);
      x.pragma('journal_mode = DELETE');
    } finally {
      x.close();
    }
  } catch (e) {
    fs.rmSync(incoming, { force: true });
    throw new Error(
      /newer than this app/.test(e.message)
        ? `${known.name} has a newer app version. Update this PC first (Settings → Update).`
        : `The file could not be read: ${e.message}`,
    );
  }
  if (current) fs.copyFileSync(target, path.join(dir, `${known.code}.previous.sqlite`));
  fs.renameSync(incoming, target);
  db.prepare(
    'INSERT INTO branch_imports (user_id, branch_id, file_name, exported_at, last_entry, info) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(
    ctx.user_id ?? null,
    info.branch_id,
    fileName || path.basename(file),
    info.exported_at,
    info.last_entry,
    JSON.stringify(info),
  );
  return { ...info, replaced: current ? current.exported_at : null };
}

// For the owner's alerts: how old each branch's latest file is.
function fileStatus(dir, db) {
  const today = localNow();
  return storedFiles(dir, db).map(({ info }) => ({
    code: info.code,
    name: info.name,
    exportedAt: info.exported_at,
    lastEntry: info.last_entry,
    lastClosedDay: info.last_closed_day,
    daysOld: daysBetween(info.exported_at, today),
  }));
}

// ---------- combined books ----------
const BS_KEYS = [
  'cash',
  'inventory',
  'receivables',
  'supplierAdvances',
  'staffAdvances',
  'owedToStaff',
  'payables',
  'goodsReceived',
  'customerAdvances',
  'dueFromOtherBusiness',
  'dueToOtherBusiness',
  'dueFromBranches',
  'dueToBranches',
  'assets',
  'liabilities',
  'capitalAfterDrawings',
  'netProfit',
  'difference',
];
const r2 = (n) => Math.round(n * 100) / 100;

function addInto(total, part) {
  for (const [k, v] of Object.entries(part)) {
    if (typeof v === 'number') total[k] = r2((total[k] || 0) + v);
    else if (v && typeof v === 'object' && !Array.isArray(v))
      addInto((total[k] = total[k] || {}), v);
  }
  return total;
}

function transfersOf(src) {
  return src
    .prepare(
      `SELECT t.transfer_no, t.direction, t.other_branch_id, t.total, t.business, substr(t.datetime,1,10) AS day
    FROM stock_transfers t WHERE t.reversed_of IS NULL AND NOT EXISTS (SELECT 1 FROM stock_transfers r WHERE r.reversed_of = t.id)`,
    )
    .all();
}

// What sold best at one branch in the period (selling figures only), and sales per day.
function topProducts(src, { from, to, business }, limit = 8) {
  const P = {
    from,
    to: to && to.length === 10 ? `${to} 23:59:59.999` : to,
    business: business || null,
  };
  const biz = '(@business IS NULL OR x.business = @business)';
  return src
    .prepare(
      `SELECT p.name, p.unit, round(sum(qty), 3) AS qty, round(sum(amount), 2) AS amount FROM (
        SELECT l.product_id, l.qty, l.line_total AS amount FROM sale_lines l JOIN sales x ON x.id = l.sale_id
          WHERE x.datetime BETWEEN @from AND @to AND ${biz}
        UNION ALL
        SELECT l.product_id, l.qty, l.line_total FROM opd_lines l JOIN opd x ON x.id = l.opd_id
          WHERE x.datetime BETWEEN @from AND @to AND ${biz}
        UNION ALL
        SELECT l.product_id, -l.qty, -l.line_total FROM sale_return_lines l JOIN sale_returns x ON x.id = l.return_id
          WHERE x.datetime BETWEEN @from AND @to AND ${biz}
      ) t JOIN products p ON p.id = t.product_id
      GROUP BY p.id HAVING sum(amount) > 0 ORDER BY amount DESC LIMIT ${Number(limit)}`,
    )
    .all(P);
}
function dailySales(src, { from, to, business }) {
  const P = {
    from,
    to: to && to.length === 10 ? `${to} 23:59:59.999` : to,
    business: business || null,
  };
  const biz = '(@business IS NULL OR business = @business)';
  const rows = src
    .prepare(
      `SELECT day, round(sum(v), 2) AS v FROM (
        SELECT substr(datetime, 1, 10) AS day, total AS v FROM sales WHERE datetime BETWEEN @from AND @to AND ${biz}
        UNION ALL
        SELECT substr(datetime, 1, 10), amount FROM opd WHERE datetime BETWEEN @from AND @to AND ${biz}
        UNION ALL
        SELECT substr(datetime, 1, 10), -total FROM sale_returns WHERE datetime BETWEEN @from AND @to AND ${biz}
      ) GROUP BY day`,
    )
    .all(P);
  return Object.fromEntries(rows.map((r) => [r.day, r.v]));
}
// The period just before [from, to], of the same length, for "up / down" comparisons.
// The period to compare with. A part of one month that starts on the 1st (1–5 Dec) compares
// with the same days of the month before (1–5 Nov); a whole month with the whole month before;
// anything else with the same number of days just before it (owner's list, item 48).
function previousPeriod(from, to) {
  const d = (x) => new Date(x + 'T00:00:00Z');
  const iso = (t) => new Date(t).toISOString().slice(0, 10);
  const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m = 1..12
  const [y, m, dd] = from.split('-').map(Number);
  if (dd === 1 && from.slice(0, 7) === to.slice(0, 7)) {
    const py = m === 1 ? y - 1 : y,
      pm = m === 1 ? 12 : m - 1,
      plast = lastDay(py, pm);
    const toDay = +to.slice(8, 10);
    const endDay = toDay === lastDay(y, m) ? plast : Math.min(toDay, plast);
    const p = `${py}-${String(pm).padStart(2, '0')}`;
    return { from: `${p}-01`, to: `${p}-${String(endDay).padStart(2, '0')}` };
  }
  const len = Math.round((d(to) - d(from)) / 864e5) + 1;
  return { from: iso(d(from) - len * 864e5), to: iso(d(from) - 864e5) };
}

// This PC's books plus the newest file of every other branch, open read-only, for reports
// that read all branches side by side. Closes the files when fn returns.
function withSources(db, dir, fn) {
  const sources = allSources(db, dir);
  try {
    return fn(viewSources(db, sources, dir));
  } finally {
    closeSources(sources);
  }
}

// A branch copy never changes until a newer one takes its place, so what was worked out from it once
// is kept (Search must answer at once). This PC's own books change all day: always worked out afresh.
const kept = new Map();
function remember(source, key, fn) {
  if (!source.version) return fn();
  const k = source.version + '|' + key;
  let v = kept.get(k);
  if (v === undefined) v = fn();
  else kept.delete(k); // moves it to the newest place
  kept.set(k, v);
  if (kept.size > 120) kept.delete(kept.keys().next().value);
  return structuredClone(v);
}

function combined(db, dir, { from, to, business } = {}) {
  const today = localNow();
  const sources = allSources(db, dir);
  try {
    const branches = viewSources(db, sources, dir).map((s) => {
      const summary = reports.periodSummary(s.db, { from, to, business });
      const prev =
        from && to ? reports.periodSummary(s.db, { ...previousPeriod(from, to), business }) : null;
      const bs = reports.balanceSheet(s.db, { business, to });
      return {
        branch_id: s.info.branch_id,
        code: s.info.code,
        name: s.info.name,
        self: !!s.self,
        exportedAt: s.info.exported_at,
        lastEntry: s.info.last_entry,
        lastClosedDay: s.info.last_closed_day || null,
        daysOld: s.self || s.kept ? 0 : daysBetween(s.info.exported_at, today),
        summary,
        prev: prev && {
          revenue: prev.revenue,
          grossProfit: prev.grossProfit,
          netProfit: prev.netProfit,
          expenses: prev.expenses,
          salesBills: prev.salesBills,
          opdVisits: prev.opdVisits,
        },
        top: from && to ? topProducts(s.db, { from, to, business }) : [],
        daily: from && to ? dailySales(s.db, { from, to, business }) : {},
        bs: Object.fromEntries(BS_KEYS.map((k) => [k, bs[k]])),
      };
    });
    const total = { summary: {}, bs: {} };
    for (const b of branches) {
      addInto(total.summary, b.summary);
      addInto(total.bs, b.bs);
    }
    total.summary.marginPct = total.summary.revenue
      ? r2((total.summary.grossProfit / total.summary.revenue) * 100)
      : 0;
    // Stock moved between branches is not owed to anyone outside: show the net only.
    const branchNet = r2((total.bs.dueFromBranches || 0) - (total.bs.dueToBranches || 0));

    // ---- checks ----
    const checks = [];
    const add = (level, text) => checks.push({ level, text });
    const present = new Map(sources.map((s) => [s.info.branch_id, s.info]));
    for (const b of branches) {
      if (Math.abs(b.bs.difference) >= 1)
        add('danger', `${b.name}: books do not balance by ${b.bs.difference}`);
      if (!b.self && b.daysOld >= 2)
        add(
          'warn',
          `${b.name}: latest file is ${b.daysOld} days old (up to ${b.lastEntry || 'no entries'})`,
        );
      if (
        b.exportedAt &&
        to &&
        b.lastEntry &&
        b.lastEntry.slice(0, 10) < to &&
        b.exportedAt.slice(0, 10) < to
      )
        add('info', `${b.name}: file only covers up to ${b.lastEntry.slice(0, 10)}`);
    }
    const registered = db
      .prepare('SELECT id, code, name FROM branches WHERE (? IS NULL OR business = ?) ORDER BY id')
      .all(business || null, business || null)
      .filter((br) => maySee(dir, db, br.code));
    for (const br of registered) {
      if (!present.has(br.id)) add('info', `${br.name}: no file yet`);
    }
    const outs = [],
      ins = new Map();
    sources.forEach((s) => {
      for (const t of transfersOf(s.db)) {
        if (business && t.business !== business) continue;
        if (t.direction === 'out') outs.push({ ...t, from: s.info });
        else ins.set(t.transfer_no, { ...t, at: s.info });
      }
    });
    for (const o of outs) {
      const dest = present.get(o.other_branch_id);
      const got = ins.get(o.transfer_no);
      if (!got) {
        if (dest)
          add(
            'warn',
            `Transfer ${o.transfer_no} (${o.from.name} → ${dest.name}, ${o.day}, cost ${o.total}) not received yet`,
          );
      } else if (Math.abs(got.total - o.total) >= 1) {
        add(
          'warn',
          `Transfer ${o.transfer_no}: sent ${o.total} at cost, received ${got.total} — the shortfall stays between the branches until settled by journal`,
        );
      }
      ins.delete(o.transfer_no);
    }
    for (const i of ins.values()) {
      const sender = present.get(i.other_branch_id);
      if (sender)
        add(
          'warn',
          `Transfer ${i.transfer_no} received at ${i.at.name} but the sender's file does not have it (reversed, or an older file)`,
        );
    }
    if (Math.abs(branchNet) >= 1 && !checks.some((c) => /Transfer/.test(c.text)))
      add(
        'info',
        `Stock between branches does not net to zero (${branchNet}) — a branch's file is missing or older`,
      );
    const prevTotal = {};
    for (const b of branches) if (b.prev) addInto(prevTotal, b.prev);
    return {
      from,
      to,
      previous: from && to ? previousPeriod(from, to) : null,
      business: business || null,
      branches,
      total: { ...total, prev: prevTotal },
      branchNet,
      checks,
    };
  } finally {
    closeSources(sources);
  }
}

// Bank receipts from this PC and every branch file (Khosa Traders records most of them).
function bankReceiptsAll(db, dir, opts) {
  const me = thisBranch(db);
  const rows =
    isHeadOffice(db) ||
    (dir?.only && !isBranch(db, { self: true, info: { ...me, branch_id: me.id } }, dir.only))
      ? []
      : reports.bankReceipts(db, opts).map((r) => ({ ...r, fromFile: false }));
  for (const { file, info } of storedFiles(dir, db)) {
    if (ownCopy(db, me, info)) continue;
    const x = openCopy(dir, file);
    try {
      const has = x
        .prepare("SELECT 1 FROM pragma_table_info('payments') WHERE name = 'bank_ref'")
        .get();
      if (has)
        rows.push(
          ...reports.bankReceipts(x, opts).map((r) => ({
            ...r,
            branch: info.name,
            fromFile: true,
            photo: 0,
          })),
        );
    } finally {
      x.close();
    }
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
}

// Which branch this PC is (owner's decision 2026-12-06): picked from the list, then locked. Before
// the first entry it is a plain choice. Once the PC has entries, a change needs the Admin PIN typed
// again (`pinOk`, checked by the caller) and a reason; it is kept in branch_changes. Entries already
// made keep their own branch (records carry branch_id; bill numbers follow the bill).
function setThisBranch(db, branchId, { pinOk = false, reason = '', user_id = null } = {}) {
  const b = db
    .prepare('SELECT id, name, code, business FROM branches WHERE id = ?')
    .get(Number(branchId));
  if (!b) throw new Error('Unknown branch');
  const was = thisBranch(db);
  const used = db.prepare('SELECT count(*) n FROM ledger').get().n;
  // Saving the branch locks it at once (owner, 2026-12-15: "choose the branch where the
  // software is installed and lock it"); a PC with entries is locked even if never saved.
  if (b.id === was.id) {
    if (!lockedBySetting(db)) setSetting(db, 'branch_locked', '1');
    return b;
  }
  const why = String(reason || '').trim();
  if (used || lockedBySetting(db)) {
    if (!pinOk)
      throw new Error(
        'This PC is locked to its branch: the Admin PIN is needed to change it (missing or wrong).',
      );
    if (!why) throw new Error('Say why the branch is being changed');
  }
  db.transaction(() => {
    db.prepare(
      'INSERT INTO branch_changes (from_branch, to_branch, user_id, entries, reason) VALUES (?, ?, ?, ?, ?)',
    ).run(was.id, b.id, user_id, used, why || null);
    setSetting(db, 'current_branch_id', String(b.id));
    setSetting(db, 'counter_business', b.business);
    setSetting(db, 'branch_locked', '1');
    // a clinic's PC shows that clinic, also where another one was chosen before
    if (b.business === PETS && clinicSetting(db)) setSetting(db, 'pm_branch', b.code);
  })();
  return b;
}
/**
 * The Pets Medic's branch on this PC: a clinic's code, or '*' for all of them. On a clinic's own PC (or a
 * new PC) choosing a clinic is choosing the PC's branch. Changing a saved choice needs the Admin PIN
 * (`pinOk`) and a reason, as for the PC's branch. Returns { code, name }.
 */
function setClinic(db, code, opts = {}) {
  const b =
    code === '*'
      ? { code: '*', name: 'All branches' }
      : db
          .prepare('SELECT id, name, code FROM branches WHERE code = ? AND business = ?')
          .get(String(code || ''), PETS);
  if (!b) throw new Error('Choose a branch of The Pets Medic');
  const me = thisBranch(db);
  const was = clinicSetting(db);
  const isNew = !branchLocked(db);
  return db.transaction(() => {
    if (b.id && (isNew || homeBusiness(db, me.id) === PETS)) setThisBranch(db, b.id, opts);
    else if (was && was !== b.code) {
      if (!opts.pinOk)
        throw new Error(
          'The branch is locked: the Admin PIN is needed to change it (missing or wrong).',
        );
      if (!String(opts.reason || '').trim()) throw new Error('Say why the branch is being changed');
    }
    setSetting(db, 'pm_branch', b.code);
    if (was !== b.code)
      require('./staff').logActivity(
        db,
        opts.user_id,
        'Pets Medic branch',
        [`${was || 'not chosen'} → ${b.code}`, String(opts.reason || '').trim()]
          .filter(Boolean)
          .join(': '),
      );
    return { code: b.code, name: b.name };
  })();
}
const lockedBySetting = (db) => getSetting(db, 'branch_locked', '0') === '1';
/** Is this PC's branch locked? (saved once in Settings, or the PC already has entries) */
function branchLocked(db) {
  return lockedBySetting(db) || db.prepare('SELECT count(*) n FROM ledger').get().n > 0;
}

/** For Settings: the branch changes made on this PC, newest first. */
function branchChanges(db) {
  return db
    .prepare(
      `SELECT c.created_at, f.name AS from_name, t.name AS to_name, c.entries, c.reason
       FROM branch_changes c JOIN branches f ON f.id = c.from_branch JOIN branches t ON t.id = c.to_branch
       ORDER BY c.id DESC`,
    )
    .all();
}

module.exports = {
  isHeadOffice,
  limitTo,
  maySee,
  branchLocked,
  clinicSetting,
  isBranch,
  homeBusiness,
  placeName,
  setClinic,
  branchInfo,
  localNow,
  bankReceiptsAll,
  FORMAT,
  EXT,
  XLSX_EXT,
  DATA_SHEET,
  createBranch,
  updateBranch,
  deleteBranch,
  exportBranchFile,
  suggestedName,
  readInfo,
  importBranchFile,
  fileStatus,
  combined,
  withSources,
  remember,
  previousPeriod,
  setThisBranch,
  branchChanges,
  thisBranch,
};
