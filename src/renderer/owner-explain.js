"use strict";
/* Owner side: "where does this number come from?" — a side panel that opens on any figure.

   A figure opens one of these views (main: src/db/drill.js, IPC db:trace / traceLines /
   traceParties / statementOf / entry / dayBook):
     formula    how the figure is worked out, each part clickable
     trace      the records behind a figure (ledger rows grouped by record)
     lines      the product lines behind sales (with cost and margin)
     parties    who makes up a customer / supplier balance on a date
     statement  one party's account with the running balance
     entry      one record in full: lines, double-entry postings, who and when, reversal
     day        everything on one day, branch by branch (also the Day book page)
   Views stack: Back returns to the one before. Every list downloads as Excel or PDF.

   Use: xpA(view, text) gives a link; explain(view) opens it. */

let explainStack = []; // the stack of views in the panel
let XP_REG = []; // views behind links on the page (data-xp = index)
let XP_SEQ = 0;
let XP_LIST = null; // what the open list downloads: { title, head, rows, sub }
let dbDay = null; // the Day book page's day
// Amounts in whole rupees (item 44); xpQ keeps decimals for quantities.
const explainNumber = (n) =>
  n == null || n === ""
    ? ""
    : explainStack[0]?.financial
      ? stNumber(n)
      : (Math.round(Number(n)) || 0).toLocaleString("en-US");
const explainQty = (n) =>
  n == null || n === ""
    ? ""
    : Number(n).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const xpWhen = (d) => (d ? `${formatDate(d.slice(0, 10))} ${d.slice(11, 16)}` : "");

// Plain names for ledger accounts.
function xpAcc(a) {
  if (!a) return "";
  const k = {
    "revenue:retail": "Shop sales",
    "revenue:opd": "OPD services",
    "revenue:opd_products": "OPD medicines",
    "revenue:other": "Other income",
    cogs: "Cost of what was sold",
    stock_adjust: "Stock gained / lost",
    inventory: "Stock",
    ar: "Customers owe us",
    ap: "We owe suppliers",
    drawings: "Owner's drawings",
    interco: "Between the two businesses",
    capital: "Capital",
  }[a];
  if (k) return k;
  if (a.startsWith("money:")) return a.slice(6);
  if (a.startsWith("expense:")) return "Expense: " + a.slice(8);
  if (a.startsWith("branch:")) return "Stock sent to branch " + a.slice(7);
  if (a.startsWith("staff:")) {
    const s = (appData.staff || []).find((x) => x.id == a.slice(6));
    return "Salary advance: " + (s ? s.name : "staff #" + a.slice(6));
  }
  return a;
}

function explainLink(view, text, cls = "") {
  xpStyle();
  if (XP_REG.length > 50000) XP_REG = [];
  XP_REG.push(view);
  return `<a href="#" class="xp-a ${cls}" data-xp="${XP_REG.length - 1}" title="Where does this come from?">${text}</a>`;
}
document.addEventListener("click", (e) => {
  const a = e.target.closest && e.target.closest("[data-xp]");
  if (!a) return;
  e.preventDefault();
  e.stopPropagation();
  const v = XP_REG[+a.dataset.xp];
  if (v) explain(v, a.closest("#xp") ? false : true);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && explainStack.length) {
    e.stopPropagation();
    xpClose();
  }
});

function explain(view, fresh = true) {
  if (fresh) explainStack = [];
  explainStack.push(view);
  xpDraw();
}
function xpBack() {
  explainStack.pop();
  xpDraw();
}
function xpClose() {
  explainStack = [];
  xpDraw();
}

function xpStyle() {
  if (!document.getElementById("xpcss"))
    document.head.appendChild(makeElement(`<style id="xpcss">${XP_CSS}</style>`));
}
function xpShell() {
  xpStyle();
  let p = document.getElementById("xp");
  if (!p) {
    p = makeElement(`<aside id="xp" class="xp" aria-label="Where this comes from">
        <div class="xp-bar">
          <button class="xp-b" id="xpBack" onclick="xpBack()">${icon("arrow-left")} Back</button>
          <div class="xp-t" id="xpTitle"></div>
          <button class="xp-b" id="xpXl" onclick="xpExcel()">${icon("file-earmark-spreadsheet")} Excel</button>
          <button class="xp-b" id="xpPdf" onclick="xpPdf()">${icon("filetype-pdf")} PDF</button>
          <button class="xp-b" onclick="xpClose()" aria-label="Close">${icon("x-lg")}</button>
        </div>
        <div class="xp-crumbs" id="xpCrumbs"></div>
        <div class="xp-body" id="xpBody"></div>
      </aside>`);
    document.body.appendChild(p);
    document.body.appendChild(
      makeElement('<div id="xpShade" class="xp-shade" onclick="xpClose()"></div>'),
    );
  }
  return p;
}

