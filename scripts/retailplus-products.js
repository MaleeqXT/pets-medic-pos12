// Converts a Retail Plus product export (.xls/.xlsx, "Product Code / Product Name / C.Stock …"
// columns) into the app's product template, for the owner to REVIEW before importing.
//
//   node scripts/retailplus-products.js "<export.xls>" "<output.xlsx>"
//
// Nothing is guessed silently: every cleaning decision is written into the "check" column.
// Retail Plus stock is never trusted as opening stock — it must be confirmed by a physical count.

const path = require('node:path');
const XLSX = require('xlsx');

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error('usage: node scripts/retailplus-products.js <export.xls> <output.xlsx>');
  process.exit(1);
}

const JUNK = /^(test( \d+)?|rent|previous reci?eve)$/i;
const SERVICE = /^(rx|deworming|bath|surgery|cutting|culture sensitivity.*|rx\s*,\s*deworming.*)$/i;
const CATCH_ALL = /^(accesories|accessories|treat|jelly|drop'?s|vaccine|n&d|stater|grass stick)$/i;
const KT_DEPTS = ['KHOSA TRADERS', 'VACCINE'];
const PM_DEPTS = ['THE PETS MEDICARE'];

const isPlaceholderStock = (q) => q >= 90000 || (/^99/.test(String(Math.trunc(q))) && q >= 990);

const wb = XLSX.readFile(input);
const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
if (!rows.length || !('Product Code' in rows[0])) {
  console.error('Not a Retail Plus product export (no "Product Code" column).');
  process.exit(1);
}

const nameCount = {};
rows.forEach((r) => {
  const k = String(r['Product Name']).trim().toUpperCase();
  nameCount[k] = (nameCount[k] || 0) + 1;
});

const out = rows.map((r) => {
  const check = [];
  const name = String(r['Product Name']).replace(/\s+/g, ' ').trim();
  const dept = String(r.Department || '')
    .trim()
    .toUpperCase();
  const company = String(r.Company || '').trim();

  let business;
  if (KT_DEPTS.includes(dept)) business = 'KT';
  else if (PM_DEPTS.includes(dept)) business = 'PM';
  else if (/^the pets medic$/i.test(company)) {
    business = 'PM';
    check.push('business from company (no department)');
  } else if (company) {
    business = 'KT';
    check.push('business from company (no department)');
  } else {
    business = 'PM';
    check.push('BUSINESS UNKNOWN — no department or company; set PM or KT');
  }

  let active = 'Y';
  if (JUNK.test(name)) {
    active = 'N';
    check.push('JUNK entry — not a product, imported as inactive');
  }

  const is_service = SERVICE.test(name) ? 'Y' : 'N';
  if (is_service === 'Y') check.push('looks like a SERVICE — marked as service (no stock)');
  if (CATCH_ALL.test(name)) check.push('generic catch-all item — sell the real products instead?');
  if (nameCount[name.toUpperCase()] > 1) check.push('duplicate name — check pack size / merge');

  const q = Number(r['C.Stock']) || 0;
  let opening_stock = '';
  if (is_service === 'Y' || active === 'N') opening_stock = '';
  else if (q < 0) check.push(`NEGATIVE stock in Retail Plus (${q}) — count it`);
  else if (isPlaceholderStock(q)) check.push(`PLACEHOLDER stock in Retail Plus (${q}) — count it`);
  // Left blank on purpose: Retail Plus figures (e.g. 29,988 BRO MOL-30) are not counts. The
  // Retail Plus number stays visible in retailplus_stock for comparison.
  else if (q > 0) check.push(`Retail Plus shows ${q} — count it and type the count`);
  else opening_stock = 0;

  const avg = Number(r['Avg Cost']) || 0,
    tp = Number(r['TP Rate']) || 0,
    retail = Number(r['Retail Rate']) || 0;
  let cost = '';
  if (avg > 1 && !(tp > 1 && avg < tp * 0.2)) cost = avg;
  else if (tp > 1) {
    cost = tp;
    check.push(`avg cost ${avg} looks wrong — using TP ${tp}`);
  } else if (is_service === 'N' && active === 'Y')
    check.push(`COST MISSING (avg ${avg}, TP ${tp}) — enter the real cost`);
  if (cost && tp > 1 && Math.abs(cost - tp) / tp > 0.5)
    check.push(`avg cost ${cost} far from TP ${tp} — check`);
  if (retail <= 10 && is_service === 'N' && active === 'Y')
    check.push(`sale price ${retail} looks like a placeholder`);
  if (cost && retail && retail < cost) check.push('sale price below cost');
  if (cost && retail > 10 && cost < retail * 0.05)
    check.push(`COST ${cost} is under 5% of sale price ${retail} — placeholder?`);

  return {
    code: String(r['Product Code']).trim(),
    name,
    urdu_name: r['Product Name In Urdu'] || '',
    company,
    category: r['Sub Category'] || '',
    unit: String(r.UOM || 'PCS').trim(),
    sell_by_weight: 'N',
    opening_stock,
    cost,
    sale_price: retail,
    trade_price: tp,
    low_alert: '',
    expiry_req: r['Product Expiry Must Required'] === true ? 'Y' : 'N',
    is_service,
    business,
    active,
    retailplus_stock: q,
    retailplus_avg_cost: avg,
    check: check.join('; '),
  };
});

const cols = [
  'code',
  'name',
  'urdu_name',
  'company',
  'category',
  'unit',
  'sell_by_weight',
  'opening_stock',
  'cost',
  'sale_price',
  'trade_price',
  'low_alert',
  'expiry_req',
  'is_service',
  'business',
  'active',
  'retailplus_stock',
  'retailplus_avg_cost',
  'check',
];
const ws = XLSX.utils.json_to_sheet(out, { header: cols });
ws['!cols'] = cols.map((c) => ({ wch: c === 'check' ? 90 : c === 'name' ? 32 : 12 }));
const owb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(owb, ws, 'products');
const info = XLSX.utils.aoa_to_sheet([
  ['How to use this sheet'],
  [
    '1. Count every product on the cut-off date and type the count into opening_stock (leave blank = no stock).',
  ],
  [
    '2. Fix every row whose "check" column mentions UNKNOWN, MISSING, PLACEHOLDER, NEGATIVE or JUNK.',
  ],
  ['3. business: PM = The Pets Medic, KT = Khosa Traders. active: N keeps the code but hides it.'],
  [
    '4. In the app: Owner → Products → Upload Excel. A preview lists any remaining problems before anything is saved.',
  ],
  [
    'Columns retailplus_stock, retailplus_avg_cost and check are for reference only and are ignored by the import.',
  ],
]);
XLSX.utils.book_append_sheet(owb, info, 'read me');
XLSX.writeFile(owb, output);

const n = (f) => out.filter(f).length;
console.log(`${out.length} products → ${output}`);
console.log(
  `  PM ${n((o) => o.business === 'PM')}, KT ${n((o) => o.business === 'KT')}, inactive (junk) ${n((o) => o.active === 'N')}, services ${n((o) => o.is_service === 'Y')}`,
);
console.log(
  `  Retail Plus stock left blank to count ${n((o) => /count it and type/.test(o.check))}, placeholder/negative stock blanked ${n((o) => /PLACEHOLDER|NEGATIVE/.test(o.check))}`,
);
console.log(
  `  cost missing ${n((o) => /COST MISSING/.test(o.check))}, business unknown ${n((o) => /UNKNOWN/.test(o.check))}`,
);
