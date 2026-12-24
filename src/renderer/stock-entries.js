"use strict";
/* The list under the cashier's Stock in (owner, 2026-12-24): every time stock arrived, newest first.
   Search an item, a supplier, a bill number or an entry number and it says when it came, how much and
   from whom. Each entry opens its bill of entry (print, PDF, the supplier's own bill). Customer returns
   and count corrections are not here: nothing arrived. No cost anywhere. */

const rcvSupplier = (r) => party(r.supplierId)?.name || r.supplierName || "";
const STOCK_ENTRY_STATUS = {
  ...RCV_STATUS,
  bought: ["Added to stock", "ok"],
  branch: ["From a branch", "ok"],
  reversed: ["Reversed", "danger"],
};

/** Deliveries the cashier wrote down, purchases the owner entered, stock sent by another branch. */
function stockEntries(biz) {
  const out = [];
  const add = (x, table, more) =>
    out.push({
      table,
      id: x.id,
      no: x.no,
      date: x.date,
      time: x.time || "",
      note: x.note || "",
      lines: x.lines,
      supplier: "",
      billNo: "",
      by: "",
      ...more,
    });
  const bought = new Map(
    appData.purchases.filter((p) => !p.isReturn && !p.isReversal).map((p) => [p.id, p]),
  );
  const receipts = (appData.stockReceipts || []).filter((r) => r.business === biz);
  const fromCashier = new Set(receipts.map((r) => r.purchaseId).filter(Boolean));
  for (const r of receipts) {
    const p = bought.get(r.purchaseId);
    add(r, "stock_receipts", {
      supplier: party(p?.supplierId)?.name || rcvSupplier(r),
      billNo: r.billNo,
      hasBill: r.hasBill,
      by: r.by || "Counter",
      status: p?.reversedBy ? "reversed" : r.status,
      decidedBy: r.decidedBy,
      decidedNote: r.decidedNote,
      added: p?.lines, // what the owner really put into the stock
    });
  }
  for (const p of bought.values())
    if (p.business === biz && !fromCashier.has(p.id))
      add(p, "purchases", {
        supplier: party(p.supplierId)?.name || "",
        by: /^Retail Plus/.test(p.note || "") ? "Retail Plus" : "Owner",
        status: p.reversedBy ? "reversed" : "bought",
      });
  for (const t of appData.transfers || [])
    if (t.business === biz && t.direction === "in" && !t.isReversal)
      add(t, "stock_transfers", {
        supplier: appData.meta.branches.find((b) => b.id === t.otherBranchId)?.name || "",
        status: t.reversedBy ? "reversed" : "branch",
      });
  return out.sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time) || b.id - a.id);
}

const STOCK_ENTRY_QUICK = [["All", () => ["", ""]], ...SMV_QUICK.slice(0, 4)];
const stockEntryView = { q: "", from: "", to: "", shown: 50 };

function drawStockEntries(box, biz) {
  const s = stockEntryView;
  box.innerHTML = `<div class="card" id="secard">
      <h3>${icon("journal-text")} Stock entries</h3>
      <input id="seq" class="rvsearch" placeholder="Search item, supplier, bill or entry number" aria-label="Search stock entries" autocomplete="off" value="${escapeHtml(s.q)}">
      <div class="pbar u-mt8">
        <div class="fld sm"><label>From</label><input type="date" id="sef" value="${s.from}"></div>
        <div class="fld sm"><label>To</label><input type="date" id="set" value="${s.to}"></div>
        ${searchBtn("", "sego")}
        <div class="pquick" role="group" aria-label="Quick periods">${STOCK_ENTRY_QUICK.map(
          ([l], i) => `<button type="button" data-i="${i}">${l}</button>`,
        ).join("")}</div>
      </div>
      <div id="sebody"></div>
    </div>`;
  const all = stockEntries(biz);
  const rows = () => drawStockEntryRows(all);
  const dates = (from, to) => {
    Object.assign(s, { from, to, shown: 50 });
    drawStockEntries(box, biz);
  };
  document.getElementById("seq").oninput = (e) => {
    Object.assign(s, { q: e.target.value, shown: 50 });
    rows();
  };
  document.getElementById("sego").onclick = () => {
    const from = document.getElementById("sef").value;
    const to = document.getElementById("set").value;
    dates(...(from && to && from > to ? [to, from] : [from, to]));
  };
  box.querySelectorAll(".pquick button").forEach((b) => {
    const [from, to] = STOCK_ENTRY_QUICK[b.dataset.i][1]();
    b.classList.toggle("on", from === s.from && to === s.to);
    b.onclick = () => dates(from, to);
  });
  rows();
}

