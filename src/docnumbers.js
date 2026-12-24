// One number for every document (owner, 2026-12-23): invoice, purchase order, payment received,
// payment to a supplier, purchase, return, OPD visit, expense, voucher…
//
//   INV-B4-000123  =  kind (INV) - branch (B4) - the record's own number, six digits
//
// The number is made from the record's permanent id and the branch it was entered in, so it is
// given at the moment of saving, never repeats, never changes and nobody can type or edit it.
// Nothing extra is stored. Used by the database side, the printouts and the screens alike, so a
// number reads the same on paper, in a ledger, in Excel and in the search box.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DOCNUMBERS = factory();
})(typeof self !== 'undefined' ? self : this, () => {
  // table → its prefix (or how the row decides it)
  const PREFIX = {
    sales: 'INV',
    orders: (r) => (r.kind === 'purchase' ? 'ORD' : 'SO'),
    payments: (r) => (r.direction === 'out' ? 'PAY' : 'REC'),
    purchases: 'PO', // what is bought is a purchase order (owner, 2026-12-23; was PUR)
    sale_returns: 'SR',
    purchase_returns: 'PR',
    opd: 'OPD',
    expenses: 'EXP',
    vouchers: (r) => (r.kind === 'journal' ? 'JV' : 'VCH'),
    adjustments: 'ADJ',
    opening_entries: 'OB',
    stock_transfers: 'TRF',
    stock_receipts: 'GRN',
    staff_advances: 'ADV',
    salary_payments: 'SAL',
    cash_counts: 'CNT',
  };
  // What a document is called in a ledger.
  const NAME = {
    sales: 'Sale Invoice',
    sale_returns: 'Sale Return',
    opd: 'OPD Visit',
    opening_entries: 'Opening Balance',
    purchases: 'Purchase Order',
    purchase_returns: 'Purchase Return',
    vouchers: 'Journal Voucher',
    expenses: 'Expense',
    adjustments: 'Stock Adjustment',
    stock_transfers: 'Branch Transfer',
    stock_receipts: 'Stock Received',
  };
  // prefix → [table, the column that tells the two kinds apart, its values]
  const KINDS = {
    INV: ['sales'],
    PO: ['purchases'],
    ORD: ['orders', 'kind', ['purchase']],
    SO: ['orders', 'kind', ['sale']],
    REC: ['payments', 'direction', ['in']],
    PAY: ['payments', 'direction', ['out']],
    SR: ['sale_returns'],
    PR: ['purchase_returns'],
    OPD: ['opd'],
    EXP: ['expenses'],
    JV: ['vouchers', 'kind', ['journal']],
    VCH: ['vouchers', 'kind', ['cashout', 'transfer', 'income']],
    ADJ: ['adjustments'],
    OB: ['opening_entries'],
    TRF: ['stock_transfers'],
    GRN: ['stock_receipts'],
    ADV: ['staff_advances'],
    SAL: ['salary_payments'],
    CNT: ['cash_counts'],
  };
  const EXTRA = { orders: 'kind', payments: 'direction', vouchers: 'kind' };

  // Where several branches' books are read as one (src/db/scopebooks.js), an entry of another
  // branch carries its own id plus SLOT x that branch's place in the list. The number is its own.
  const SLOT = 1e9;
  const ownId = (id) => id % SLOT;

  /** The number of one record. row: { id, branch_id, kind?/direction? } */
  function docNo(table, row) {
    const made = PREFIX[table];
    if (!made || row?.id == null) return `#${row?.id ?? '?'}`;
    const prefix = typeof made === 'function' ? made(row) : made;
    const branch = row.branch_id == null ? '' : `B${row.branch_id}-`;
    return `${prefix}-${branch}${String(ownId(row.id)).padStart(6, '0')}`;
  }

  /** Its name and number as every ledger writes it: "Sale Invoice INV-B4-000123". */
  function docRef(table, no) {
    const name =
      table === 'payments'
        ? no.startsWith('PAY')
          ? 'Supplier Payment'
          : 'Customer Receipt'
        : NAME[table] || table;
    return `${name} ${no}`;
  }

  /** docNumbers(db) → (table, id) → the number, read from the record itself. */
  function docNumbers(db) {
    const statements = new Map();
    return (table, id) => {
      if (!PREFIX[table]) return `#${id}`;
      if (!statements.has(table)) {
        let found = null;
        try {
          const extra = EXTRA[table] ? `, ${EXTRA[table]}` : '';
          found = db.prepare(`SELECT id, branch_id${extra} FROM ${table} WHERE id = ?`);
        } catch {
          /* a branch file from an older app may not have the table */
        }
        statements.set(table, found);
      }
      return docNo(table, statements.get(table)?.get(id) || { id });
    };
  }

  // Entries brought in from the old Retail Plus books carry its number at the start of their note.
  const OLD = /^Retail Plus (bill|receipt|purchase|supplier payment) (\d+)/;
  /** { word, no } of an entry that came from Retail Plus, else null. */
  function oldNo(note) {
    const m = OLD.exec(note || '');
    return m ? { word: m[1], no: Number(m[2]) } : null;
  }

  /**
   * What somebody typed in a search box → { prefix?, branch?, id } or null when it is not a number.
   * "INV-B4-000123", "inv 123", "po12", "REC-45", "#123", "123" and the old "RP-6" all work.
   */
  function parse(text) {
    const m = /^#?(?:([a-z]{2,3})[\s\-#]*(?:b(\d{1,3})[\s-]+)?)?(\d{1,12})$/i.exec(
      String(text || '').trim(),
    );
    if (!m) return null;
    let prefix = m[1] ? m[1].toUpperCase() : '';
    if (prefix === 'PUR') prefix = 'PO'; // printed before the change
    if (prefix && prefix !== 'RP' && !KINDS[prefix]) return null;
    return { prefix, branch: m[2] ? Number(m[2]) : null, id: Number(m[3]) };
  }

  /** Does a record carry the number asked for? row: { id, no, note } */
  function matches(asked, row) {
    if (!asked) return false;
    if (asked.prefix !== 'RP' && ownId(row.id) === asked.id) {
      const [prefix, branch] = String(row.no).split('-');
      if (!asked.prefix) return true;
      if (prefix === asked.prefix && (asked.branch == null || branch === `B${asked.branch}`))
        return true;
    }
    return (!asked.prefix || asked.prefix === 'RP') && oldNo(row.note)?.no === asked.id;
  }

  return { SLOT, ownId, PREFIX, KINDS, NAME, docNo, docRef, docNumbers, oldNo, parse, matches };
});
