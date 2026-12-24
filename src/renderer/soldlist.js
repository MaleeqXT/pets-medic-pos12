"use strict";
/* The sales summary (owner, 2026-12-23): the first page of every day and period report. Sales by
   category, then by item: how many kg, pieces or vials were sold, the amount and
   its share of all sales. Returns and reversed bills are taken out, a discount on the whole bill is
   shared over its products, OPD medicines and services count too, so it adds up to the sales.
   Used by Day-end (figures: drill.dayEnd), the Day book, the Business report, the counter's day
   summary, Day report and Period report. */

const soldNumber = (v) => Number(v).toLocaleString("en-PK", { maximumFractionDigits: 3 });

/** One row per item, the biggest amount first. An item sold in two units (its unit was changed, or two
 *  branches count it differently) keeps both: units = { PCS: 5, KG: 2 }. */
function soldRows(lines) {
  const by = new Map();
  // the category set on this PC counts, so the owner sets it once for every branch's sales
  const own = new Map(
    (appData?.products || [])
      .filter((p) => p.category && (mode === "office" ? inBiz(p) : p.business === shownBusiness()))
      .map((p) => [p.business + "|" + p.name.trim().toUpperCase(), p.category]),
  );
  for (const l of lines) {
    const unit = l.unit === "SERVICE" ? l.unit : UNITS.normUnit(l.unit),
      // all businesses: the same name in both stays two items
      key =
        (l.business ? l.business + "|" : "") +
        (l.unit === "SERVICE" ? "service|" : "") +
        l.name.trim().replace(/\s+/g, " ").toUpperCase(),
      x = by.get(key) || { name: l.name.trim(), units: {}, returned: 0, amount: 0, at: [] };
    x.category ||=
      (l.unit === "SERVICE"
        ? ""
        : own.get((l.business || shownBusiness()) + "|" + l.name.trim().toUpperCase())) ||
      l.category ||
      "";
    x.units[unit] = (x.units[unit] || 0) + l.qty;
    x.returned += l.returned || 0;
    x.amount += l.amount;
    if (l.branch) x.at.push([l.branch, l.qty, unit]);
    by.set(key, x);
  }
  const r3 = (n) => Math.round(n * 1000) / 1000;
  return [...by.values()]
    .map((x) => {
      const units = Object.fromEntries(
        Object.entries(x.units)
          .map(([u, q]) => [u, r3(q)])
          .filter(([, q], _, all) => q || all.length === 1),
      );
      const [unit, qty] = Object.entries(units)[0] || ["PCS", 0];
      return { ...x, units, unit, qty, mixed: Object.keys(units).length > 1 };
    })
    .map((x) => ({
      ...x,
      returned: r3(x.returned),
      amount: Math.round(x.amount * 100) / 100,
    }))
    .filter((x) => x.qty || x.amount || x.returned)
    .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
}
/** The same from the counter's own bills and visits. */
function soldFrom(sales, opd) {
  const lines = [];
  const add = (l, share, back) => {
    const p = prod(l.productId);
    lines.push({
      name: p?.name || "?",
      unit: p?.unit,
      category: p?.category,
      qty: l.qtyBase,
      amount: l.amount * share,
      returned: back ? -l.qtyBase : 0,
    });
  };
  for (const s of sales)
    for (const l of s.lines || [])
      add(l, !s.isReturn && s.subtotal ? s.total / s.subtotal : 1, s.isReturn);
  for (const o of opd) {
    for (const l of o.products || []) add(l, 1, false);
    for (const x of o.services || [])
      lines.push({
        name: x.name,
        unit: "SERVICE",
        category: "OPD services",
        qty: o.isReversal ? -1 : 1,
        amount: x.fee,
      });
  }
  return soldRows(lines);
}
const soldTotal = (rows) => rows.reduce((t, x) => t + x.amount, 0);
/** "5 pieces", "12.5 kg": how much of the item was sold. */
const soldQty = (x) =>
  Object.entries(x.units)
    .map(([unit, qty]) => UNITS.say(qty, unit))
    .join(" + ");
