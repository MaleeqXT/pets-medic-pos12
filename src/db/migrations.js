// Schema migrations, tracked with PRAGMA user_version.
// Append new migrations to the end of MIGRATIONS; never edit one that has shipped.

const crypto = require('node:crypto');

const BIZ = "business TEXT NOT NULL CHECK (business IN ('pets_medic','khosa_traders'))";

// Columns every transactional (append-only) table carries.
const TXN_COLS = `
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f','now','localtime')),
  datetime    TEXT NOT NULL,
  branch_id   INTEGER NOT NULL REFERENCES branches(id),
  user_id     INTEGER REFERENCES users(id),
  ${BIZ},
  note        TEXT`;

// A reversal must say why, and the original row must exist in the same table.
const revCols = (table) => `
  reversed_of INTEGER REFERENCES ${table}(id),
  CHECK (reversed_of IS NULL OR length(trim(coalesce(note,''))) > 0)`;

// Tables whose rows may never be updated or deleted.
const APPEND_ONLY = [
  'sales',
  'sale_lines',
  'opd',
  'expenses',
  'payments',
  'purchases',
  'purchase_lines',
  'adjustments',
  'opening_entries',
  'stock_moves',
  'ledger',
];

// Tables that can be reversed (each gets a "reversed at most once" index).
const REVERSIBLE = [
  'sales',
  'opd',
  'expenses',
  'payments',
  'purchases',
  'adjustments',
  'opening_entries',
  'stock_moves',
  'ledger',
];

function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pin), salt, 32).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

