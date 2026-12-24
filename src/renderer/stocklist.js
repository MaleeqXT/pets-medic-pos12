"use strict";
/* The stock part of the day and period reports (owner, 2026-12-24). Two short lists: what the cashier
   wrote down as arrived (who, how much, still in stock or taken out), and what else changed the stock without a
   sale. Figures: src/db/stockbook.js. Used by the counter's Day report and day summary, the Period
   report, Day-end, the Day book and the Owner report. No cost: the counter shows it too. */

/** everyBranch = a dashboard report: the branches and businesses of the drop-down. */
async function loadStock(from, to, everyBranch = false, business = null) {
  const ask = (b) => call("stockBook", { business: b, from, to, everyBranch });
  const page = everyBranch && !business && followsScope();
  const biz = page && !bizF ? BOTH : [business || shownBusiness()];
  const parts = await Promise.all(biz.map(ask));
  if (!parts.every((x) => x && Array.isArray(x.noted))) return null;
  const list = (key) =>
    parts.flatMap((x, i) =>
      x[key]
        .filter((row) => !page || inScope(row.src))
        .map((row) => ({
          ...row,
          place: [biz.length > 1 ? bizName(biz[i]) : "", biz[i] === "pets_medic" ? row.branch : ""]
            .filter(Boolean)
            .join(", "),
        })),
    );
  return { from, to, noted: list("noted"), moved: list("moved") };
}
/** A report of one branch only: the same lists, cut to it. */
const stockOf = (stock, code) =>
  stock && code
    ? {
        ...stock,
        noted: stock.noted.filter((x) => x.src === code),
        moved: stock.moved.filter((x) => x.src === code),
      }
    : stock;

const stockWords = () => Object.fromEntries([...STOCK_WORDS.in, ...STOCK_WORDS.out]);
const stockPlaces = (stock) =>
  new Set([...stock.noted, ...stock.moved].map((x) => x.place)).size > 1;
/** "+10 pieces", "-3 kg" */
const stockSigned = (qty, unit) => (qty > 0 ? "+" : "") + UNITS.say(qty, unit);
function stockStatus(x) {
  if (x.status !== "rejected")
    return "Added to stock" + (x.decidedNote ? `: ${x.decidedNote.replace(/^Changed: /, "")}` : "");
  return (
    `Taken out${x.decidedBy ? ` by ${x.decidedBy}` : ""}` +
    (x.decidedNote ? `: ${x.decidedNote}` : "")
  );
}
/** The rows of both lists, ready for a table. A long period adds the same item and reason together. */
function stockTables(stock, { whole = false } = {}) {
  const places = stockPlaces(stock);
  const words = stockWords();
  const where = (x) => (places ? [x.place] : []);
  const noted = stock.noted.flatMap((x) =>
    x.lines.map((l) => ({
      red: x.status === "rejected",
      v: [
        x.date,
        x.time,
        x.no,
        ...where(x),
        l.name,
        rcvQty(l, l.unit),
        [x.supplier, x.billNo && `bill ${x.billNo}`, x.note].filter(Boolean).join(", "),
        x.by || "Counter",
        stockStatus(x),
      ],
    })),
  );
  const added = !whole && stock.from !== stock.to && stock.moved.length > 40;
  const sums = new Map();
  if (added)
    for (const x of stock.moved) {
      const key = [x.place, x.name, x.unit, x.kind].join("|");
      const row = sums.get(key) || { ...x, qty: 0, times: 0 };
      row.qty = Math.round((row.qty + x.qty) * 1000) / 1000;
      row.times += 1;
      sums.set(key, row);
    }
  const moved = added
    ? [...sums.values()].map((x) => ({
        v: [...where(x), x.name, words[x.kind], x.times, stockSigned(x.qty, x.unit)],
      }))
    : stock.moved.map((x) => ({
        red: x.reversal,
        v: [
          x.date,
          x.time,
          x.no,
          ...where(x),
          x.name,
          words[x.kind] + (x.reversal ? " (reversed)" : ""),
          stockSigned(x.qty, x.unit),
          [x.party, x.note].filter(Boolean).join(", "),
          x.by || "",
        ],
      }));
  const place = places ? ["Branch"] : [];
  return [
    {
      title: "Stock added by the cashier",
      none: "No stock added.",
      head: ["Date", "Time", "Number", ...place, "Item", "Quantity", "Supplier", "By", "Status"],
      rows: noted,
    },
    {
      title: "Other stock changes without a sale",
      none: "Nothing else changed the stock.",
      head: added
        ? [...place, "Item", "Reason", "Times", "Quantity"]
        : ["Date", "Time", "Number", ...place, "Item", "Reason", "Quantity", "From / to", "By"],
      rows: moved,
    },
  ];
}
const stockCell = (v) => (/^\d{4}-\d\d-\d\d$/.test(v) ? formatDate(v) : String(v));

/** For a page or a document. */
function stockHtml(stock) {
  if (!stock) return "";
  return stockTables(stock)
    .map(
      (t) =>
        `<h4>${t.title}</h4>${
          t.rows.length
            ? `<table class="stock-t"><thead><tr>${t.head.map((h) => `<th${h === "Quantity" ? ' class="n"' : ""}>${h}</th>`).join("")}</tr></thead>
        <tbody>${t.rows
          .map(
            (r) =>
              `<tr${r.red ? ' class="rev"' : ""}>${r.v.map((v, i) => `<td${t.head[i] === "Quantity" ? ' class="n"' : ""}>${escapeHtml(stockCell(v))}</td>`).join("")}</tr>`,
          )
          .join("")}</tbody></table>`
            : `<p class="muted">${t.none}</p>`
        }`,
    )
    .join("");
}
/** The Excel sheet: every entry, also for a long period. */
function stockSheet(stock, period) {
  const width = {
    Item: 32,
    Quantity: 28,
    Supplier: 30,
    Status: 34,
    Reason: 24,
    "From / to": 32,
    Branch: 20,
    By: 16,
    Number: 17,
    Date: 12,
    Time: 7,
  };
  return {
    name: "Stock in and out",
    title: "Stock in and out",
    subtitle: `${shownName()} · ${period}`,
    landscape: true,
    blocks: stockTables(stock, { whole: true }).map((t) => ({
      heading: t.title,
      cols: t.head.map((h) => ({ h, w: width[h] || 12, ...(h === "Date" ? { t: "date" } : {}) })),
      rows: t.rows,
      note: t.rows.length ? "" : t.none,
    })),
  };
}
/** In a jsPDF report, starting at y. Returns the height where it ends. */
function stockPdf(doc, stock, y) {
  if (!stock) return y;
  for (const t of stockTables(stock)) {
    y = pdfSection(doc, y, t.title, t.rows.length ? "" : t.none);
    if (t.rows.length)
      y = pdfTable(doc, {
        y,
        head: t.head,
        body: t.rows.map((r) => r.v.map(stockCell)),
        right: [t.head.indexOf("Quantity")],
      });
    y += 10;
  }
  return y;
}
