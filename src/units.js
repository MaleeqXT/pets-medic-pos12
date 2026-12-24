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
  // unit: [name in the lists, one of it, many of it, other spellings]
  const UNITS = {
    PCS: ['Pieces', 'piece', 'pieces', ['PC', 'PEICE', 'PEICES', 'NOS', 'EACH']],
    KG: ['Kilogram', 'kg', 'kg', ['KGS', 'KILO', 'KILOS', 'KILOGRAMS']],
    GRAM: ['Gram', 'gram', 'grams', ['G', 'GM', 'GMS', 'GR']],
    BOX: ['Box', 'box', 'boxes', []],
    PACKET: ['Packet', 'packet', 'packets', ['PKT', 'PKTS', 'PACK', 'PACKS']],
    BAG: ['Bag', 'bag', 'bags', []],
    BOTTLE: ['Bottle', 'bottle', 'bottles', []],
    VIAL: ['Vial', 'vial', 'vials', ['VAIL', 'VAILS']],
    STRIP: ['Strip', 'strip', 'strips', []],
    TABLET: ['Tablet', 'tablet', 'tablets', ['TAB', 'TABS']],
    LTR: ['Litre', 'litre', 'litres', ['LITER', 'LITERS', 'LTRS']],
    ML: ['Millilitre', 'ml', 'ml', ['MLS']],
    DOZEN: ['Dozen', 'dozen', 'dozen', ['DOZENS', 'DZ']],
  };
  const KNOWN = new Map();
  for (const [unit, [label, one, many, more]] of Object.entries(UNITS))
    for (const s of [unit, label, one, many, ...more]) KNOWN.set(s.toUpperCase(), unit);
  /** The name of a unit in a list: "Pieces (PCS)"; an own unit is shown as typed. */
  const label = (unit) => (UNITS[unit] ? `${UNITS[unit][0]} (${unit})` : unit);
  /** A quantity in words: "5 pieces", "1 box", "12.5 kg". */
  function say(qty, unit) {
    const u = normUnit(unit);
    const n = Number(qty).toLocaleString('en-PK', { maximumFractionDigits: 3 });
    if (u === 'SERVICE') return `${n} ${Math.abs(qty) === 1 ? 'time' : 'times'}`;
    if (!UNITS[u]) return `${n} ${looksLikePackSize(u) ? `x ${u}` : u}`;
    return `${n} ${UNITS[u][Math.abs(qty) === 1 ? 1 : 2]}`;
  }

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
  /** Counted one by one, so half of it cannot arrive: pieces, boxes, vials… not kg or litres. */
  const whole = (unit) => {
    const u = normUnit(unit);
    return (
      looksLikePackSize(u) || (!!UNITS[u] && !['KG', 'GRAM', 'LTR', 'ML', 'DOZEN'].includes(u))
    );
  };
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
    const one = UNITS[u] ? UNITS[u][1] : size ? 'pack' : u.toLowerCase();
    const many = UNITS[u] ? UNITS[u][2] : size ? 'packs' : u;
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
    ['unit', 'sale_price / purchase_price', 'opening_stock / low_alert', 'At the counter'],
    ['KG', 'for 1 kg', 'in kg (e.g. 250 = 250 kg)', 'sold by weight: type grams or rupees'],
    ['PCS', 'for 1 piece', 'number of pieces', 'sold as whole pieces'],
    ['VIAL', 'for 1 vial', 'number of vials', 'sold as whole vials'],
    ['BOX', 'for 1 box', 'number of boxes', 'sold as whole boxes'],
    ['GRAM', 'for 1 gram', 'number of grams', 'type the number of grams'],
    [
      'PACKET, BAG, BOTTLE, STRIP, TABLET, LTR, ML, DOZEN',
      'for 1 of that unit',
      'number of that unit',
      'sold as a count',
    ],
    [''],
    ['Rule', 'What to do'],
    [
      'One unit per product',
      'Use the same unit for the sale price, the purchase price and the stock. Never mix them.',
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
      'opening_stock and purchase_price are used only for a product that has no stock in the app yet.',
    ],
    [
      'supplier',
      'Who you buy the product from, written as on their account. Then Find sales can tell how much of a supplier was sold.',
    ],
    [
      'Other columns',
      'expiry_req = Y or N. Products are saved for the business you are in when you upload the file.',
    ],
  ];

  return {
    normUnit,
    byWeight,
    whole,
    looksLikePackSize,
    rule,
    TEMPLATE_RULES,
    label,
    say,
    MAIN: Object.keys(UNITS),
  };
});