/** "12.5 kg · 40 pieces": a total per unit, because kg and pieces cannot be added together. */
function soldUnits(rows) {
  const by = {};
  for (const x of rows)
    for (const [unit, qty] of Object.entries(x.units)) by[unit] = (by[unit] || 0) + qty;
  return Object.entries(by)
    .map(([unit, qty]) => UNITS.say(qty, unit))
    .join(" · ");
}
const soldNote = (x) =>
  [
    x.at.length > 1 ? x.at.map(([b, q, u]) => `${b} ${UNITS.say(q, u)}`).join(" · ") : "",
    x.returned > 0 ? `${soldNumber(x.returned)} returned, already taken out` : "",
  ]
    .filter(Boolean)
    .join(" · ");

const soldShare = (amount, total) => (total > 0 ? amount / total : 0);
const soldPercent = (v) => (v && Math.abs(v) < 0.001 ? "<0.1%" : `${(v * 100).toFixed(1)}%`);

/** The categories of the rows, the biggest amount first. */
function soldCategories(rows) {
  const by = new Map();
  for (const x of rows) {
    const name = (x.category || "").trim() || "No category",
      key = name.toUpperCase(),
      c = by.get(key) || { name, rows: [], amount: 0 };
    c.rows.push(x);
    c.amount += x.amount;
    by.set(key, c);
  }
  return [...by.values()].sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
}
/** What the figures say, in a few short lines. */
function soldInsights(rows) {
  const total = soldTotal(rows);
  if (total <= 0) return [];
  const cats = soldCategories(rows),
    best = rows[0],
    of = (amount) => `${soldPercent(soldShare(amount, total))} of sales`;
  return [
    cats.length > 1 ? `Biggest category: ${cats[0].name}, ${of(cats[0].amount)}` : "",
    `Best seller: ${best.name}, ${soldQty(best)}, Rs ${formatNumber(best.amount)}, ${of(best.amount)}`,
    rows.length > 5 ? `Top 5 items: ${of(soldTotal(rows.slice(0, 5)))}` : "",
  ].filter(Boolean);
}
const soldCount = (n) => `${n} ${n === 1 ? "item" : "items"}`;

/** The summary for a page or a document; amount = how that page writes its rupees. */
function soldHtml(rows, amount = formatNumber) {
  if (!rows.length) return '<h4>Sales summary</h4><p class="muted">Nothing sold.</p>';
  const total = soldTotal(rows);
  const share = (v) => `<td class="n">${soldPercent(soldShare(v, total))}</td>`;
  return `<h4>Sales summary</h4>
    <ul class="notes">${soldInsights(rows)
      .map((l) => `<li>${escapeHtml(l)}</li>`)
      .join("")}</ul>
    <h4>Sales by category</h4>
    <table class="sold-c">
      <thead><tr><th>Category</th><th class="n">Items</th><th class="n">Quantity sold</th><th class="n">Amount</th><th class="n">Share</th></tr></thead>
      <tbody>${soldCategories(rows)
        .map(
          (c) =>
            `<tr><td><b>${escapeHtml(c.name)}</b></td><td class="n">${c.rows.length}</td><td class="n">${escapeHtml(soldUnits(c.rows))}</td><td class="n">${amount(c.amount)}</td>${share(c.amount)}</tr>`,
        )
        .join("")}
        <tr class="tot b"><td>Total</td><td class="n">${rows.length}</td><td class="n">${escapeHtml(soldUnits(rows))}</td><td class="n">${amount(total)}</td><td></td></tr>
      </tbody>
    </table>
    <h4>Sales by item</h4>
    <table class="sold-t">
      <thead><tr><th>Item</th><th>Category</th><th class="n">Sold</th><th class="n">Amount</th><th class="n">Share</th></tr></thead>
      <tbody>${rows
        .map(
          (x) =>
            `<tr${x.qty < 0 ? ' class="rev"' : ""}><td>${escapeHtml(x.name)}${soldNote(x) ? `<div class="muted" style="font-size:11px">${escapeHtml(soldNote(x))}</div>` : ""}</td><td>${escapeHtml(x.category || "–")}</td><td class="n"><b>${escapeHtml(soldQty(x))}</b></td><td class="n">${amount(x.amount)}</td>${share(x.amount)}</tr>`,
        )
        .join("")}
        <tr class="tot b"><td>Total: ${soldCount(rows.length)}</td><td></td><td class="n">${escapeHtml(soldUnits(rows))}</td><td class="n">${amount(total)}</td><td></td></tr>
      </tbody>
    </table>`;
}

