// The unit rule (owner's decision 2026-12-07): a product's UNIT is how it is counted, and the unit
// decides everything else. The sale price, the trade price and the cost are for ONE unit; opening
// stock, stock and the low-stock alert are a NUMBER of units.
//   KG   → price per kg, stock in kg, sold by weight at the counter (grams or rupees typed)
//   PCS  → price per piece, stock in pieces
//   VIAL → price per vial, stock in vials
// Any other unit (LTR, PACKET, BOTTLE…) works like PCS: price for one, stock as a count.
// A pack size is NOT a unit: "Mr Pet 1 KG bag" sold as a sealed bag is unit PCS with the size in
// its name. Used by the database (master.js), the product form, the price sheet and the template.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.UNITS = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const SPELLINGS = {
    KG: ['KG', 'KGS', 'KILO', 'KILOS', 'KILOGRAM', 'KILOGRAMS'],
    PCS: ['PCS', 'PC', 'PIECE', 'PIECES', 'PEICE', 'PEICES', 'NOS', 'EACH'],
    VIAL: ['VIAL', 'VIALS', 'VAIL', 'VAILS'],
  };
  const KNOWN = new Map();
  for (const [unit, list] of Object.entries(SPELLINGS)) for (const s of list) KNOWN.set(s, unit);

  /** "kgs" → "KG", "Vails" → "VIAL", "" → "PCS"; anything else is kept as typed. */
  function normUnit(raw) {
    const typed = String(raw == null ? '' : raw)
      .trim()
      .replace(/\s+/g, ' ');
    if (!typed) return 'PCS';
    return KNOWN.get(typed.toUpperCase().replace(/\./g, '')) || typed;
  }
  /** Only unit KG is sold by weight. */
  const byWeight = (unit) => normUnit(unit) === 'KG';
  /** "1 KG", "250 gm", "5 LTR": a pack size typed where the unit belongs. */
  const looksLikePackSize = (unit) => /^\d/.test(String(unit == null ? '' : unit).trim());

  /** What the unit means, in words, for the form and the template. */
  function rule(unit) {
    const u = normUnit(unit);
    if (u === 'KG')
      return {
        unit: u,
        price: 'for 1 kg',
        stock: 'in kg',
        text: 'Price and cost are for 1 kg. Stock is in kg. Sold by weight: the counter types grams or rupees.',
      };
    const size = looksLikePackSize(u); // "250 gm": counted as packs
    const one = u === 'PCS' ? 'piece' : size ? 'pack' : u.toLowerCase();
    const many = u === 'PCS' ? 'pieces' : u === 'VIAL' ? 'vials' : size ? 'packs' : u;
    return {
      unit: u,
      price: `for 1 ${one}`,
      stock: `in ${many}`,
      text: `Price and cost are for 1 ${one}. Stock is the number of ${many}.`,
    };
  }

  // The rules as rows for the "Read me" sheet of the product template.
  const TEMPLATE_RULES = [
    ['How to fill the Products sheet'],
    ['The UNIT column decides everything. Prices are for ONE unit; stock is a NUMBER of units.'],
    [''],
    ['unit', 'sale_price / trade_price / cost', 'opening_stock / low_alert', 'At the counter'],
    ['KG', 'for 1 kg', 'in kg (e.g. 250 = 250 kg)', 'sold by weight: type grams or rupees'],
    ['PCS', 'for 1 piece', 'number of pieces', 'sold as whole pieces'],
    ['VIAL', 'for 1 vial', 'number of vials', 'sold as whole vials'],
    [
      'other (LTR, PACKET, BOTTLE…)',
      'for 1 of that unit',
      'number of that unit',
      'sold as a count',
    ],
    [''],
    ['Rule', 'What to do'],
    [
      'One unit per product',
      'Use the same unit for the price, the cost and the stock. Never mix them.',
    ],
    ['Loose feed', 'Unit KG. A 20 kg bag received = 20 added to stock. Price = the price of 1 kg.'],
    [
      'Sealed packs',
      'A pack sold only as a pack is unit PCS, with the size in the name (e.g. "Dog shampoo 250 ml").',
    ],
    [
      'No sizes in unit',
      'Do not write "1 KG" or "250 gm" in the unit column. The unit is how you COUNT it.',
    ],
    [
      'Spellings',
      'kg, Kgs, Kilo are read as KG. pc, piece are read as PCS. vials, vails are read as VIAL.',
    ],
    [
      'Sold by weight',
      'Only unit KG is sold by weight. There is no separate by-weight column any more.',
    ],
    [
      'Column names',
      'Keep the names in row 1 of the Products sheet. Matching codes update, new codes add.',
    ],
    [
      'Opening stock',
      'opening_stock and cost are used only for a product that has no stock in the app yet.',
    ],
    [
      'Other columns',
      'business = PM (The Pets Medic) or KT (Khosa Traders). expiry_req / is_service = Y or N.',
    ],
  ];

  return {
    normUnit,
    byWeight,
    looksLikePackSize,
    rule,
    TEMPLATE_RULES,
    MAIN: ['PCS', 'KG', 'VIAL'],
  };
});