/** A row per item. An item that is searched for also gets a line: how often, how much, last time. */
function drawStockEntryRows(all) {
  const box = document.getElementById("sebody");
  if (!box) return;
  const s = stockEntryView;
  const words = s.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const has = (text) => words.every((w) => text.toLowerCase().includes(w));
  const rows = [];
  for (const e of all) {
    if ((s.from && e.date < s.from) || (s.to && e.date > s.to)) continue;
    const about = `${e.no} ${e.supplier} ${e.billNo} ${e.note} ${e.by}`;
    for (const l of e.lines) {
      const p = prod(l.productId);
      if (has(`${p?.name || ""} ${p?.code || ""} ${about}`)) rows.push({ e, l, p });
    }
  }
  if (!rows.length) {
    box.innerHTML = `<div class="empty">${all.length ? "No stock entry matches." : "No stock has been entered yet."}</div>`;
    return;
  }
  const ids = new Set(rows.map((r) => r.l.productId));
  let total = "";
  if (words.length && ids.size === 1) {
    const live = rows.filter((r) => !["rejected", "reversed"].includes(r.e.status));
    const amount = ({ e, l }) =>
      e.added
        ? e.added.filter((x) => x.productId === l.productId).reduce((t, x) => t + x.qty, 0)
        : l.qty;
    if (live.length) {
      const sum = Math.round(live.reduce((t, r) => t + amount(r), 0) * 1000) / 1000;
      const last = live[0].e;
      total = `<div class="setotal"><b>${escapeHtml(live[0].p?.name || "")}</b> came ${live.length} time${live.length === 1 ? "" : "s"}: <b>${escapeHtml(UNITS.say(sum, live[0].p?.unit))}</b>. Last on ${escapeHtml(formatDate(last.date))}${last.supplier ? ` from ${escapeHtml(last.supplier)}` : ""}.</div>`;
    }
  }
  const row = ({ e, l, p }) => {
    const [label, cls] = STOCK_ENTRY_STATUS[e.status];
    return `<tr><td class="u-nowrap">${escapeHtml(formatDate(e.date))} <span class="muted">${escapeHtml(e.time)}</span></td>
      <td><b>${escapeHtml(p?.name || "?")}</b></td>
      <td class="n b">${escapeHtml(rcvQty(l, p?.unit))}</td>
      <td>${escapeHtml(e.supplier || "—")}</td>
      <td>${escapeHtml(e.billNo || "—")}${e.hasBill ? ` <button class="link" onclick="call('openStockBill',${e.id})" title="Photo of the supplier's bill" aria-label="Photo of the supplier's bill">${icon("paperclip")}</button>` : ""}</td>
      <td>${escapeHtml(e.by)}</td>
      <td><span class="chip ${cls}">${label}</span>${e.decidedNote && (e.status === "rejected" || e.decidedNote.includes(p?.name)) ? `<br><span class="muted u-fs11">${escapeHtml(e.decidedNote)}</span>` : ""}</td>
      <td class="n"><button class="btn sm sec u-nowrap" onclick="stockEntryBill('${e.table}',${e.id})">${icon("receipt")} Bill of entry</button></td></tr>`;
  };
  box.innerHTML = `${total}
    <div class="tablewrap u-mt6">
      <table id="rvlist">
        <thead><tr><th>Date</th><th>Item</th><th class="n">Quantity</th><th>Supplier</th><th>Bill no.</th><th>Entered by</th><th>Status</th><th></th></tr></thead>
        <tbody>${rows.slice(0, s.shown).map(row).join("")}</tbody>
      </table>
    </div>
    ${rows.length > s.shown ? `<button class="link u-mt6" id="semore">Show more (${rows.length - s.shown} left)</button>` : ""}`;
  const more = document.getElementById("semore");
  if (more)
    more.onclick = () => {
      s.shown += 100;
      drawStockEntryRows(all);
    };
}

/* ---- the bill of entry: one arrival on paper ---- */
function stockEntryDoc(e) {
  const facts = [
    ["Entry number", e.no],
    ["Date and time", `${formatDate(e.date)} ${e.time}`],
    ["Supplier", e.supplier],
    ["Supplier's bill no.", e.billNo],
    ["Entered by", e.by],
    ["Status", STOCK_ENTRY_STATUS[e.status][0] + (e.decidedBy ? ` by ${e.decidedBy}` : "")],
  ];
  const lines = e.lines
    .map((l, i) => {
      const p = prod(l.productId);
      return `<tr><td>${i + 1}</td><td>${escapeHtml(p?.code || "")}</td><td>${escapeHtml(p?.name || "?")}</td><td class="n">${escapeHtml(rcvQty(l, p?.unit))}</td><td>${escapeHtml(l.expiry ? formatDate(l.expiry) : "")}</td></tr>`;
    })
    .join("");
  const notes = [e.note, e.decidedNote].filter(Boolean).join(" · ");
  return `${docHeader("Bill of entry", e.no)}
    <div class="doc-meta">${facts.map(([k, v]) => `<div><span>${escapeHtml(k)}</span><b>${escapeHtml(v || "—")}</b></div>`).join("")}</div>
    <h4>Stock that came in</h4>
    <table><thead><tr><th>Sr#</th><th>Code</th><th>Item</th><th class="n">Quantity</th><th>Expiry</th></tr></thead><tbody>${lines}</tbody></table>
    ${notes ? `<p><b>Note:</b> ${escapeHtml(notes)}</p>` : ""}
    <div class="doc-sign"><div>Received by</div><div>Supplier's signature</div></div>
    ${docFooter()}`;
}
function stockEntryBill(table, id) {
  const e = stockEntries(shownBusiness()).find((x) => x.table === table && x.id === id);
  if (!e) return;
  const body = stockEntryDoc(e);
  const name = `Bill of entry ${e.no}`;
  openModal(`<div class="sb u-mb8"><h3 class="u-m0">${escapeHtml(name)}</h3>
      <div class="flex"><button class="btn" id="sePdf">${icon("filetype-pdf")} PDF</button><button class="btn sec" id="sePrint">${icon("printer")} Print</button>${e.hasBill ? `<button class="btn sec" onclick="call('openStockBill',${e.id})">${icon("paperclip")} Supplier's bill</button>` : ""}<button class="btn sec" onclick="closeModal()">Close</button></div></div>
    <div class="stmtdoc" id="seDoc"></div>`);
  document.getElementById("modal").classList.add("wide");
  showDoc(document.getElementById("seDoc"), body);
  document.getElementById("sePdf").onclick = () => saveDocPdf(body, name);
  document.getElementById("sePrint").onclick = () => call("printDoc", docPrintPage(body, name));
}
