"use strict";
/* Everything that came into the stock and everything that left it, in one list (owner, 2026-12-24).
   Stock in and Stock out (admin and counter), the Stock report and the In / out log all read it, so
   they always agree. Made from appData only; no cost anywhere, because the counter shows it too.

     in:   opening · purchase · branch · return (a customer brought it back) · count (more found)
     out:  sale · branch · lost (damaged, expired, missing) · supplier (sent back) · count (less found)

   A reversed entry stays on its own side with a minus, so the two cancel out. */

const MOVE_KINDS = {
  in: {
    purchase: "Bought",
    branch: "From a branch",
    return: "Customer return",
    count: "Count: more found",
    opening: "Opening stock",
  },
  out: {
    sale: "Sold",
    branch: "Sent to a branch",
    lost: "Damaged / expired / lost",
    supplier: "Back to supplier",
    count: "Count: less found",
  },
};
const isCountNote = (note) => /^(physical count|correction)/i.test(note || "");
/** "Physical count: Month-end (counted 5)" → "Month-end" */
const countReason = (note) =>
  (note || "").replace(/^physical count:?\s*/i, "").replace(/\s*\(counted [\d.]+\)$/, "") ||
  "Physical count";
/** The count behind a stock correction: what the books said, what was counted. */
function countOf(a) {
  const m = /\(counted ([\d.]+)\)\s*$/.exec(a.note || "");
  const counted = m ? +m[1] : null;
  return { counted, books: counted == null ? null : Math.round((counted - a.delta) * 1000) / 1000 };
}

/** [{ dir, kind, date, time, table, id, no, productId, qty, who, note, business, isReversal }] */
function stockMoves(business) {
  const out = [];
  const add = (x, dir, kind, table, productId, qty, who) => {
    if (!qty || (business && x.business !== business) || prod(productId)?.isService) return;
    out.push({
      dir,
      kind,
      table,
      productId,
      qty,
      who: who || "",
      id: x.id,
      no: x.no || "",
      date: x.date,
      time: x.time || "",
      note: x.note || "",
      business: x.business,
      isReversal: !!x.isReversal,
    });
  };
  const named = (id) => party(id)?.name || "";
  const branch = (id) => appData.meta.branches.find((b) => b.id === id)?.name || "another branch";
  for (const o of appData.openings)
    if (o.kind === "stock")
      add(
        { ...o, business: o.business || prod(o.productId)?.business },
        "in",
        "opening",
        "opening_entries",
        o.productId,
        o.qty,
      );
  // What the cashier wrote down came in on that day. Its purchase, entered later by the owner, adds
  // only what the owner changed.
  const came = new Map();
  for (const r of appData.stockReceipts || []) {
    if (!r.posted) continue;
    if (r.purchaseId) came.set(r.purchaseId, r);
    for (const l of r.lines) {
      add(r, "in", "purchase", "stock_receipts", l.productId, l.qty, rcvSupplier(r));
      if (r.status === "rejected") {
        const [date, time] = [r.decidedAt.slice(0, 10), r.decidedAt.slice(11, 16)];
        const back = { ...r, date, time, note: r.decidedNote, isReversal: true };
        add(back, "in", "purchase", "stock_receipts", l.productId, -l.qty, rcvSupplier(r));
      }
    }
  }
  for (const p of appData.purchases) {
    if (p.isReturn) {
      for (const l of p.lines)
        add(p, "out", "supplier", "purchase_returns", l.productId, -l.qty, named(p.supplierId));
      continue;
    }
    const left = new Map((came.get(p.id)?.lines || []).map((l) => [l.productId, l.qty]));
    for (const l of p.lines) {
      const qty = smvRound(l.qty - (left.get(l.productId) || 0));
      left.delete(l.productId);
      add(p, "in", "purchase", "purchases", l.productId, qty, named(p.supplierId));
    }
    for (const [id, qty] of left)
      add(p, "in", "purchase", "purchases", id, -qty, named(p.supplierId));
  }
  for (const s of appData.sales)
    for (const l of s.lines) {
      const who = named(s.customerId) || "Walk-in";
      if (s.isReturn) add(s, "in", "return", "sale_returns", l.productId, -l.qtyBase, who);
      else add(s, "out", "sale", "sales", l.productId, l.qtyBase, who);
    }
  for (const o of appData.opd)
    for (const l of o.products || [])
      add(o, "out", "sale", "opd", l.productId, l.qtyBase, named(o.customerId) || "OPD visit");
  const first = new Map(appData.adjustments.map((a) => [a.id, a]));
  for (const a of appData.adjustments) {
    const start = (a.isReversal && first.get(a.refId)) || a;
    const dir = start.delta > 0 ? "in" : "out";
    const kind = dir === "in" || isCountNote(start.note) ? "count" : "lost";
    add(a, dir, kind, "adjustments", a.productId, dir === "in" ? a.delta : -a.delta);
  }
  for (const t of appData.transfers || [])
    for (const l of t.lines)
      add(t, t.direction, "branch", "stock_transfers", l.productId, l.qty, branch(t.otherBranchId));
  return out.sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time) || b.id - a.id);
}
/** "12 pieces + 3 kg": pieces and kilos are never added together. */
function sayUnits(rows) {
  const sums = new Map();
  for (const r of rows) {
    const u = prod(r.productId)?.unit || "PCS";
    sums.set(u, (sums.get(u) || 0) + r.qty);
  }
  const parts = [...sums]
    .filter(([, q]) => Math.abs(q) > 1e-9)
    .sort((a, b) => b[1] - a[1])
    .map(([u, q]) => UNITS.say(Math.round(q * 1000) / 1000, u));
  return parts.length > 3 ? parts.slice(0, 3).join(" + ") + " + …" : parts.join(" + ") || "0";
}