const MIGRATIONS = [
  // ---- v1: initial schema ----
  (db) => {
    db.exec(`
      CREATE TABLE branches (
        id   INTEGER PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        code TEXT NOT NULL UNIQUE
      );

      CREATE TABLE users (
        id        INTEGER PRIMARY KEY,
        name      TEXT NOT NULL,
        role      TEXT NOT NULL CHECK (role IN ('counter','office')),
        pin_hash  TEXT,
        branch_id INTEGER REFERENCES branches(id),
        active    INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE products (
        id             INTEGER PRIMARY KEY,
        code           TEXT NOT NULL UNIQUE,
        name           TEXT NOT NULL,
        urdu_name      TEXT,
        company        TEXT,
        category       TEXT,
        unit           TEXT NOT NULL DEFAULT 'PCS',
        sell_by_weight INTEGER NOT NULL DEFAULT 0,
        cost           REAL NOT NULL DEFAULT 0,   -- weighted-average cost per base unit
        sale_price     REAL NOT NULL DEFAULT 0,
        trade_price    REAL NOT NULL DEFAULT 0,
        low_alert      REAL,
        expiry_req     INTEGER NOT NULL DEFAULT 0,
        is_service     INTEGER NOT NULL DEFAULT 0,
        ${BIZ},
        active         INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE parties (
        id              INTEGER PRIMARY KEY,
        name            TEXT NOT NULL,
        type            TEXT NOT NULL CHECK (type IN ('customer','supplier','both')),
        phone           TEXT,
        ${BIZ},
        opening_balance REAL NOT NULL DEFAULT 0,  -- informational only; live balance comes from the ledger
        notes           TEXT,
        active          INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE sales (
        id             INTEGER PRIMARY KEY,
        ${TXN_COLS},
        customer_id    INTEGER REFERENCES parties(id),   -- NULL = walk-in
        payment_method TEXT NOT NULL,
        is_credit      INTEGER NOT NULL DEFAULT 0,
        subtotal       REAL NOT NULL,
        discount       REAL NOT NULL DEFAULT 0,
        total          REAL NOT NULL,
        paid           REAL NOT NULL,
        ${revCols('sales')},
        CHECK (reversed_of IS NOT NULL OR (total >= 0 AND paid >= 0 AND paid <= total)),
        CHECK (paid >= total OR reversed_of IS NOT NULL OR customer_id IS NOT NULL)
      );

      CREATE TABLE sale_lines (
        id           INTEGER PRIMARY KEY,
        sale_id      INTEGER NOT NULL REFERENCES sales(id),
        product_id   INTEGER NOT NULL REFERENCES products(id),
        qty          REAL NOT NULL,      -- base units (kg for sell-by-weight items)
        unit_price   REAL NOT NULL,
        discount     REAL NOT NULL DEFAULT 0,
        cost_at_sale REAL NOT NULL,
        line_total   REAL NOT NULL
      );

      CREATE TABLE opd (
        id             INTEGER PRIMARY KEY,
        ${TXN_COLS},
        doctor         TEXT,
        service_name   TEXT NOT NULL,
        amount         REAL NOT NULL,
        paid           REAL NOT NULL,
        payment_method TEXT NOT NULL,
        customer_id    INTEGER REFERENCES parties(id),
        ${revCols('opd')},
        CHECK (reversed_of IS NOT NULL OR (amount >= 0 AND paid >= 0 AND paid <= amount)),
        CHECK (paid >= amount OR reversed_of IS NOT NULL OR customer_id IS NOT NULL)
      );

      CREATE TABLE expenses (
        id             INTEGER PRIMARY KEY,
        ${TXN_COLS},
        category       TEXT NOT NULL,
        supplier_id    INTEGER REFERENCES parties(id),
        amount         REAL NOT NULL,
        payment_method TEXT NOT NULL,
        ${revCols('expenses')},
        CHECK (reversed_of IS NOT NULL OR amount > 0)
      );

      CREATE TABLE payments (
        id             INTEGER PRIMARY KEY,
        ${TXN_COLS},
        party_id       INTEGER NOT NULL REFERENCES parties(id),
        direction      TEXT NOT NULL CHECK (direction IN ('in','out')),  -- in = recovery, out = supplier payment
        amount         REAL NOT NULL,
        payment_method TEXT NOT NULL,
        ${revCols('payments')},
        CHECK (reversed_of IS NOT NULL OR amount > 0)
      );

      CREATE TABLE purchases (
        id             INTEGER PRIMARY KEY,
        ${TXN_COLS},
        supplier_id    INTEGER REFERENCES parties(id),
        total          REAL NOT NULL,
        paid           REAL NOT NULL DEFAULT 0,
        payment_method TEXT,
        ${revCols('purchases')},
        CHECK (reversed_of IS NOT NULL OR (total >= 0 AND paid >= 0 AND paid <= total))
      );

      CREATE TABLE purchase_lines (
        id          INTEGER PRIMARY KEY,
        purchase_id INTEGER NOT NULL REFERENCES purchases(id),
        product_id  INTEGER NOT NULL REFERENCES products(id),
        qty         REAL NOT NULL,
        unit_cost   REAL NOT NULL
      );

      -- Manual stock corrections (counted vs system). Always need a note.
      CREATE TABLE adjustments (
        id         INTEGER PRIMARY KEY,
        ${TXN_COLS},
        product_id INTEGER NOT NULL REFERENCES products(id),
        qty_delta  REAL NOT NULL,
        cost       REAL NOT NULL,
        ${revCols('adjustments')},
        CHECK (length(trim(coalesce(note,''))) > 0)
      );

      -- Opening balances at the cut-off date: cash per method, stock per product, party balances.
      CREATE TABLE opening_entries (
        id             INTEGER PRIMARY KEY,
        ${TXN_COLS},
        kind           TEXT NOT NULL CHECK (kind IN ('cash','stock','party')),
        payment_method TEXT,
        party_id       INTEGER REFERENCES parties(id),
        party_side     TEXT CHECK (party_side IN ('ar','ap')),
        product_id     INTEGER REFERENCES products(id),
        qty            REAL,
        amount         REAL NOT NULL,
        ${revCols('opening_entries')}
      );

      CREATE TABLE stock_moves (
        id          INTEGER PRIMARY KEY,
        created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f','now','localtime')),
        datetime    TEXT NOT NULL,
        branch_id   INTEGER NOT NULL REFERENCES branches(id),
        ${BIZ},
        product_id  INTEGER NOT NULL REFERENCES products(id),
        qty_delta   REAL NOT NULL,
        reason      TEXT NOT NULL CHECK (reason IN ('sale','purchase','adjust','opening')),
        ref_table   TEXT NOT NULL,
        ref_id      INTEGER NOT NULL,
        cost        REAL NOT NULL,   -- per base unit
        reversed_of INTEGER REFERENCES stock_moves(id)
      );

      -- The append-only double-entry core. Each row is one side of one entry.
      CREATE TABLE ledger (
        id          INTEGER PRIMARY KEY,
        created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f','now','localtime')),
        datetime    TEXT NOT NULL,
        branch_id   INTEGER NOT NULL REFERENCES branches(id),
        user_id     INTEGER REFERENCES users(id),
        ${BIZ},
        account     TEXT NOT NULL,
        party_id    INTEGER REFERENCES parties(id),
        debit       REAL NOT NULL DEFAULT 0,
        credit      REAL NOT NULL DEFAULT 0,
        ref_table   TEXT NOT NULL,
        ref_id      INTEGER NOT NULL,
        note        TEXT,
        reversed_of INTEGER REFERENCES ledger(id),
        CHECK (debit >= 0 AND credit >= 0 AND (debit = 0 OR credit = 0) AND debit + credit > 0),
        CHECK ((account IN ('ar','ap')) = (party_id IS NOT NULL))
      );

      CREATE TABLE settings (
        key   TEXT PRIMARY KEY,
        value TEXT
      );

      CREATE INDEX ix_ledger_ref     ON ledger(ref_table, ref_id);
      CREATE INDEX ix_ledger_account ON ledger(business, account, datetime);
      CREATE INDEX ix_ledger_party   ON ledger(party_id) WHERE party_id IS NOT NULL;
      CREATE INDEX ix_moves_product  ON stock_moves(product_id, branch_id);
      CREATE INDEX ix_moves_ref      ON stock_moves(ref_table, ref_id);
      CREATE INDEX ix_sale_lines     ON sale_lines(sale_id);
      CREATE INDEX ix_purchase_lines ON purchase_lines(purchase_id);
      CREATE INDEX ix_sales_dt       ON sales(datetime);
      CREATE INDEX ix_opd_dt         ON opd(datetime);
      CREATE INDEX ix_expenses_dt    ON expenses(datetime);
      CREATE INDEX ix_payments_dt    ON payments(datetime);
    `);

    for (const t of REVERSIBLE) {
      db.exec(
        `CREATE UNIQUE INDEX ux_${t}_reversed_of ON ${t}(reversed_of) WHERE reversed_of IS NOT NULL;`,
      );
    }
    for (const t of APPEND_ONLY) {
      db.exec(`
        CREATE TRIGGER ${t}_no_update BEFORE UPDATE ON ${t}
        BEGIN SELECT RAISE(ABORT, '${t} is append-only: post a reversal instead'); END;
        CREATE TRIGGER ${t}_no_delete BEFORE DELETE ON ${t}
        BEGIN SELECT RAISE(ABORT, '${t} is append-only: post a reversal instead'); END;
      `);
    }

    // Seed: the three branches, a counter user and an office user (PIN 1234, change in Settings).
    const branch = db.prepare('INSERT INTO branches (id, name, code) VALUES (?, ?, ?)');
    branch.run(1, 'Satellite Town', 'ST');
    branch.run(2, 'Queen Road', 'QR');
    branch.run(3, 'Bhalwal', 'BH');

    const user = db.prepare(
      'INSERT INTO users (id, name, role, pin_hash, branch_id) VALUES (?, ?, ?, ?, ?)',
    );
    user.run(1, 'Counter', 'counter', null, 1);
    user.run(2, 'Owner', 'office', hashPin('1234'), 1);

    const setting = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)');
    setting.run('current_branch_id', '1');
    setting.run(
      'payment_methods',
      JSON.stringify(['Cash', 'JazzCash', 'EasyPaisa', 'Bank', 'Credit']),
    );
    setting.run('currency', 'Rs');
  },

  // ---- v2: OPD visits carry patient, several services, and medicines (stock + COGS) ----
  (db) => {
    db.exec(`
      ALTER TABLE opd ADD COLUMN patient TEXT;
      ALTER TABLE opd ADD COLUMN services TEXT;   -- JSON [{name, fee}]

      CREATE TABLE opd_lines (
        id           INTEGER PRIMARY KEY,
        opd_id       INTEGER NOT NULL REFERENCES opd(id),
        product_id   INTEGER NOT NULL REFERENCES products(id),
        qty          REAL NOT NULL,
        unit_price   REAL NOT NULL,
        cost_at_sale REAL NOT NULL,
        line_total   REAL NOT NULL
      );
      CREATE INDEX ix_opd_lines ON opd_lines(opd_id);
      CREATE TRIGGER opd_lines_no_update BEFORE UPDATE ON opd_lines
      BEGIN SELECT RAISE(ABORT, 'opd_lines is append-only: post a reversal instead'); END;
      CREATE TRIGGER opd_lines_no_delete BEFORE DELETE ON opd_lines
      BEGIN SELECT RAISE(ABORT, 'opd_lines is append-only: post a reversal instead'); END;
    `);
    // Counter-screen lists (doctors, services, expense heads) and owner settings, as in the prototype.
    db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(
      'ui',
      JSON.stringify({
        doctors: ['Dr. (set in Settings)'],
        services: [
          { name: 'Consultation', fee: 500 },
          { name: 'Vaccination', fee: 800 },
          { name: 'Deworming', fee: 300 },
          { name: 'Dressing', fee: 600 },
          { name: 'Surgery', fee: 5000 },
          { name: 'Lab test', fee: 1000 },
        ],
        expenseCats: [
          'Staff meal / tea',
          'Freight / bilty',
          'Fuel / transport',
          'Loading / unloading',
          'Rent',
          'Salaries',
          'Electricity',
          'Doctor fee / commission',
          'Medicine receiving',
          'Stationery / office',
          'Repair / maintenance',
          'Bank charges',
          'Miscellaneous',
        ],
        fixedCats: ['Rent', 'Salaries', 'Electricity'],
        lowStock: 5,
        retailMarkup: 25,
        opdMarkup: 30,
      }),
    );
  },

  // ---- v3: item-level sale / purchase returns, and blind cash counts at day close ----
  // Returns are their own records pointing at the original bill (amounts stored positive;
  // a reversal of a return stores them negative, like every other reversal).
  (db) => {
    db.exec(`
      CREATE TABLE sale_returns (
        id            INTEGER PRIMARY KEY,
        ${TXN_COLS},
        sale_id       INTEGER NOT NULL REFERENCES sales(id),
        customer_id   INTEGER REFERENCES parties(id),
        refund_method TEXT NOT NULL,          -- a money method, or 'Account' (reduces what the customer owes)
        total         REAL NOT NULL,          -- value of the goods taken back
        refund        REAL NOT NULL,          -- money paid out (0 when settled on account)
        ${revCols('sale_returns')},
        CHECK (reversed_of IS NOT NULL OR (total > 0 AND refund >= 0 AND refund <= total)),
        CHECK (reversed_of IS NOT NULL OR length(trim(coalesce(note,''))) > 0)
      );
      CREATE TABLE sale_return_lines (
        id           INTEGER PRIMARY KEY,
        return_id    INTEGER NOT NULL REFERENCES sale_returns(id),
        sale_line_id INTEGER NOT NULL REFERENCES sale_lines(id),
        product_id   INTEGER NOT NULL REFERENCES products(id),
        qty          REAL NOT NULL,
        unit_price   REAL NOT NULL,           -- net price actually charged per unit
        cost_at_sale REAL NOT NULL,
        line_total   REAL NOT NULL
      );
      CREATE TABLE purchase_returns (
        id            INTEGER PRIMARY KEY,
        ${TXN_COLS},
        purchase_id   INTEGER NOT NULL REFERENCES purchases(id),
        supplier_id   INTEGER REFERENCES parties(id),
        refund_method TEXT NOT NULL,          -- 'Account' (reduces what we owe) or a money method (supplier pays back)
        total         REAL NOT NULL,
        refund        REAL NOT NULL,
        ${revCols('purchase_returns')},
        CHECK (reversed_of IS NOT NULL OR (total > 0 AND refund >= 0 AND refund <= total)),
        CHECK (reversed_of IS NOT NULL OR length(trim(coalesce(note,''))) > 0)
      );
      CREATE TABLE purchase_return_lines (
        id               INTEGER PRIMARY KEY,
        return_id        INTEGER NOT NULL REFERENCES purchase_returns(id),
        purchase_line_id INTEGER NOT NULL REFERENCES purchase_lines(id),
        product_id       INTEGER NOT NULL REFERENCES products(id),
        qty              REAL NOT NULL,
        unit_cost        REAL NOT NULL
      );
      -- What staff counted in the till / wallet at day close. Not a money posting: the
      -- expected figure is stored beside it so the office sees the difference.
      CREATE TABLE cash_counts (
        id             INTEGER PRIMARY KEY,
        created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f','now','localtime')),
        datetime       TEXT NOT NULL,
        branch_id      INTEGER NOT NULL REFERENCES branches(id),
        user_id        INTEGER REFERENCES users(id),
        payment_method TEXT NOT NULL,
        counted        REAL NOT NULL,
        expected       REAL NOT NULL,
        note           TEXT
      );
      CREATE INDEX ix_sale_returns_sale ON sale_returns(sale_id);
      CREATE INDEX ix_sale_return_lines ON sale_return_lines(return_id);
      CREATE INDEX ix_purchase_returns_pur ON purchase_returns(purchase_id);
      CREATE INDEX ix_purchase_return_lines ON purchase_return_lines(return_id);
      CREATE INDEX ix_cash_counts_dt ON cash_counts(datetime);
      CREATE UNIQUE INDEX ux_sale_returns_reversed_of ON sale_returns(reversed_of) WHERE reversed_of IS NOT NULL;
      CREATE UNIQUE INDEX ux_purchase_returns_reversed_of ON purchase_returns(reversed_of) WHERE reversed_of IS NOT NULL;
    `);
    for (const t of [
      'sale_returns',
      'sale_return_lines',
      'purchase_returns',
      'purchase_return_lines',
      'cash_counts',
    ]) {
      db.exec(`
        CREATE TRIGGER ${t}_no_update BEFORE UPDATE ON ${t}
        BEGIN SELECT RAISE(ABORT, '${t} is append-only: post a reversal instead'); END;
        CREATE TRIGGER ${t}_no_delete BEFORE DELETE ON ${t}
        BEGIN SELECT RAISE(ABORT, '${t} is append-only: post a reversal instead'); END;
      `);
    }
  },

  // ---- v4: vouchers (cash-out, transfers, other income, journal), discount on payments,
  //          customer / supplier orders ----
  (db) => {
    db.exec(`
      -- Discount given when a customer settles (or received when we pay a supplier).
      ALTER TABLE payments ADD COLUMN discount REAL NOT NULL DEFAULT 0;

      -- Money moves that are not a sale, purchase or party payment.
      --   cashout:  money leaves the till for the safe, the bank, the owner (drawings)
      --             or the other business. taken_by and a reason are required.
      --   transfer: between two money accounts of one business (e.g. JazzCash -> Cash).
      --   income:   other income received (not a sale).
      --   journal:  office-only adjustment; its lines are stored as JSON and in the ledger.
      CREATE TABLE vouchers (
        id           INTEGER PRIMARY KEY,
        ${TXN_COLS},
        kind         TEXT NOT NULL CHECK (kind IN ('cashout','transfer','income','journal')),
        amount       REAL NOT NULL,
        from_method  TEXT,
        to_method    TEXT,
        destination  TEXT CHECK (destination IN ('Safe','Bank','drawings','other_business')),
        to_business  TEXT CHECK (to_business IN ('pets_medic','khosa_traders')),
        taken_by     TEXT,
        lines        TEXT,
        ${revCols('vouchers')},
        CHECK (reversed_of IS NOT NULL OR amount > 0),
        CHECK (reversed_of IS NOT NULL OR kind NOT IN ('cashout','journal') OR length(trim(coalesce(note,''))) > 0)
      );
      CREATE INDEX ix_vouchers_dt ON vouchers(datetime);
      CREATE UNIQUE INDEX ux_vouchers_reversed_of ON vouchers(reversed_of) WHERE reversed_of IS NOT NULL;
      CREATE TRIGGER vouchers_no_update BEFORE UPDATE ON vouchers
      BEGIN SELECT RAISE(ABORT, 'vouchers is append-only: post a reversal instead'); END;
      CREATE TRIGGER vouchers_no_delete BEFORE DELETE ON vouchers
      BEGIN SELECT RAISE(ABORT, 'vouchers is append-only: post a reversal instead'); END;

      -- Orders are paperwork, not money: a customer's order (sale) or our order to a
      -- supplier (purchase). Only the status may change; nothing is ever deleted.
      CREATE TABLE orders (
        id          INTEGER PRIMARY KEY,
        created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f','now','localtime')),
        datetime    TEXT NOT NULL,
        branch_id   INTEGER NOT NULL REFERENCES branches(id),
        user_id     INTEGER REFERENCES users(id),
        ${BIZ},
        kind        TEXT NOT NULL CHECK (kind IN ('sale','purchase')),
        party_id    INTEGER NOT NULL REFERENCES parties(id),
        status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','cancelled')),
        status_note TEXT,
        done_ref    TEXT,
        note        TEXT
      );
      CREATE TABLE order_lines (
        id         INTEGER PRIMARY KEY,
        order_id   INTEGER NOT NULL REFERENCES orders(id),
        product_id INTEGER NOT NULL REFERENCES products(id),
        qty        REAL NOT NULL CHECK (qty > 0),
        price      REAL NOT NULL DEFAULT 0
      );
      CREATE INDEX ix_order_lines ON order_lines(order_id);
      CREATE TRIGGER orders_status_only BEFORE UPDATE ON orders
      WHEN NEW.datetime IS NOT OLD.datetime OR NEW.business IS NOT OLD.business OR NEW.kind IS NOT OLD.kind
        OR NEW.party_id IS NOT OLD.party_id OR NEW.note IS NOT OLD.note OR NEW.branch_id IS NOT OLD.branch_id
        OR OLD.status <> 'open'
      BEGIN SELECT RAISE(ABORT, 'Only an open order''s status can change'); END;
      CREATE TRIGGER orders_no_delete BEFORE DELETE ON orders
      BEGIN SELECT RAISE(ABORT, 'Orders are never deleted: cancel instead'); END;
      CREATE TRIGGER order_lines_no_update BEFORE UPDATE ON order_lines
      BEGIN SELECT RAISE(ABORT, 'order_lines cannot change'); END;
      CREATE TRIGGER order_lines_no_delete BEFORE DELETE ON order_lines
      BEGIN SELECT RAISE(ABORT, 'order_lines cannot change'); END;

      -- Every receipt / slip printed. A second print of the same record says DUPLICATE.
      CREATE TABLE print_log (
        id         INTEGER PRIMARY KEY,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f','now','localtime')),
        ref_table  TEXT NOT NULL,
        ref_id     INTEGER NOT NULL,
        user_id    INTEGER REFERENCES users(id)
      );
      CREATE INDEX ix_print_log ON print_log(ref_table, ref_id);
      CREATE TRIGGER print_log_no_update BEFORE UPDATE ON print_log
      BEGIN SELECT RAISE(ABORT, 'print_log is append-only'); END;
      CREATE TRIGGER print_log_no_delete BEFORE DELETE ON print_log
      BEGIN SELECT RAISE(ABORT, 'print_log is append-only'); END;
    `);
  },

  // ---- v5: day and month closing, stock transfers between branches, customer profiles,
  //          pet records, reminder log, branch file imports ----
  (db) => {
    const lockRows = (table) => `
      CREATE TRIGGER ${table}_no_update BEFORE UPDATE ON ${table}
      BEGIN SELECT RAISE(ABORT, '${table} is append-only'); END;
      CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table}
      BEGIN SELECT RAISE(ABORT, '${table} is append-only'); END;`;

    db.exec(`
      -- Khosa Traders runs on its own PC; it sends its files to Satellite Town like a branch.
      INSERT OR IGNORE INTO branches (id, name, code) VALUES (4, 'Khosa Traders', 'KT');

      -- Closing a day or a month is an event, never a flag that is switched: the latest
      -- event for a day (or month) says whether it is closed. Reopening needs a reason.
      CREATE TABLE day_closes (
        id         INTEGER PRIMARY KEY,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f','now','localtime')),
        branch_id  INTEGER NOT NULL REFERENCES branches(id),
        user_id    INTEGER REFERENCES users(id),
        day        TEXT NOT NULL,
        action     TEXT NOT NULL CHECK (action IN ('close','reopen')),
        note       TEXT,
        summary    TEXT,
        CHECK (action = 'close' OR length(trim(coalesce(note,''))) > 0)
      );
      CREATE INDEX ix_day_closes ON day_closes(branch_id, day);
      ${lockRows('day_closes')}

      CREATE TABLE month_closes (
        id         INTEGER PRIMARY KEY,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f','now','localtime')),
        branch_id  INTEGER NOT NULL REFERENCES branches(id),
        user_id    INTEGER REFERENCES users(id),
        month      TEXT NOT NULL,
        action     TEXT NOT NULL CHECK (action IN ('close','reopen')),
        note       TEXT,
        summary    TEXT,
        CHECK (action = 'close' OR length(trim(coalesce(note,''))) > 0)
      );
      CREATE INDEX ix_month_closes ON month_closes(branch_id, month);
      ${lockRows('month_closes')}

      -- Stock sent to, or received from, another branch. The sender's note travels to the
      -- receiver (in the branch file, or as its own file); both sides use the sender's cost,
      -- so the two branch accounts cancel out when the branches are combined.
      CREATE TABLE stock_transfers (
        id              INTEGER PRIMARY KEY,
        ${TXN_COLS},
        direction       TEXT NOT NULL CHECK (direction IN ('out','in')),
        other_branch_id INTEGER NOT NULL REFERENCES branches(id),
        transfer_no     TEXT NOT NULL,
        total           REAL NOT NULL,
        ${revCols('stock_transfers')}
      );
      CREATE UNIQUE INDEX ux_stock_transfers_reversed_of ON stock_transfers(reversed_of) WHERE reversed_of IS NOT NULL;
      -- A transfer note can be received only once.
      CREATE UNIQUE INDEX ux_stock_transfers_in ON stock_transfers(transfer_no) WHERE direction = 'in' AND reversed_of IS NULL;
      ${lockRows('stock_transfers')}
      CREATE TABLE stock_transfer_lines (
        id          INTEGER PRIMARY KEY,
        transfer_id INTEGER NOT NULL REFERENCES stock_transfers(id),
        product_id  INTEGER NOT NULL REFERENCES products(id),
        qty         REAL NOT NULL,
        cost        REAL NOT NULL
      );
      CREATE INDEX ix_stock_transfer_lines ON stock_transfer_lines(transfer_id);
      ${lockRows('stock_transfer_lines')}

      -- Customer profile (Khosa Traders farms especially). contacts is a JSON list of
      -- { name, phone, role } for other people at the farm.
      ALTER TABLE parties ADD COLUMN address TEXT;
      ALTER TABLE parties ADD COLUMN farm_name TEXT;
      ALTER TABLE parties ADD COLUMN whatsapp TEXT;
      ALTER TABLE parties ADD COLUMN contacts TEXT;

      -- Pet records are optional. An OPD visit may name the pet and when it should come back.
      CREATE TABLE pets (
        id         INTEGER PRIMARY KEY,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f','now','localtime')),
        party_id   INTEGER REFERENCES parties(id),
        name       TEXT NOT NULL,
        species    TEXT,
        breed      TEXT,
        sex        TEXT,
        birth_date TEXT,
        colour     TEXT,
        notes      TEXT,
        active     INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX ix_pets_party ON pets(party_id);
      ALTER TABLE opd ADD COLUMN pet_id INTEGER REFERENCES pets(id);
      ALTER TABLE opd ADD COLUMN next_due TEXT;
      ALTER TABLE opd ADD COLUMN next_due_for TEXT;

      -- Every reminder message prepared or sent, so nobody is reminded twice in a day.
      CREATE TABLE message_log (
        id         INTEGER PRIMARY KEY,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f','now','localtime')),
        user_id    INTEGER REFERENCES users(id),
        party_id   INTEGER REFERENCES parties(id),
        pet_id     INTEGER REFERENCES pets(id),
        kind       TEXT NOT NULL,
        phone      TEXT,
        text       TEXT NOT NULL,
        channel    TEXT NOT NULL CHECK (channel IN ('whatsapp','copied','printed'))
      );
      ${lockRows('message_log')}

      -- Branch files brought in at Satellite Town (the files themselves are kept in the
      -- branches folder next to the database).
      CREATE TABLE branch_imports (
        id          INTEGER PRIMARY KEY,
        created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f','now','localtime')),
        user_id     INTEGER REFERENCES users(id),
        branch_id   INTEGER NOT NULL REFERENCES branches(id),
        file_name   TEXT NOT NULL,
        exported_at TEXT NOT NULL,
        last_entry  TEXT,
        info        TEXT
      );
      ${lockRows('branch_imports')}
    `);
  },

  // v6: money received by bank transfer (poultry farms pay into the bank and send the receipt).
  // The bank's reference / TID is recorded with the payment so it can be matched to the bank
  // statement and cannot be entered twice; a photo of the receipt can be kept with it.
  (db) => {
    db.exec(`
      ALTER TABLE payments ADD COLUMN bank_ref TEXT;
      ALTER TABLE payments ADD COLUMN bank_account TEXT;
      ALTER TABLE payments ADD COLUMN receipt_file TEXT;
      CREATE INDEX ix_payments_bank_ref ON payments(bank_ref) WHERE bank_ref IS NOT NULL;
    `);
  },

  // v7: the counter's "Card" button becomes "Bank" (owner's request 2026-12-03). Only the list of
  // buttons changes; entries already saved as Card keep their account (money:Card) in the books.
  (db) => {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'payment_methods'").get();
    if (!row) return;
    let list;
    try {
      list = JSON.parse(row.value);
    } catch {
      return;
    }
    if (!Array.isArray(list) || !list.includes('Card')) return;
    const next = [...new Set(list.map((m) => (m === 'Card' ? 'Bank' : m)))];
    db.prepare("UPDATE settings SET value = ? WHERE key = 'payment_methods'").run(
      JSON.stringify(next),
    );
  },

  // v8 (owner's improvement list, 2026-12-05):
  //  - A recovery may be a pure write-off: amount 0 with a discount (the note is already required
  //    for any discount). SQLite cannot change a CHECK in place, so payments is rebuilt with the
  //    same rows, ids, indexes and append-only triggers.
  //  - Bill lines keep the list price at the time and the reason when the counter changed it.
  //  - A bill keeps the reason for a discount above the owner's limit.
  (db) => {
    const OLD = 'CHECK (reversed_of IS NOT NULL OR amount > 0)';
    const NEW = 'CHECK (reversed_of IS NOT NULL OR amount > 0 OR (amount = 0 AND discount > 0))';
    const objs = db
      .prepare(
        "SELECT type, name, sql FROM sqlite_master WHERE tbl_name = 'payments' AND sql IS NOT NULL",
      )
      .all();
    const table = objs.find((o) => o.type === 'table');
    if (!table.sql.includes(OLD)) throw new Error('v8: payments table is not as expected');
    db.pragma('defer_foreign_keys = ON');
    for (const o of objs.filter((x) => x.type === 'trigger')) db.exec(`DROP TRIGGER ${o.name}`);
    // The copy refers to itself (not to the old table), so dropping the old table leaves no
    // dangling references; the rename then points it back at "payments".
    db.exec(
      table.sql
        .replace(OLD, NEW)
        .replace(/^CREATE TABLE payments\b/, 'CREATE TABLE payments_v8')
        .replace('REFERENCES payments(id)', 'REFERENCES payments_v8(id)'),
    );
    db.exec('INSERT INTO payments_v8 SELECT * FROM payments');
    db.exec('DROP TABLE payments');
    db.exec('ALTER TABLE payments_v8 RENAME TO payments');
    for (const o of objs.filter((x) => x.type !== 'table')) db.exec(o.sql);

    db.exec(`
      ALTER TABLE sale_lines ADD COLUMN list_price REAL;
      ALTER TABLE sale_lines ADD COLUMN price_reason TEXT;
      ALTER TABLE opd_lines ADD COLUMN list_price REAL;
      ALTER TABLE opd_lines ADD COLUMN price_reason TEXT;
      ALTER TABLE sales ADD COLUMN discount_reason TEXT;
    `);
  },

  // v9 (owner's improvement list, Phase 3):
  //  - a credit limit per customer (NULL = no limit); going over it alerts, it does not block.
  //  - an OPD visit records the pet's weight, the vaccines given and the treatment, for the
  //    pet's medical history and vaccination card.
  (db) => {
    db.exec(`
      ALTER TABLE parties ADD COLUMN credit_limit REAL CHECK (credit_limit IS NULL OR credit_limit >= 0);
      ALTER TABLE opd ADD COLUMN weight_kg REAL CHECK (weight_kg IS NULL OR weight_kg > 0);
      ALTER TABLE opd ADD COLUMN vaccines TEXT;   -- JSON ["Rabies", "DHPPi"]
      ALTER TABLE opd ADD COLUMN treatment TEXT;  -- diagnosis / treatment notes
    `);
  },

  // v10 (owner's request 2026-12-05): products are edited in the app like the Excel sheet, so every
  // change to a product's details (price, name, unit, …) is kept: who, when, old → new, and from
  // where (form, sheet, import). Append-only, like the books.
  (db) => {
    db.exec(`
      CREATE TABLE product_changes (
        id INTEGER PRIMARY KEY,
        product_id INTEGER NOT NULL REFERENCES products(id),
        field TEXT NOT NULL,
        old_value TEXT,
        new_value TEXT,
        user_id INTEGER,
        source TEXT NOT NULL DEFAULT 'form' CHECK (source IN ('form', 'sheet', 'import')),
        changed_at TEXT NOT NULL
      );
      CREATE INDEX product_changes_at ON product_changes (changed_at);
      CREATE INDEX product_changes_product ON product_changes (product_id);
      CREATE TRIGGER product_changes_no_update BEFORE UPDATE ON product_changes
      BEGIN SELECT RAISE(ABORT, 'product_changes is append-only'); END;
      CREATE TRIGGER product_changes_no_delete BEFORE DELETE ON product_changes
      BEGIN SELECT RAISE(ABORT, 'product_changes is append-only'); END;
    `);
  },

  // v11 (owner's request 2026-12-06): the counter records new stock arriving (what came, how many,
  // from which supplier, the supplier's bill no., a photo of the bill) — never a cost. It is
  // paperwork until the owner approves it with the cost prices: approval posts a normal purchase
  // (stock + books) and links it here; a rejection needs a reason. Only the decision may be
  // written once; nothing is deleted.
  (db) => {
    db.exec(`
      CREATE TABLE stock_receipts (
        id           INTEGER PRIMARY KEY,
        created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f','now','localtime')),
        datetime     TEXT NOT NULL,
        branch_id    INTEGER NOT NULL REFERENCES branches(id),
        user_id      INTEGER REFERENCES users(id),
        ${BIZ},
        supplier_id  INTEGER REFERENCES parties(id),
        bill_no      TEXT,
        bill_file    TEXT,
        note         TEXT,
        status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
        purchase_id  INTEGER REFERENCES purchases(id),
        decided_at   TEXT,
        decided_by   INTEGER REFERENCES users(id),
        decided_note TEXT
      );
      CREATE TABLE stock_receipt_lines (
        id         INTEGER PRIMARY KEY,
        receipt_id INTEGER NOT NULL REFERENCES stock_receipts(id),
        product_id INTEGER NOT NULL REFERENCES products(id),
        qty        REAL NOT NULL CHECK (qty > 0),
        expiry     TEXT CHECK (expiry IS NULL OR expiry GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')
      );
      CREATE INDEX ix_stock_receipt_lines ON stock_receipt_lines(receipt_id);
      CREATE INDEX ix_stock_receipts_status ON stock_receipts(status);
      CREATE TRIGGER stock_receipts_decide_once BEFORE UPDATE ON stock_receipts
      WHEN NEW.datetime IS NOT OLD.datetime OR NEW.business IS NOT OLD.business
        OR NEW.supplier_id IS NOT OLD.supplier_id OR NEW.bill_no IS NOT OLD.bill_no
        OR NEW.bill_file IS NOT OLD.bill_file OR NEW.note IS NOT OLD.note
        OR NEW.branch_id IS NOT OLD.branch_id OR NEW.user_id IS NOT OLD.user_id
        OR OLD.status <> 'pending'
      BEGIN SELECT RAISE(ABORT, 'Stock received can only be approved or rejected once'); END;
      CREATE TRIGGER stock_receipts_no_delete BEFORE DELETE ON stock_receipts
      BEGIN SELECT RAISE(ABORT, 'Stock received is never deleted: reject it instead'); END;
      CREATE TRIGGER stock_receipt_lines_no_update BEFORE UPDATE ON stock_receipt_lines
      BEGIN SELECT RAISE(ABORT, 'stock_receipt_lines cannot change'); END;
      CREATE TRIGGER stock_receipt_lines_no_delete BEFORE DELETE ON stock_receipt_lines
      BEGIN SELECT RAISE(ABORT, 'stock_receipt_lines cannot change'); END;
    `);
  },

  // v12 (owner's decision 2026-12-06): branch 2 is spelled "Queens Road", as on the letterhead.
  // Only the display name changes; the code QR, the id and every record stay as they are.
  (db) => {
    db.prepare(
      "UPDATE branches SET name = 'Queens Road' WHERE id = 2 AND name = 'Queen Road'",
    ).run();
  },

  // v13 (owner's decision 2026-12-06): the PC's branch is picked from a list and then locked; once
  // the PC has entries, changing it needs the Admin PIN and a reason. Every change is kept here.
  (db) => {
    db.exec(`
      CREATE TABLE branch_changes (
        id          INTEGER PRIMARY KEY,
        created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f','now','localtime')),
        from_branch INTEGER NOT NULL REFERENCES branches(id),
        to_branch   INTEGER NOT NULL REFERENCES branches(id),
        user_id     INTEGER REFERENCES users(id),
        entries     INTEGER NOT NULL,
        reason      TEXT
      );
      CREATE TRIGGER branch_changes_no_update BEFORE UPDATE ON branch_changes
      BEGIN SELECT RAISE(ABORT, 'branch_changes is a record: it cannot change'); END;
      CREATE TRIGGER branch_changes_no_delete BEFORE DELETE ON branch_changes
      BEGIN SELECT RAISE(ABORT, 'branch_changes is a record: it cannot change'); END;
    `);
  },

  // v14 (owner's decision 2026-12-07): the UNIT decides how a product is priced, counted and sold
  // (src/units.js). Only unit KG is sold by weight, so sell_by_weight now follows the unit; common
  // spellings become KG / PCS / VIAL. A product that was already sold by weight under another
  // unit becomes KG (its stock and price were already per kg). Quantities, prices and the books
  // are not touched; each changed field is kept in the product change log.
  (db) => {
    const U = require('../units');
    const upd = db.prepare('UPDATE products SET unit = ?, sell_by_weight = ? WHERE id = ?');
    const log = db.prepare(
      `INSERT INTO product_changes (product_id, field, old_value, new_value, user_id, source, changed_at)
       VALUES (?, ?, ?, ?, NULL, 'form', strftime('%Y-%m-%d %H:%M:%S','now','localtime'))`,
    );
    for (const p of db.prepare('SELECT id, unit, sell_by_weight FROM products').all()) {
      const unit = p.sell_by_weight ? 'KG' : U.normUnit(p.unit);
      const w = U.byWeight(unit) ? 1 : 0;
      if (unit === p.unit && w === p.sell_by_weight) continue;
      upd.run(unit, w, p.id);
      if (unit !== p.unit) log.run(p.id, 'unit', p.unit, unit);
      if (w !== p.sell_by_weight)
        log.run(p.id, 'sell_by_weight', String(p.sell_by_weight), String(w));
    }
  },

  // v15 (owner 2026-12-10, "Reorganise reminders"): collection follow-ups. After each call the
  // person notes what happened: a promise (amount + date), call back on a date, the customer
  // disputes the balance, the customer confirms it, or the owner should decide. A record: never
  // changed or deleted; a later note replaces an earlier one. No money moves here.
  (db) => {
    db.exec(`
      CREATE TABLE follow_ups (
        id             INTEGER PRIMARY KEY,
        created_at     TEXT NOT NULL,
        user_id        INTEGER REFERENCES users(id),
        branch_id      INTEGER REFERENCES branches(id),
        party_id       INTEGER NOT NULL REFERENCES parties(id),
        outcome        TEXT NOT NULL CHECK (outcome IN ('promise','call_back','dispute','confirmed','ask_owner','note')),
        promise_amount REAL,
        promise_date   TEXT,
        next_date      TEXT,
        note           TEXT,
        CHECK (outcome <> 'promise' OR (promise_amount > 0 AND promise_date IS NOT NULL)),
        CHECK (outcome <> 'call_back' OR next_date IS NOT NULL)
      );
      CREATE INDEX follow_ups_party ON follow_ups(party_id, id);
      CREATE TRIGGER follow_ups_no_update BEFORE UPDATE ON follow_ups
      BEGIN SELECT RAISE(ABORT, 'follow_ups is a record: add a new note instead'); END;
      CREATE TRIGGER follow_ups_no_delete BEFORE DELETE ON follow_ups
      BEGIN SELECT RAISE(ABORT, 'follow_ups is a record: add a new note instead'); END;
    `);
  },

  // v16 (owner 2026-12-10): staff, named logins and salaries (src/db/staff.js).
  //   staff            the people; role owner / manager / cashier have a login (a users row with a
  //                    PIN), role staff has none (e.g. delivery). Salary per month.
  //   staff_changes    who changed a person's role, salary, PIN … and when (a record).
  //   activity_log     logins, wrong PINs, switching person, staff changes (a record).
  //   staff_advances   money handed to a person before salary day: they owe it (account staff:<id>).
  //   salary_payments  salary paid (owner's rule: the expense is booked when paid). The advance cut
  //                    from it clears staff:<id>; gross = paid + advance cut = the expense.
  // Logins at the counter are off until the owner switches them on (setting staff_logins).
  (db) => {
    const lock = (t) => `
      CREATE TRIGGER ${t}_no_update BEFORE UPDATE ON ${t}
      BEGIN SELECT RAISE(ABORT, '${t} is a record: it cannot change'); END;
      CREATE TRIGGER ${t}_no_delete BEFORE DELETE ON ${t}
      BEGIN SELECT RAISE(ABORT, '${t} is a record: it cannot change'); END;`;
    const appendOnly = (t) => `
      CREATE TRIGGER ${t}_no_update BEFORE UPDATE ON ${t}
      BEGIN SELECT RAISE(ABORT, '${t} is append-only: post a reversal instead'); END;
      CREATE TRIGGER ${t}_no_delete BEFORE DELETE ON ${t}
      BEGIN SELECT RAISE(ABORT, '${t} is append-only: post a reversal instead'); END;`;
    db.exec(`
      CREATE TABLE staff (
        id        INTEGER PRIMARY KEY,
        name      TEXT NOT NULL,
        phone     TEXT,
        job       TEXT,
        business  TEXT CHECK (business IS NULL OR business IN ('pets_medic','khosa_traders')),
        branch_id INTEGER REFERENCES branches(id),
        role      TEXT NOT NULL CHECK (role IN ('owner','manager','cashier','staff')),
        salary    REAL NOT NULL DEFAULT 0 CHECK (salary >= 0),
        joined    TEXT,
        left_on   TEXT,
        active    INTEGER NOT NULL DEFAULT 1,
        notes     TEXT,
        user_id   INTEGER REFERENCES users(id)
      );
      ALTER TABLE users ADD COLUMN staff_id INTEGER REFERENCES staff(id);

      CREATE TABLE staff_changes (
        id        INTEGER PRIMARY KEY,
        at        TEXT NOT NULL,
        staff_id  INTEGER NOT NULL REFERENCES staff(id),
        field     TEXT NOT NULL,
        old_value TEXT,
        new_value TEXT,
        user_id   INTEGER REFERENCES users(id)
      );
      ${lock('staff_changes')}

      CREATE TABLE activity_log (
        id      INTEGER PRIMARY KEY,
        at      TEXT NOT NULL,
        user_id INTEGER REFERENCES users(id),
        action  TEXT NOT NULL,
        detail  TEXT
      );
      ${lock('activity_log')}

      CREATE TABLE staff_advances (
        id             INTEGER PRIMARY KEY,
        ${TXN_COLS},
        staff_id       INTEGER NOT NULL REFERENCES staff(id),
        amount         REAL NOT NULL,
        payment_method TEXT NOT NULL,
        ${revCols('staff_advances')},
        CHECK (reversed_of IS NOT NULL OR amount > 0)
      );
      ${appendOnly('staff_advances')}

      CREATE TABLE salary_payments (
        id               INTEGER PRIMARY KEY,
        ${TXN_COLS},
        staff_id         INTEGER NOT NULL REFERENCES staff(id),
        month            TEXT NOT NULL,
        salary           REAL NOT NULL,
        bonus            REAL NOT NULL DEFAULT 0,
        deduction        REAL NOT NULL DEFAULT 0,
        deduction_reason TEXT,
        gross            REAL NOT NULL,
        advance_cut      REAL NOT NULL DEFAULT 0,
        paid             REAL NOT NULL,
        payment_method   TEXT NOT NULL,
        ${revCols('salary_payments')},
        CHECK (reversed_of IS NOT NULL OR gross > 0)
      );
      ${appendOnly('salary_payments')}
    `);
    // The owner's login becomes the first person on the staff list.
    for (const u of db.prepare("SELECT * FROM users WHERE role = 'office'").all()) {
      const id = Number(
        db
          .prepare(
            "INSERT INTO staff (name, role, branch_id, salary, user_id, active) VALUES (?, 'owner', ?, 0, ?, ?)",
          )
          .run(u.name, u.branch_id, u.id, u.active).lastInsertRowid,
      );
      db.prepare('UPDATE users SET staff_id = ? WHERE id = ?').run(id, u.id);
    }
  },
  // v17: register each branch under the business that owns it.
  (db) => {
    db.exec(`
      ALTER TABLE branches ADD COLUMN business TEXT NOT NULL DEFAULT 'pets_medic'
        CHECK (business IN ('pets_medic', 'khosa_traders'));
      UPDATE branches SET business = 'khosa_traders' WHERE code = 'KT';
    `);
  },
  // v18: keep removed branch IDs so the MySQL copy can catch up after an offline edit.
  (db) => {
    db.exec('CREATE TABLE branch_deletions (id INTEGER PRIMARY KEY)');
  },
  // v19: values of the owner's own product fields (src/db/productfields.js), JSON by field key.
  (db) => {
    db.exec("ALTER TABLE products ADD COLUMN extra TEXT NOT NULL DEFAULT '{}'");
  },
  // v20: Khosa Traders deliveries (src/db/deliveries.js). Paperwork, no money: an invoice given to a
  // delivery boy, and each step he takes as a row with its own time. Locked like every record.
  (db) => {
    const lock = (t) => `
      CREATE TRIGGER ${t}_no_update BEFORE UPDATE ON ${t}
      BEGIN SELECT RAISE(ABORT, '${t} is a record: it cannot change'); END;
      CREATE TRIGGER ${t}_no_delete BEFORE DELETE ON ${t}
      BEGIN SELECT RAISE(ABORT, '${t} is a record: it cannot change'); END;`;
    db.exec(`
      CREATE TABLE deliveries (
        id         INTEGER PRIMARY KEY,
        datetime   TEXT NOT NULL,
        branch_id  INTEGER NOT NULL REFERENCES branches(id),
        user_id    INTEGER REFERENCES users(id),
        business   TEXT NOT NULL CHECK (business = 'khosa_traders'),
        sale_id    INTEGER NOT NULL REFERENCES sales(id),
        rider_key  TEXT NOT NULL,
        rider      TEXT NOT NULL,
        customer   TEXT NOT NULL,
        phone      TEXT,
        address    TEXT NOT NULL,
        message    TEXT
      );
      CREATE INDEX deliveries_sale ON deliveries (sale_id);
      CREATE INDEX deliveries_rider ON deliveries (rider_key);
      CREATE TABLE delivery_events (
        id          INTEGER PRIMARY KEY,
        delivery_id INTEGER NOT NULL REFERENCES deliveries(id),
        datetime    TEXT NOT NULL,
        status      TEXT NOT NULL CHECK (status IN ('packed', 'delivered', 'cancelled')),
        user_id     INTEGER REFERENCES users(id),
        note        TEXT,
        UNIQUE (delivery_id, status)
      );
      ${lock('deliveries')}
      ${lock('delivery_events')}
    `);
  },
  // v21: a delivery may be counted in bags or boxes (10 bags of 15 kg); qty stays the total.
  (db) => {
    db.exec(`
      ALTER TABLE stock_receipt_lines ADD COLUMN packs REAL;
      ALTER TABLE stock_receipt_lines ADD COLUMN pack_size REAL;
    `);
  },
  // v22: the supplier's name as the cashier wrote it, when they are not on the list.
  (db) => {
    db.exec('ALTER TABLE stock_receipts ADD COLUMN supplier_name TEXT');
  },
  // v23: who the product comes from, by name (product template, 2026-12-24).
  (db) => {
    db.exec('ALTER TABLE products ADD COLUMN supplier TEXT');
  },
  // v24: a product that is a shower (bathing a pet): its profit is the Shower markup in Settings.
  (db) => {
    db.exec('ALTER TABLE products ADD COLUMN is_shower INTEGER NOT NULL DEFAULT 0');
  },
];

module.exports = { MIGRATIONS, APPEND_ONLY, hashPin };
