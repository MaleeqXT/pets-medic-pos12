// The owner's own product fields (Size, Flavour, Barcode...), made on the Products page.
// The list of fields is setting `product_fields`; a product keeps its values in products.extra
// (JSON, by field key). Removing a field only hides it: the values stay, and come back when a
// field with the same name is added again.

const { PostingError } = require('./ledger');

const SETTING = 'product_fields';
const TYPES = ['text', 'number', 'date', 'list'];
const MAX_FIELDS = 20;
// Names the product already uses (also the Excel template's column names).
const TAKEN = new Set(
  `id code name urdu_name company category unit stock opening_stock opening_qty opening_cost cost price
   sale_price trade_price low_alert expiry_req is_service sell_by_weight business active margin extra`.split(
    /\s+/,
  ),
);

/** "Pack Size" → "pack_size": the field's key, and its column name in the Excel file. */
const fieldKey = (name) =>
  String(name ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_');

function listFields(db) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(SETTING);
  return row ? JSON.parse(row.value) : [];
}
function store(db, fields) {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(SETTING, JSON.stringify(fields));
}

/** f: { key? (an existing field), name, type, options[] (type list), show (column in the list) } */
function saveField(db, f) {
  return db.transaction(() => {
    const fields = listFields(db);
    const old = f?.key ? fields.find((x) => x.key === f.key) : null;
    if (f?.key && !old) throw new PostingError('Field not found');
    const name = String(f?.name ?? '')
      .trim()
      .replace(/\s+/g, ' ');
    const key = fieldKey(name);
    if (!name || name.length > 40)
      throw new PostingError('Give the field a name (up to 40 letters)');
    if (TAKEN.has(key) || key.startsWith('_'))
      throw new PostingError(`"${name}" is already part of every product. Choose another name`);
    if (fields.some((x) => x !== old && (x.key === key || fieldKey(x.name) === key)))
      throw new PostingError(`There is already a field "${name}"`);
    if (!TYPES.includes(f.type)) throw new PostingError('Choose the kind of field');
    const options =
      f.type === 'list'
        ? [...new Set((f.options || []).map((o) => String(o).trim().slice(0, 80)).filter(Boolean))]
        : [];
    if (f.type === 'list' && !options.length) throw new PostingError('Write at least one choice');
    if (!old && fields.length >= MAX_FIELDS)
      throw new PostingError(`Up to ${MAX_FIELDS} own fields are possible`);
    const field = { key: old ? old.key : key, name, type: f.type, options, show: f.show !== false };
    if (old) fields[fields.indexOf(old)] = field;
    else fields.push(field);
    store(db, fields);
    return field;
  })();
}

function deleteField(db, key) {
  return db.transaction(() => {
    const fields = listFields(db);
    const field = fields.find((x) => x.key === key);
    if (!field) throw new PostingError('Field not found');
    store(
      db,
      fields.filter((x) => x !== field),
    );
    return field;
  })();
}

/** One value as it is kept, or null for blank. Throws a plain message when it does not fit. */
function cleanValue(field, value) {
  const v = String(value ?? '').trim();
  if (!v) return null;
  if (field.type === 'number') {
    const n = Number(v.replace(/,/g, ''));
    if (!Number.isFinite(n)) throw new PostingError(`${field.name} must be a number`);
    return n;
  }
  if (field.type === 'date') {
    // Excel hands a date over as a day number
    const day = /^\d{5}$/.test(v)
      ? new Date((Number(v) - 25569) * 86400000).toISOString().slice(0, 10)
      : v;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day)))
      throw new PostingError(`${field.name} must be a date (yyyy-mm-dd)`);
    return day;
  }
  return v.slice(0, 200);
}

/** The product's values after a save: fields not mentioned keep what they had. */
function mergeValues(fields, oldExtra, given) {
  const values = { ...JSON.parse(oldExtra || '{}') };
  for (const field of fields) {
    if (!given || !Object.hasOwn(given, field.key)) continue;
    const v = cleanValue(field, given[field.key]);
    if (v == null) delete values[field.key];
    else values[field.key] = v;
  }
  return JSON.stringify(values);
}

module.exports = { listFields, saveField, deleteField, cleanValue, mergeValues, fieldKey };