async function xpDraw() {
  const p = xpShell();
  const shade = document.getElementById("xpShade");
  if (!explainStack.length) {
    p.classList.remove("on");
    shade.classList.remove("on");
    return;
  }
  p.classList.add("on");
  shade.classList.add("on");
  const v = explainStack[explainStack.length - 1];
  const seq = ++XP_SEQ;
  XP_LIST = null;
  document.getElementById("xpBack").style.visibility =
    explainStack.length > 1 ? "visible" : "hidden";
  document.getElementById("xpTitle").textContent = v.title || "";
  document.getElementById("xpCrumbs").innerHTML =
    explainStack.length > 1
      ? explainStack
          .map((x, i) =>
            i < explainStack.length - 1
              ? `<a href="#" onclick="explainStack.length=${i + 1};xpDraw();return false">${escapeHtml(x.title || "")}</a>`
              : `<b>${escapeHtml(x.title || "")}</b>`,
          )
          .join(" › ")
      : "";
  const body = document.getElementById("xpBody");
  body.innerHTML = `<div class="xp-wait">${icon("hourglass-split")} Reading the books…</div>`;
  let html;
  try {
    html = await XP_VIEWS[v.kind](v);
  } catch (e) {
    html = `<div class="xp-err">${escapeHtml(e.message || String(e))}</div>`;
  }
  if (seq !== XP_SEQ) return;
  body.innerHTML = html;
  body.scrollTop = 0;
  const dl = !!XP_LIST;
  document.getElementById("xpXl").style.display = dl ? "" : "none";
  document.getElementById("xpPdf").style.display = dl ? "" : "none";
  const q = document.getElementById("xpQ");
  if (q) q.focus();
}
// Filter the rows of the open list as you type.
function xpFilter(inp) {
  const q = inp.value.trim().toLowerCase();
  let n = 0;
  document.querySelectorAll("#xpBody tbody.xp-rows tr").forEach((tr) => {
    const on = !q || tr.textContent.toLowerCase().includes(q);
    tr.style.display = on ? "" : "none";
    if (on) n++;
  });
  const c = document.getElementById("xpCount");
  if (c && q) c.textContent = `${n} shown`;
}
function xpExcel() {
  if (XP_LIST)
    xlsxDownload(
      XP_LIST.title,
      [[XP_LIST.title], [XP_LIST.sub || ""], [], XP_LIST.head, ...XP_LIST.rows],
      { financial: !!explainStack[0]?.financial },
    );
}
function xpPdf() {
  if (XP_LIST) pdfDownload(XP_LIST.title, XP_LIST.head, XP_LIST.rows, XP_LIST.sub);
}
const xpPeriod = (s) =>
  s.from && s.to
    ? s.from === s.to
      ? formatDate(s.from)
      : `${formatDate(s.from)} to ${formatDate(s.to)}`
    : s.to
      ? `up to ${formatDate(s.to)}`
      : "all dates";
const xpBranch = (code) => (appData.meta.branches || []).find((b) => b.code === code)?.name || code;
const xpSelf = () =>
  (appData.meta.branches || []).find((b) => b.id === appData.meta.branchId)?.code;
// Links for the other owner screens: one record of this PC, or one day.
const xpRec = (table, id, text) => explainLink(xpEntryView({ src: xpSelf(), table, id }), text);
const xpDay = (day, text) => explainLink(xpDayView(day, bizF), text);
const xpEntryView = (r) => ({
  kind: "entry",
  title: `${r.table ? { sales: "Sale", opd: "OPD visit", expenses: "Expense", payments: "Payment", purchases: "Purchase", vouchers: "Voucher", opening_entries: "Opening", sale_returns: "Sale return", purchase_returns: "Purchase return", adjustments: "Stock adjustment", stock_transfers: "Stock transfer", cash_counts: "Cash count" }[r.table] || r.table : "Record"} #${r.id}`,
  spec: { source: r.src, table: r.table, id: r.id },
});
const xpDayView = (day, business) => ({
  kind: "day",
  title: `Day book ${formatDate(day)}`,
  spec: { day, business },
});