/* ---- the list on Stock in and Stock out ---- */
// What each side shows: kept while moving between the pages.
const smv = {
  in: { from: "", to: "", kind: "", q: "", by: "product", shown: 200 },
  out: { from: "", to: "", kind: "", q: "", by: "product", shown: 200 },
};
const SMV_QUICK = [
  ["Today", () => [today(), today()]],
  ["Yesterday", () => [addDays(today(), -1), addDays(today(), -1)]],
  ["Last 7 days", () => [addDays(today(), -6), today()]],
  ["This month", () => [monthStart(), today()]],
  ["Last 90 days", () => [addDays(today(), -89), today()]],
];
let smvAll = null; // { data, business, rows } = the list worked out once per snapshot
function smvRows(business) {
  if (smvAll?.data !== appData || smvAll.business !== business)
    smvAll = { data: appData, business, rows: stockMoves(business) };
  return smvAll.rows;
}
const smvRound = (n) => Math.round(n * 1000) / 1000;

/** Draws "What came in" / "What went out" into box. office = with files and links to the entries. */
function stockMoveList(box, dir, business, { office = false } = {}) {
  const s = smv[dir];
  if (!s.from) [s.from, s.to] = [monthStart(), today()];
  const kinds = MOVE_KINDS[dir];
  const again = () => stockMoveList(box, dir, business, { office });
  const inDates = smvRows(business).filter(
    (m) => m.dir === dir && m.date >= s.from && m.date <= s.to,
  );
  const q = s.q.trim().toLowerCase();
  const found = inDates.filter((m) => {
    const p = prod(m.productId);
    return !q || `${p?.code} ${p?.name} ${m.no} ${m.who} ${m.note}`.toLowerCase().includes(q);
  });
  const rows = found.filter((m) => !s.kind || m.kind === s.kind);
  // the everyday reasons always show, also with nothing in them
  const branches = business !== "khosa_traders";
  const usual = [dir === "in" ? "purchase" : "sale", ...(branches ? ["branch"] : [])];
  const title = dir === "in" ? "What came in" : "What went out";
  const many = office && !business;
  const used = Object.keys(kinds).filter((k) => rows.some((m) => m.kind === k));
  const period = `${formatDate(s.from)} to ${formatDate(s.to)}`;

  // one row per product, a column per reason
  const byProduct = new Map();
  for (const m of rows) {
    if (!byProduct.has(m.productId)) byProduct.set(m.productId, { p: prod(m.productId), sum: 0 });
    const r = byProduct.get(m.productId);
    r[m.kind] = smvRound((r[m.kind] || 0) + m.qty);
    r.sum = smvRound(r.sum + m.qty);
  }
  const products = [...byProduct.values()].sort((a, b) => b.sum - a.sum);
  const say = (n, p) => UNITS.say(n, p?.unit || "PCS");
  const head =
    s.by === "product"
      ? [
          "Code",
          "Product",
          ...(many ? ["Business"] : []),
          "Unit",
          ...used.map((k) => kinds[k]),
          "Total",
        ]
      : [
          "Date",
          "Time",
          "Product",
          ...(many ? ["Business"] : []),
          "Reason",
          "Number",
          dir === "in" ? "From" : "To",
          "Quantity",
          "Unit",
          "Note",
        ];
  if (office)
    setReport(
      dir === "in" ? "Stock in" : "Stock out",
      head,
      s.by === "product"
        ? products.map((r) => [
            r.p?.code || "",
            r.p?.name || "?",
            ...(many ? [bizName(r.p?.business)] : []),
            r.p?.unit || "",
            ...used.map((k) => r[k] || 0),
            r.sum,
          ])
        : rows.map((m) => [
            formatDate(m.date),
            m.time,
            prod(m.productId)?.name || "?",
            ...(many ? [bizName(m.business)] : []),
            kinds[m.kind] + (m.isReversal ? " (reversed)" : ""),
            m.no,
            m.who,
            m.qty,
            prod(m.productId)?.unit || "",
            m.note,
          ]),
      many ? period : `${period} · ${sayUnits(rows)}`,
    );
  // both businesses on screen: a total for each, never one figure for the two
  const sums = (list) =>
    many
      ? Object.keys(appData.meta.businessNames)
          .map(
            (b) =>
              `<span>${escapeHtml(bizName(b))}</span><b>${escapeHtml(sayUnits(list.filter((m) => m.business === b)))}</b>`,
          )
          .join("")
      : `<b>${escapeHtml(sayUnits(list))}</b>`;
  const list = s.by === "product" ? products : rows;
  const shown = list.slice(0, s.shown);
  const cell = (n) => `<td class="n ${n < 0 ? "neg" : ""}">${n ? formatQty(n) : ""}</td>`;
  const ref = (m) => (office && m.no ? xpRec(m.table, m.id, escapeHtml(m.no)) : escapeHtml(m.no));
  const body =
    s.by === "product"
      ? shown
          .map(
            (r) =>
              `<tr><td class="muted">${escapeHtml(r.p?.code || "")}</td><td>${escapeHtml(r.p?.name || "?")}</td>${many ? `<td class="muted">${escapeHtml(bizName(r.p?.business))}</td>` : ""}${used.length > 1 ? used.map((k) => cell(r[k])).join("") : ""}<td class="n b">${escapeHtml(say(r.sum, r.p))}</td></tr>`,
          )
          .join("")
      : shown
          .map(
            (m) =>
              `<tr${m.isReversal ? ' class="neg"' : ""}><td class="u-nowrap">${formatDate(m.date)} <span class="muted">${escapeHtml(m.time)}</span></td><td>${escapeHtml(prod(m.productId)?.name || "?")}</td>${many ? `<td class="muted">${escapeHtml(bizName(m.business))}</td>` : ""}<td><span class="chip mv-${m.kind}">${kinds[m.kind]}</span>${m.isReversal ? " reversed" : ""}</td><td class="u-nowrap">${ref(m)}</td><td>${escapeHtml(m.who)}${m.note ? ` <span class="muted u-fs11">${escapeHtml(m.note)}</span>` : ""}</td><td class="n b">${escapeHtml(say(m.qty, prod(m.productId)))}</td></tr>`,
          )
          .join("");
  const headHtml =
    s.by === "product"
      ? `<th>Code</th><th>Product</th>${many ? "<th>Business</th>" : ""}${used.length > 1 ? used.map((k) => `<th class="n">${kinds[k]}</th>`).join("") : ""}<th class="n">Total ${dir}</th>`
      : `<th>Date</th><th>Product</th>${many ? "<th>Business</th>" : ""}<th>Reason</th><th>Number</th><th>${dir === "in" ? "From" : "To"}</th><th class="n">Quantity</th>`;
  const quick = SMV_QUICK.map(([l, d], i) => {
    const [a, b] = d();
    return `<button type="button" class="${a === s.from && b === s.to ? "on" : ""}" data-i="${i}">${l}</button>`;
  }).join("");
  box.innerHTML = `<div class="card smv" data-dir="${dir}">
      <div class="sb"><h3>${title}</h3>${office ? expBar(dir === "in" ? "Stock in" : "Stock out") : ""}</div>
      <div class="pbar">
        <div class="fld sm"><label>From</label><input type="date" class="smvf" value="${s.from}"></div>
        <div class="fld sm"><label>To</label><input type="date" class="smvt" value="${s.to}"></div>
        ${searchBtn("", `smvgo-${dir}`)}
        <div class="pquick" role="group" aria-label="Quick periods">${quick}</div>
      </div>
      <div class="smvk" role="group" aria-label="Reason">${[
        ["", "Everything"],
        ...Object.entries(kinds).filter(
          ([k]) => usual.includes(k) || s.kind === k || inDates.some((m) => m.kind === k),
        ),
      ]
        .map(
          ([k, l]) =>
            `<button type="button" class="${k === s.kind ? "on" : ""}" data-k="${k}"><span>${l}</span>${sums(found.filter((m) => !k || m.kind === k))}</button>`,
        )
        .join("")}</div>
      <div class="sb u-mt8">
        <div class="fld u-flex1"><input class="smvq" placeholder="Find a product, number or name" aria-label="Find" value="${escapeHtml(s.q)}"></div>
        <div class="seg smvby"><button type="button" class="${s.by === "product" ? "on" : ""}" data-by="product">By product</button><button type="button" class="${s.by === "entry" ? "on" : ""}" data-by="entry">Every entry</button></div>
      </div>
      ${
        list.length
          ? `<div class="tablewrap u-mt6"><table><thead><tr>${headHtml}</tr></thead><tbody>${body}</tbody></table></div>`
          : `<div class="empty">${dir === "in" ? "Nothing came in" : "Nothing went out"} in these dates.</div>`
      }
      ${list.length > s.shown ? `<button class="link u-mt6 smvmore">Show more (${list.length - s.shown} left)</button>` : ""}
    </div>`;
  const $ = (sel) => box.querySelector(sel);
  const set = (more) => (Object.assign(s, { shown: 200 }, more), again());
  $(`#smvgo-${dir}`).onclick = () => {
    let [from, to] = [$(".smvf").value, $(".smvt").value];
    if (!from || !to) return toast("⚠ Choose both dates");
    if (from > to) [from, to] = [to, from];
    set({ from, to });
  };
  box.querySelectorAll(".pquick button").forEach(
    (b) =>
      (b.onclick = () => {
        const [from, to] = SMV_QUICK[b.dataset.i][1]();
        set({ from, to });
      }),
  );
  box
    .querySelectorAll(".smvk button")
    .forEach((b) => (b.onclick = () => set({ kind: b.dataset.k })));
  box
    .querySelectorAll(".smvby button")
    .forEach((b) => (b.onclick = () => set({ by: b.dataset.by })));
  if ($(".smvmore")) $(".smvmore").onclick = () => ((s.shown += 300), again());
  $(".smvq").oninput = (e) => {
    const pos = e.target.selectionStart;
    set({ q: e.target.value });
    const n = box.querySelector(".smvq");
    n.focus();
    n.setSelectionRange(pos, pos);
  };
}