/** The summary as an Excel sheet for XLSX_STYLED.build: the first sheet of the report. */
function soldSheet(rows, period) {
  const total = soldTotal(rows);
  const cols = [
    { h: "Item", w: 34 },
    { h: "Category", w: 20 },
    { h: "Quantity sold", w: 14, t: "num" },
    { h: "Unit", w: 9 },
    { h: "Amount (Rs)", w: 15, t: "money" },
    { h: "Share", w: 9, t: "pct" },
    { h: "Note", w: 44 },
  ];
  return {
    name: "Sales summary",
    title: "Sales summary",
    subtitle: `${shownName()} · ${period}`,
    landscape: true,
    blocks: [
      {
        heading: "Sales by category",
        cols: [
          { h: "Category", w: 34 },
          { h: "Quantity sold", w: 20 },
          { h: "Items", w: 14, t: "int" },
          { h: "Amount (Rs)", w: 15, t: "money" },
          { h: "Share", w: 14, t: "pct" },
        ],
        rows: soldCategories(rows).map((c) => [
          c.name,
          soldUnits(c.rows),
          c.rows.length,
          c.amount,
          soldShare(c.amount, total),
        ]),
        total: ["Total", soldUnits(rows), rows.length, total, ""],
        note: rows.length ? "" : "Nothing sold.",
      },
      {
        heading: "Sales by item",
        cols,
        rows: rows.map((x) => ({
          v: [
            x.name,
            x.category || "",
            x.mixed ? soldQty(x) : x.qty,
            x.mixed ? "" : UNITS.say(x.qty, x.unit).replace(/^\S+ /, ""),
            x.amount,
            soldShare(x.amount, total),
            soldNote(x),
          ],
          red: x.qty < 0,
        })),
        total: ["Total", "", "", "", total, "", ""],
      },
    ],
  };
}

/** The summary at the front of a jsPDF report, under its heading; the rest starts on a new page.
 *  Returns the height where that starts. */
function soldPdf(doc, rows, y) {
  if (!rows || !rows.length) return y;
  const total = soldTotal(rows);
  const share = (v) => soldPercent(soldShare(v, total));
  y = pdfTable(doc, {
    y: pdfSection(doc, y + 5, "Sales by category", soldInsights(rows).join("\n")),
    head: ["Category", "Items", "Quantity sold", "Amount", "Share"],
    body: [
      ...soldCategories(rows).map((c) => [
        c.name,
        String(c.rows.length),
        soldUnits(c.rows),
        stNumber(c.amount),
        share(c.amount),
      ]),
      ["Total", String(rows.length), soldUnits(rows), stNumber(total), ""],
    ],
    right: [1, 2, 3, 4],
    total: true,
  });
  pdfTable(doc, {
    y: pdfSection(doc, y + 10, "Sales by item"),
    head: ["Item", "Category", "Sold", "Amount", "Share"],
    body: [
      ...rows.map((x) => [
        [x.name, soldNote(x)].filter(Boolean).join("\n"),
        x.category || "",
        soldQty(x),
        stNumber(x.amount),
        share(x.amount),
      ]),
      [`Total: ${soldCount(rows.length)}`, "", soldUnits(rows), stNumber(total), ""],
    ],
    right: [2, 3, 4],
    total: true,
  });
  doc.addPage();
  return 16;
}