const XP_VIEWS = {
  // How a figure is worked out. rows: [{ l, v, op: '+'|'−'|'×'|'÷'|'', go?: view, note? }], result: { l, v }
  async formula(v) {
    const unit = (x, u = v.unit) =>
      u === "days"
        ? `${explainNumber(Math.round(x))} days`
        : u === "%"
          ? `${Number(x).toFixed(1)}%`
          : `Rs ${explainNumber(Math.round(x))}`;
    return `${v.note ? `<p class="xp-lead">${v.note}</p>` : ""}
      <table class="xp-f">${v.rows
        .map(
          (r) =>
            `<tr><td class="op">${r.op || ""}</td><td>${r.go ? explainLink(r.go, escapeHtml(r.l)) : escapeHtml(r.l)}${r.note ? `<div class="xp-mut">${escapeHtml(r.note)}</div>` : ""}</td><td class="n">${r.raw != null ? escapeHtml(r.raw) : r.go ? explainLink(r.go, unit(r.v, r.u)) : unit(r.v, r.u)}</td></tr>`,
        )
        .join("")}
        <tr class="res"><td class="op">=</td><td>${escapeHtml(v.result.l)}</td><td class="n">${unit(v.result.v)}</td></tr></table>
      <p class="xp-mut">Click any part to see the entries behind it.</p>
      ${v.more ? `<div class="xp-more">${v.more.map((m) => explainLink(m.go, `${icon("list-ul")} ${escapeHtml(m.l)}`, "xp-pill")).join("")}</div>` : ""}`;
  },

  async trace(v) {
    const r = await call("trace", v.spec);
    if (!r) throw new Error("Could not read the books.");
    const multi = new Set(r.rows.map((x) => x.src)).size > 1;
    const sub = `${xpPeriod(v.spec)} · ${(v.spec.accounts || []).map(xpAcc).join(", ")}${v.spec.business ? " · " + bizName(v.spec.business) : ""}${v.spec.source ? " · " + xpBranch(v.spec.source) : ""}${v.spec.party ? " · " + v.spec.party : ""}`;
    XP_LIST = {
      title: v.title,
      sub,
      head: [
        "Date",
        "Time",
        ...(multi ? ["Branch"] : []),
        "Record",
        "Customer / supplier",
        "Amount Rs",
      ],
      rows: r.rows.map((x) => [
        formatDate(x.datetime.slice(0, 10)),
        x.datetime.slice(11, 16),
        ...(multi ? [x.srcName] : []),
        x.what,
        x.party || "",
        x.amount,
      ]),
    };
    return `${xpHead(sub, r.count, r.total, r.cut)}
      <table class="xp-t"><thead><tr><th>Date</th>${multi ? "<th>Branch</th>" : ""}<th>Record</th><th class="n">Rs</th></tr></thead>
      <tbody class="xp-rows">${r.rows
        .map(
          (x) =>
            `<tr class="${x.reversal || x.amount < 0 ? "xp-red" : ""}"><td class="nw">${explainLink(xpDayView(x.datetime.slice(0, 10), v.spec.business), formatDate(x.datetime.slice(0, 10)))}<div class="xp-mut">${x.datetime.slice(11, 16)}</div></td>${multi ? `<td>${escapeHtml(x.srcName)}</td>` : ""}<td>${explainLink(xpEntryView(x), escapeHtml(x.what))}${x.party ? `<div class="xp-mut">${escapeHtml(x.party)}</div>` : ""}</td><td class="n">${explainNumber(x.amount)}</td></tr>`,
        )
        .join("")}</tbody>
      <tfoot><tr><td colspan="${multi ? 3 : 2}">Total</td><td class="n">${explainNumber(r.total)}</td></tr></tfoot></table>`;
  },

  async lines(v) {
    const r = await call("traceLines", v.spec);
    if (!r) throw new Error("Could not read the books.");
    const multi = new Set(r.rows.map((x) => x.src)).size > 1;
    const sub = `${xpPeriod(v.spec)}${v.spec.business ? " · " + bizName(v.spec.business) : ""}${v.spec.source ? " · " + xpBranch(v.spec.source) : ""}${v.spec.company ? " · range " + v.spec.company : ""}${v.spec.product ? " · " + v.spec.product : ""}${v.spec.customer ? " · " + v.spec.customer : ""}${v.spec.noCost ? " · lines with no cost" : ""}`;
    XP_LIST = {
      title: v.title,
      sub,
      head: [
        "Date",
        ...(multi ? ["Branch"] : []),
        "Record",
        "Customer",
        "Product",
        "Qty",
        "Unit",
        "Price",
        "Amount Rs",
        "Cost Rs",
        "Margin %",
      ],
      rows: r.rows.map((x) => [
        formatDate(x.datetime.slice(0, 10)),
        ...(multi ? [x.srcName] : []),
        `${x.table === "sale_returns" ? "Return" : x.table === "opd" ? "OPD" : "Sale"} #${x.id}`,
        x.customer,
        x.product,
        x.qty,
        x.unit || "",
        x.price,
        x.amount,
        x.cost,
        x.amount ? Math.round(((x.amount - x.cost) / x.amount) * 1000) / 10 : "",
      ]),
    };
    const m = r.total ? (((r.total - r.cost) / r.total) * 100).toFixed(1) + "%" : "–";
    return `${xpHead(sub, r.count, r.total)}
      <div class="xp-kv"><span>Quantity <b>${explainQty(r.qty)}</b></span><span>Cost <b>Rs ${explainNumber(Math.round(r.cost))}</b></span><span>Gross profit <b>Rs ${explainNumber(Math.round(r.total - r.cost))}</b></span><span>Margin <b>${m}</b></span></div>
      <table class="xp-t"><thead><tr><th>Date</th>${multi ? "<th>Branch</th>" : ""}<th>Product / customer</th><th class="n">Qty</th><th class="n">Price</th><th class="n">Rs</th><th class="n">Cost</th></tr></thead>
      <tbody class="xp-rows">${r.rows
        .map(
          (x) =>
            `<tr class="${x.amount < 0 || x.reversal ? "xp-red" : ""}${!x.cost && x.amount > 0 ? " xp-amber" : ""}"><td class="nw">${explainLink(xpDayView(x.datetime.slice(0, 10)), formatDate(x.datetime.slice(0, 10)))}</td>${multi ? `<td>${escapeHtml(x.srcName)}</td>` : ""}<td>${explainLink(xpEntryView(x), escapeHtml(x.product))}<div class="xp-mut">${escapeHtml(x.customer)} · ${x.table === "sale_returns" ? "Return" : x.table === "opd" ? "OPD" : "Sale"} #${x.id}</div></td><td class="n">${explainQty(x.qty)}</td><td class="n">${explainNumber(x.price)}</td><td class="n">${explainNumber(x.amount)}</td><td class="n">${x.cost ? explainNumber(Math.round(x.cost)) : '<span class="xp-neg">0</span>'}</td></tr>`,
        )
        .join("")}</tbody>
      <tfoot><tr><td colspan="${multi ? 3 : 2}">Total</td><td class="n">${explainQty(r.qty)}</td><td></td><td class="n">${explainNumber(r.total)}</td><td class="n">${explainNumber(Math.round(r.cost))}</td></tr></tfoot></table>`;
  },

  async parties(v) {
    const r = await call("traceParties", v.spec);
    if (!r) throw new Error("Could not read the books.");
    const multi = new Set(r.rows.map((x) => x.src)).size > 1;
    const word = v.spec.side === "ap" ? "We owe" : "Owes us";
    const sub = `${word} on ${formatDate(v.spec.to)}${v.spec.business ? " · " + bizName(v.spec.business) : ""}${v.spec.source ? " · " + xpBranch(v.spec.source) : ""} · minus = paid in advance`;
    XP_LIST = {
      title: v.title,
      sub,
      head: ["Name", ...(multi ? ["Branch"] : []), "Phone", "Balance Rs", "Last entry"],
      rows: r.rows.map((x) => [
        x.name,
        ...(multi ? [x.srcName] : []),
        x.phone || "",
        x.balance,
        x.last ? formatDate(x.last.slice(0, 10)) : "",
      ]),
    };
    return `${xpHead(sub, r.rows.length, r.total)}
      <table class="xp-t"><thead><tr><th>Name</th>${multi ? "<th>Branch</th>" : ""}<th>Last entry</th><th class="n">Rs</th></tr></thead>
      <tbody class="xp-rows">${r.rows
        .map(
          (x) =>
            `<tr class="${x.balance < 0 ? "xp-mutrow" : ""}"><td>${explainLink({ kind: "statement", title: x.name, spec: { source: x.src, party_id: x.id, from: v.spec.from, to: v.spec.to } }, escapeHtml(x.name))}${x.phone ? `<div class="xp-mut">${escapeHtml(x.phone)}</div>` : ""}</td>${multi ? `<td>${escapeHtml(x.srcName)}</td>` : ""}<td class="nw">${x.last ? formatDate(x.last.slice(0, 10)) : ""}</td><td class="n">${explainNumber(x.balance)}</td></tr>`,
        )
        .join("")}</tbody>
      <tfoot><tr><td colspan="${multi ? 3 : 2}">Total</td><td class="n">${explainNumber(r.total)}</td></tr></tfoot></table>`;
  },

  async statement(v) {
    const r = await call("statementOf", v.spec);
    if (!r) throw new Error("Could not read the books.");
    const ar = r.side === "ar";
    const sub = `${r.srcName} · ${xpPeriod(v.spec)} · ${ar ? "plus = they owe more" : "plus = we owe more"}`;
    XP_LIST = {
      title: `Account of ${r.party.name}`,
      sub,
      head: ["Date", "Record", "Amount Rs", "Balance Rs"],
      rows: [
        ["", "Brought forward", "", r.opening],
        ...r.rows.map((x) => [formatDate(x.datetime.slice(0, 10)), x.what, x.amount, x.balance]),
        ["", "Closing balance", "", r.closing],
      ],
    };
    return `<p class="xp-lead">${escapeHtml(r.party.name)}${r.party.phone ? " · " + escapeHtml(r.party.phone) : ""} · ${escapeHtml(bizName(r.party.business))} · ${escapeHtml(sub)}</p>
      <div class="xp-kv"><span>Brought forward <b>Rs ${explainNumber(r.opening)}</b></span><span>${r.rows.length} entries</span><span>Closing <b>Rs ${explainNumber(r.closing)}</b></span></div>
      <div class="xp-sb"><input id="xpQ" type="search" placeholder="Search these entries" oninput="xpFilter(this)"><span id="xpCount" class="xp-mut"></span></div>
      <table class="xp-t"><thead><tr><th>Date</th><th>Record</th><th class="n">Rs</th><th class="n">Balance</th></tr></thead>
      <tbody><tr class="xp-mutrow"><td></td><td>Brought forward</td><td></td><td class="n">${explainNumber(r.opening)}</td></tr></tbody>
      <tbody class="xp-rows">${r.rows
        .map(
          (x) =>
            `<tr class="${x.reversal ? "xp-red" : ""}"><td class="nw">${explainLink(xpDayView(x.datetime.slice(0, 10)), formatDate(x.datetime.slice(0, 10)))}</td><td>${explainLink(xpEntryView(x), escapeHtml(x.what))}</td><td class="n">${explainNumber(x.amount)}</td><td class="n">${explainNumber(x.balance)}</td></tr>`,
        )
        .join("")}</tbody>
      <tfoot><tr><td></td><td>Closing balance</td><td></td><td class="n">${explainNumber(r.closing)}</td></tr></tfoot></table>`;
  },

  async entry(v) {
    const r = await call("entry", v.spec);
    if (!r) throw new Error("Could not read the books.");
    const x = r.record;
    const dr = r.ledger.reduce((t, l) => t + l.debit, 0),
      cr = r.ledger.reduce((t, l) => t + l.credit, 0);
    const skip = new Set([
      "id",
      "services",
      "branch_id",
      "user_id",
      "customer_id",
      "party_id",
      "supplier_id",
      "receipt_file",
      "reversed_of",
      "pet_id",
      "is_credit",
    ]);
    const facts = Object.entries(x)
      .filter(
        ([k, val]) =>
          !skip.has(k) &&
          val !== null &&
          val !== "" &&
          !(typeof val === "number" && val === 0 && !/amount|total/.test(k)),
      )
      .map(
        ([k, val]) =>
          `<tr><td>${escapeHtml(k === "created_at" ? "entered on" : k === "datetime" ? "dated" : k.replace(/_/g, " "))}</td><td>${/datetime|created_at/.test(k) ? escapeHtml(xpWhen(String(val))) : k === "business" ? escapeHtml(bizName(val)) : typeof val === "number" ? explainNumber(val) : escapeHtml(String(val))}</td></tr>`,
      )
      .join("");
    XP_LIST = r.items.length
      ? {
          title: `${r.title} ${r.record.id} ${r.srcName}`,
          sub: r.what,
          head: ["Item", "Qty", "Unit", "Price", "Discount", "Amount Rs", "Cost each"],
          rows: r.items.map((i) => [
            i.product,
            i.qty,
            i.unit || "",
            i.price,
            i.discount || 0,
            i.amount,
            i.cost ?? "",
          ]),
        }
      : null;
    return `<p class="xp-lead"><b>${escapeHtml(r.what)}</b></p>
      <div class="xp-kv"><span>${escapeHtml(r.srcName)}</span><span>${escapeHtml(xpWhen(x.datetime || x.created_at))}</span>${r.user ? `<span>by <b>${escapeHtml(r.user)}</b></span>` : ""}${x.business ? `<span>${escapeHtml(bizName(x.business))}</span>` : ""}${r.party ? `<span>${explainLink({ kind: "statement", title: r.party.name, spec: { source: r.src, party_id: r.party.id } }, escapeHtml(r.party.name))}</span>` : ""}</div>
      ${x.reversed_of ? `<div class="xp-note red">This entry <b>reverses</b> ${explainLink(xpEntryView({ src: r.src, table: r.table, id: x.reversed_of }), `${escapeHtml(r.title)} #${x.reversed_of}`)}${x.note ? ` · reason: ${escapeHtml(x.note)}` : ""}</div>` : ""}
      ${r.reversedBy ? `<div class="xp-note red">Reversed on ${escapeHtml(xpWhen(r.reversedBy.datetime))} by ${explainLink(xpEntryView({ src: r.src, table: r.table, id: r.reversedBy.id }), `${escapeHtml(r.title)} #${r.reversedBy.id}`)}${r.reversedBy.note ? ` · reason: ${escapeHtml(r.reversedBy.note)}` : ""}</div>` : ""}
      ${r.items.length ? `<h4>Lines</h4><table class="xp-t"><thead><tr><th>Item</th><th class="n">Qty</th><th class="n">Price</th><th class="n">Rs</th><th class="n">Cost each</th></tr></thead><tbody>${r.items.map((i) => `<tr><td>${escapeHtml(i.product)}${i.discount ? `<div class="xp-mut">discount ${explainNumber(i.discount)}</div>` : ""}</td><td class="n">${explainQty(i.qty)} <span class="xp-mut">${escapeHtml(i.unit || "")}</span></td><td class="n">${explainNumber(i.price)}</td><td class="n">${explainNumber(i.amount)}</td><td class="n">${i.cost != null ? explainNumber(i.cost) : ""}</td></tr>`).join("")}</tbody></table>` : ""}
      <h4>Postings in the books (double entry)</h4>
      ${
        r.ledger.length
          ? `<table class="xp-t"><thead><tr><th>Account</th><th class="n">Debit</th><th class="n">Credit</th></tr></thead><tbody>${r.ledger.map((l) => `<tr><td>${escapeHtml(xpAcc(l.account))}${l.party ? ` <span class="xp-mut">· ${escapeHtml(l.party)}</span>` : ""}<div class="xp-mut">${escapeHtml(l.account)}${l.business && l.business !== x.business ? " · " + escapeHtml(bizName(l.business)) : ""}</div></td><td class="n">${l.debit ? explainNumber(l.debit) : ""}</td><td class="n">${l.credit ? explainNumber(l.credit) : ""}</td></tr>`).join("")}</tbody>
      <tfoot><tr><td>${Math.abs(dr - cr) < 0.01 ? `${icon("check-circle")} Balanced` : `<span class="xp-neg">${icon("exclamation-triangle")} Out by ${explainNumber(dr - cr)}</span>`}</td><td class="n">${explainNumber(dr)}</td><td class="n">${explainNumber(cr)}</td></tr></tfoot></table>`
          : '<p class="xp-mut">No postings (a count or note, not money).</p>'
      }
      <h4>The record as saved</h4><table class="xp-t xp-facts"><tbody>${facts}</tbody></table>
      <div class="xp-more">${r.day ? explainLink(xpDayView(r.day), `${icon("calendar3")} Everything on ${escapeHtml(formatDate(r.day))}`, "xp-pill") : ""}</div>`;
  },

  async day(v) {
    const r = await call("dayBook", v.spec);
    if (!r) throw new Error("Could not read the books.");
    const d = v.spec.day;
    const nav = (n) => {
      const day = addDays(d, n);
      return explainLink(
        xpDayView(day, v.spec.business),
        n < 0
          ? `${icon("chevron-left")} ${escapeHtml(formatDate(day))}`
          : `${escapeHtml(formatDate(day))} ${icon("chevron-right")}`,
        "xp-pill",
      );
    };
    const all = r.flatMap((s) => s.records.map((x) => ({ ...x, src: s.src, srcName: s.srcName })));
    XP_LIST = {
      title: `Day book ${d}`,
      sub: `${formatDate(d)}${v.spec.business ? " · " + bizName(v.spec.business) : ""}`,
      head: ["Branch", "Time", "Entered", "Record", "Customer / supplier", "Amount Rs"],
      rows: all.map((x) => [
        x.srcName,
        x.datetime.slice(11, 16),
        x.entered ? xpWhen(x.entered) : "",
        x.what,
        x.party || "",
        x.amount,
      ]),
    };
    return `<div class="xp-more" style="margin-top:0">${nav(-1)}${nav(1)}</div>${dayBookHtml(r, v.spec.business)}`;
  },
};

function xpHead(sub, count, total, cut) {
  return `<p class="xp-lead">${escapeHtml(sub)}</p>
    <div class="xp-kv"><span><b>${explainNumber(count)}</b> record${count === 1 ? "" : "s"}</span>${total != null ? `<span>Total <b>Rs ${explainNumber(total)}</b></span>` : ""}${cut ? '<span class="xp-neg">only the first 5,000 shown</span>' : ""}</div>
    <div class="xp-sb"><input id="xpQ" type="search" placeholder="Search these entries" oninput="xpFilter(this)"><span id="xpCount" class="xp-mut"></span></div>`;
}

// One day, branch by branch: status, money per method, counts, totals, every record.
function dayBookHtml(r, business) {
  if (!r.length) return '<p class="xp-mut">No books here.</p>';
  return r
    .map((s) => {
      const t = s.totals;
      const any = s.records.length || s.money.some((m) => m.inn || m.out);
      return `<div class="xp-day">
        <div class="xp-sb"><h4 class="u-m0">${escapeHtml(s.srcName)}${s.self ? ' <span class="xp-mut">this PC</span>' : ""}</h4>
          <span class="xp-tag ${s.closed ? "ok" : any ? "bad" : ""}">${s.closed ? `${icon("lock")} Day closed` : any ? `${icon("unlock")} Not closed` : "Nothing entered"}</span></div>
        ${s.closeNote && s.closeNote.note ? `<div class="xp-mut">${escapeHtml(s.closeNote.action)}: ${escapeHtml(s.closeNote.note)}</div>` : ""}
        ${
          any
            ? `<div class="xp-kv">${[
                ["Shop sales", t.sales],
                ["OPD", t.opd],
                ["Returns", t.returns],
                ["Recovered", t.recovered],
                ["Expenses", t.expenses],
                ["Paid to suppliers", t.supplierPaid],
              ]
                .filter(([, x]) => x)
                .map(([l, x]) => `<span>${l} <b>Rs ${explainNumber(x)}</b></span>`)
                .join("")}</div>`
            : ""
        }
        ${
          s.money.length
            ? `<table class="xp-t"><thead><tr><th>Money</th><th class="n">Start of day</th><th class="n">In</th><th class="n">Out</th><th class="n">End of day</th><th class="n">Counted</th></tr></thead><tbody>${s.money
                .map((m) => {
                  const c = s.counts.filter((k) => k.method === m.method).pop();
                  const diff = c ? c.counted - m.end : null;
                  return `<tr><td>${escapeHtml(m.method)}</td><td class="n">${explainNumber(m.start)}</td><td class="n">${explainNumber(m.inn)}</td><td class="n">${explainNumber(m.out)}</td><td class="n"><b>${explainNumber(m.end)}</b></td><td class="n">${c ? `${explainNumber(c.counted)}${Math.abs(diff) >= 1 ? `<div class="${diff < 0 ? "xp-neg" : "xp-mut"}">${diff < 0 ? "short" : "over"} ${explainNumber(Math.abs(diff))}</div>` : ""}` : '<span class="xp-mut">–</span>'}</td></tr>`;
                })
                .join("")}</tbody></table>`
            : ""
        }
        ${
          s.records.length
            ? `<table class="xp-t"><thead><tr><th>Time</th><th>Record</th><th class="n">Rs</th></tr></thead><tbody class="xp-rows">${s.records
                .map(
                  (x) =>
                    `<tr class="${x.reversal ? "xp-red" : ""}"><td class="nw">${escapeHtml(x.datetime.slice(11, 16))}${x.entered && x.entered.slice(0, 10) !== x.datetime.slice(0, 10) ? `<div class="xp-mut xp-neg" title="Entered on another day">entered ${escapeHtml(formatDate(x.entered.slice(0, 10)))}</div>` : ""}</td><td>${explainLink(xpEntryView({ ...x, src: s.src }), escapeHtml(x.what))}${x.party || x.who ? `<div class="xp-mut">${escapeHtml([x.party, x.who ? "by " + x.who : ""].filter(Boolean).join(" · "))}</div>` : ""}</td><td class="n">${explainNumber(x.amount)}</td></tr>`,
                )
                .join("")}</tbody></table>`
            : ""
        }
      </div>`;
    })
    .join("");
}

// ---------- Day book page (owner sidebar → Today → Day book) ----------
let dbView = "day"; // day = every entry of one day · cash = cash book (money only, any dates)
ownerPages.DayBook = async (v) => {
  const seq = renderSeq;
  // the online head office has no books of its own: only the every-branch view
  const tabs = headOffice()
    ? [["day", "Every entry (one day)"]]
    : [
        ["day", "Every entry (one day)"],
        ["cash", "Cash book (money only)"],
        ["dayend", "Day-end"],
        ["vouchers", "Vouchers"],
        ["exc", "Exceptions"],
      ];
  if (!tabs.some((t) => t[0] === dbView)) dbView = "day";
  const views = `<div class="seg groups u-mb10" id="dbseg">${tabs
    .map(
      ([k, l]) =>
        `<button class="${dbView === k ? "on" : ""}" onclick="dbView='${k}';render()">${l}</button>`,
    )
    .join("")}</div>`;
  if (reportPages[dbView]) {
    // day-end, vouchers and exceptions used to be their own menu line (Day-end & checks)
    v.innerHTML = views + '<div id="dbr"></div>';
    reportPages[dbView](document.getElementById("dbr"));
    return;
  }
  if (dbView === "cash") {
    v.innerHTML = views + '<div id="cbx"></div>';
    cashBookCard(document.getElementById("cbx"));
    return;
  }
  if (!dbDay) {
    // no entries yet: call() gives true, not a day
    const d = await call("ownerLatestDay");
    dbDay = typeof d === "string" ? d : today();
  }
  if (seq !== renderSeq) return;
  v.innerHTML =
    views +
    `<div id="ntd"></div><div class="card"><div class="daynav">
      ${dateStepper(`value="${dbDay}" onchange="if(this.value){dbDay=this.value;render()}"`, (n) => (n === null ? "dbDay=today();render()" : `dbDay=addDays(dbDay,${n});render()`))}
      <div class="dexp">
        <button class="btn sec sm" onclick="dbExport('x')">${icon("download")} Excel</button>
        <button class="btn sec sm" onclick="dbExport('p')">${icon("download")} PDF</button>
      </div>
    </div>
    <p class="muted" style="margin:8px 0 0">Everything entered on ${escapeHtml(formatDate(dbDay))} for ${escapeHtml(bizName(bizF))}, in every branch whose file is in. Click any entry to see it in full with its postings.</p></div>
    <div class="card" id="dbBody"><div class="muted">${icon("hourglass-split")} Reading the books…</div></div>`;
  if (!document.getElementById("xpcss"))
    document.head.appendChild(makeElement(`<style id="xpcss">${XP_CSS}</style>`));
  needsToday();
  const r = await call("dayBook", { day: dbDay, business: bizF });
  if (seq !== renderSeq || !r) return;
  window.__dbData = r;
  document.getElementById("dbBody").innerHTML =
    `<div class="xp-page">${dayBookHtml(r, bizF)}</div>`;
};
function dbExport(k) {
  const r = window.__dbData;
  if (!r) return;
  const head = ["Branch", "Time", "Entered", "Record", "Customer / supplier", "Amount Rs"];
  const rows = r.flatMap((s) =>
    s.records.map((x) => [
      s.srcName,
      x.datetime.slice(11, 16),
      x.entered ? xpWhen(x.entered) : "",
      x.what,
      x.party || "",
      x.amount,
    ]),
  );
  const title = `Day book ${formatDate(dbDay)}`;
  if (k === "x") xlsxDownload(title, [head, ...rows]);
  else pdfDownload(title, head, rows, `${formatDate(dbDay)} · ${bizName(bizF)}`);
}

const XP_CSS = `
.xp{position:fixed;top:0;right:0;bottom:0;width:min(640px,92vw);background:#fff;box-shadow:-6px 0 22px rgba(0,0,0,.16);z-index:5000;display:flex;flex-direction:column;transform:translateX(105%);transition:transform .14s ease;font:12px/1.4 "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;color:#191919}
.xp.on{transform:none}
.xp-shade{position:fixed;inset:0;background:rgba(15,20,30,.2);z-index:4999;display:none}
.xp-shade.on{display:block}
.xp-bar{display:flex;align-items:center;gap:5px;padding:6px 10px;background:#16325c;color:#fff}
.xp-t{flex:1;font-weight:600;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.xp-b{border:1px solid rgba(255,255,255,.3);background:transparent;color:#fff;border-radius:6px;padding:3px 8px;font:600 11px/1.3 inherit;cursor:pointer;white-space:nowrap}
.xp-b:hover{background:rgba(255,255,255,.14)}
.xp-crumbs{padding:5px 12px 0;font-size:11px;color:#5b6270}
.xp-crumbs:empty{display:none}
.xp-crumbs a{color:#257de0;text-decoration:none}
.xp-body{flex:1;overflow:auto;padding:8px 12px 24px}
.xp-wait,.xp-err{padding:16px 0;color:#5b6270}.xp-err{color:#b3261e}
.xp-lead{color:#3b4350;margin:2px 0 6px}
.xp-mut{color:#8a8f98;font-size:10.5px;font-weight:400}
.xp-neg{color:#b3261e}
.xp-kv{display:flex;flex-wrap:wrap;gap:3px 14px;margin:2px 0 8px;color:#3b4350;font-size:11.5px}
.xp-sb{display:flex;align-items:center;gap:8px;justify-content:space-between;margin-bottom:5px}
.xp-sb input{border:1px solid #e6e8ec;border-radius:6px;padding:4px 8px;font:inherit;width:220px}
.xp-t,.xp table.xp-t{width:100%;border-collapse:collapse;font-size:11.5px;font-variant-numeric:tabular-nums;margin-bottom:8px}
table.xp-t{white-space:normal;overflow:visible;text-overflow:clip}
table.xp-t th{position:sticky;top:-8px;background:#f6f7f9;color:#5b6270;font-weight:600;font-size:10px;text-transform:uppercase;letter-spacing:.3px;text-align:left;padding:4px 6px}
table.xp-t td{padding:3px 6px;border-bottom:1px solid #eef0f3;vertical-align:top;font-size:11.5px;font-weight:400}
table.xp-t .n{text-align:right;white-space:nowrap}table.xp-t .nw{white-space:nowrap}
table.xp-t tfoot td{font-weight:600;border-top:1px solid #c9ced6}
table.xp-t tr.xp-red td{color:#b3261e}table.xp-t tr.xp-amber td{background:#fff6e6}table.xp-t tr.xp-mutrow td{color:#8a8f98}
.xp-facts td:first-child{color:#5b6270;width:120px}
.xp h4,.xp-page h4{font-size:12px;margin:10px 0 4px;color:#16325c}
.xp-f{border-collapse:collapse;font-size:12.5px;min-width:380px;font-variant-numeric:tabular-nums}
.xp-f td{padding:4px 8px;border-bottom:1px solid #eef0f3;font-weight:400}
.xp-f .op{width:18px;color:#8a8f98;font-weight:700;text-align:center}
.xp-f .n{text-align:right;white-space:nowrap}
.xp-f tr.res td{font-weight:700;border-top:2px solid #16325c;border-bottom:0}
a.xp-a{color:inherit;text-decoration:underline dotted #8fb3e0;text-underline-offset:2px;cursor:pointer}
a.xp-a:hover{color:#1d64b5;text-decoration:underline solid}
.xp-more{display:flex;gap:5px;flex-wrap:wrap;margin:8px 0}
a.xp-pill{display:inline-flex;gap:4px;align-items:center;border:1px solid #d5d9e0;border-radius:12px;padding:2px 9px;text-decoration:none;font-size:11.5px;background:#fff}
a.xp-pill:hover{background:#eef4fc}
.xp-note{border-left:3px solid #fbb315;background:#fff6e6;padding:5px 8px;border-radius:5px;margin:5px 0}
.xp-note.red{border-color:#dc3c3d;background:#fbebeb}
.xp-day{border:1px solid #e6e8ec;border-radius:8px;padding:8px 10px;margin-bottom:8px}
.xp-day h4{font-size:12.5px}
.xp-tag{font-size:11px;font-weight:600;border-radius:9px;padding:1px 8px;background:#eef1f5;color:#5b6270}
.xp-tag.ok{background:#eaf6ec;color:#006c10}.xp-tag.bad{background:#fbebeb;color:#b3261e}
.xp-page{font-size:12px}
`;
