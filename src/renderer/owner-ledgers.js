"use strict";
/* List and ledgers (owner, 2026-12-23): every customer or supplier between two dates (how much was
   taken on credit, how much was paid, what is left), and each account's own ledger with the items of
   every bill. The whole list, or every ledger, prints and saves as PDF or Excel. The accounts of
   every branch the person may see are here (src/main/accountledgers.js). Reads only. */

let ldSide = "ar"; // ar = customers, ap = suppliers
let ldShow = "used"; // used = something in these dates or a balance · owing · all
let ldFind = "";
let ldData = null; // { from, to, side, rows } as last read
const ldWords = (side = ldSide) =>
  side === "ar"
    ? {
        one: "Customer",
        many: "Customers",
        taken: "Taken on credit",
        left: "Owes us",
        last: "Last bill",
      }
    : {
        one: "Supplier",
        many: "Suppliers",
        taken: "Bought on credit",
        left: "We owe",
        last: "Last PO",
      };

function openLedgers(side) {
  ldSide = side;
  oTab = "Reports";
  rTab = "ledgers";
  render();
}
reportPages.ledgers = (box) => {
  ldData = null;
  box.innerHTML = `<div class="card">
      <div class="pills u-mb10" id="lds">${["ar", "ap"]
        .map(
          (k) =>
            `<button class="${ldSide === k ? "on" : ""}" data-k="${k}">${ldWords(k).many}</button>`,
        )
        .join("")}</div>
      ${range("ldf", "ldt", "ledgersRun")}
      <div class="row u-mb8">
        <div class="fld"><label for="ldq">Find a name</label><input id="ldq" type="search" placeholder="Name or phone" value="${escapeHtml(ldFind)}" oninput="ldFind=this.value;ldDraw()"></div>
        <div class="fld"><label for="ldw">Show</label><select id="ldw" onchange="ldShow=this.value;ldDraw()">${[
          ["used", "With entries or a balance"],
          ["owing", "Only with a balance"],
          ["all", "Everyone"],
        ]
          .map(([k, l]) => `<option value="${k}"${k === ldShow ? " selected" : ""}>${l}</option>`)
          .join("")}</select></div>
      </div>
      <div id="ldo"></div>
    </div>`;
  document.querySelectorAll("#lds button").forEach((b) => {
    b.onclick = () => {
      ldSide = b.dataset.k;
      document
        .querySelectorAll("#lds button")
        .forEach((x) => x.classList.toggle("on", x.dataset.k === ldSide));
      ledgersRun();
    };
  });
  return ledgersRun();
};
window.ledgersRun = async () => {
  const out = document.getElementById("ldo");
  const asked = {
    side: ldSide,
    from: document.getElementById("ldf").value,
    to: document.getElementById("ldt").value,
  };
  const request = (out.request = Symbol());
  waitText(out, '<div class="empty waiting">Adding up every account…</div>');
  const rows = await call("accountLedgers", { ...asked, business: bizF || undefined });
  if (!out.isConnected || out.request !== request) return;
  if (!rows) {
    out.innerHTML = '<div class="empty">Could not read the accounts. Press Search to retry.</div>';
    return;
  }
  ldData = { ...asked, rows };
  ldDraw();
};
/** The accounts on the screen: the prints and downloads hold exactly these. */
function ldRows() {
  const q = ldFind.trim().toLowerCase();
  const owing = (r) => Math.abs(r.closing) >= 0.005;
  return ldData.rows
    .filter((r) => !q || `${r.name} ${r.phone}`.toLowerCase().includes(q))
    .filter(
      (r) =>
        ldShow === "all" || owing(r) || (ldShow === "used" && (r.taken || r.paid || r.opening)),
    )
    .sort((a, b) => b.closing - a.closing || a.name.localeCompare(b.name));
}
const ldSum = (rows, k) => Math.round(rows.reduce((a, r) => a + r[k], 0) * 100) / 100;
const ldPeriod = (d = ldData) =>
  `${d.from ? formatDate(d.from) : "the start"} to ${formatDate(d.to || today())}`;
const ldPlaces = (rows) => [...new Set(rows.map((r) => r.srcName))];
const ldDay = (d) => (d ? escapeHtml(formatDate(d)) : '<span class="muted">—</span>');

function ldDraw() {
  const out = document.getElementById("ldo");
  if (!ldData || !out) return;
  const rows = ldRows(),
    W = ldWords(ldData.side),
    many = ldPlaces(ldData.rows).length > 1;
  const ahead = ldSum(
    rows.filter((r) => r.closing < 0),
    "closing",
  );
  const tile = (l, k, cls = "") =>
    `<div class="kpi ${cls}"><div class="l">${l}</div><div class="v s">${stMoney(ldSum(rows, k))}</div>${k === "closing" && ahead ? `<div class="muted u-fs11">${stNumber(ldSum(rows, "closing") - ahead)} owed, ${stNumber(-ahead)} paid ahead</div>` : ""}</div>`;
  const set = (label, key) =>
    `<div class="ldset"><b>${label}</b>${[
      ["print", "printer", "Print"],
      ["pdf", "filetype-pdf", "PDF"],
      ["excel", "file-earmark-spreadsheet", "Excel"],
    ]
      .map(
        ([k, i, l]) =>
          `<button class="btn sm sec" id="ld-${key}-${k}" onclick="ldSave('${key}','${k}',this)"${rows.length ? "" : " disabled"}>${icon(i)} ${l}</button>`,
      )
      .join("")}</div>`;
  const amount = (n, cls = "") =>
    `<td class="n ${n < 0 ? "neg" : cls}">${n ? stNumber(n) : '<span class="muted">–</span>'}</td>`;
  out.innerHTML = `<div class="ldbar">${set(`This list (${rows.length})`, "list")}${set("Every ledger with items", "books")}</div>
    <div class="kpi-row">${tile("Balance before", "opening")}${tile(W.taken, "taken", "w")}${tile("Paid", "paid")}${tile(W.left, "closing", "d")}</div>
    <div class="tablewrap"><table id="ldtable"><thead><tr><th>${W.one}</th>${many ? "<th>Branch</th>" : ""}<th class="n">Balance before</th><th class="n">${W.taken}</th><th class="n">Paid</th><th class="n">${W.left}</th><th>${W.last}</th><th>Last paid</th><th></th></tr></thead>
      <tbody>${
        rows
          .map((r) => {
            const open = `accountLedger('${escapeHtml(r.src)}',${r.id},'${ldData.from}','${ldData.to}')`;
            return `<tr class="agrow" onclick="if(!event.target.closest('button'))${open}"><td><button class="link agname" onclick="${open}">${escapeHtml(r.name)}</button>${r.phone ? `<div class="muted u-fs11">${escapeHtml(r.phone)}</div>` : ""}</td>${many ? `<td>${escapeHtml(r.srcName)}</td>` : ""}${amount(r.opening)}${amount(r.taken)}${amount(r.paid, "pos")}${amount(r.closing, "b")}<td>${ldDay(r.lastBill)}</td><td>${ldDay(r.lastPaid)}</td><td><button class="btn sm sec" onclick="${open}">${icon("journal-text")} Ledger</button></td></tr>`;
          })
          .join("") ||
        `<tr><td colspan="9" class="empty">No ${W.many.toLowerCase()} for this choice.</td></tr>`
      }
      ${rows.length ? `<tr class="tot"><td${many ? ' colspan="2"' : ""}>Total</td>${["opening", "taken", "paid", "closing"].map((k) => `<td class="n">${stNumber(ldSum(rows, k))}</td>`).join("")}<td></td><td></td><td></td></tr>` : ""}</tbody></table></div>`;
}

const ldName = (d = ldData) =>
  `${safeName(bizName(bizF))} ${ldWords(d.side).many} ${d.from || "start"} to ${d.to || today()}`;
/** One of the six buttons: what = list | books, how = print | pdf | excel. */
async function ldSave(what, how, button) {
  const rows = ldRows();
  button.disabled = true;
  try {
    if (what === "list" && how !== "excel") {
      const body = ldListDoc(rows, ldData);
      if (how === "pdf") return await saveDocPdf(body, ldName(), bizF);
      if (await call("printDoc", docPrintPage(body, ldName(), bizF))) toast("🖨 Sent to printer");
      return;
    }
    if (what === "list") return saveFile(ldName() + ".xlsx", ldWorkbook(rows, ldData, null));
    await ldBooks(
      rows,
      ldData,
      how,
      ldName().replace(/^(.*?) (Customers|Suppliers)/, "$1 $2 ledgers"),
    );
  } finally {
    button.disabled = false;
  }
}
/** The ledgers of the accounts given, in one file or printout. */
async function ldBooks(rows, d, how, name) {
  const opts = {
    side: d.side,
    business: d.business || bizF || undefined,
    from: d.from,
    to: d.to,
    only: rows.map((r) => ({ src: r.src, id: r.id })),
  };
  if (how === "excel") {
    const full = await call("accountLedgers", { ...opts, rows: true });
    // rows with only an account's number take their figures from the ledgers
    if (full)
      saveFile(
        name + ".xlsx",
        withBusiness(d.business || bizF, () => ldWorkbook(rows[0]?.name ? rows : full, d, full)),
      );
    return;
  }
  if (rows.length > 20) toast(`Making ${rows.length} ledgers…`, 4000);
  const done = await call("accountLedgersDoc", { ...opts, print: how === "print", name });
  if (how === "print") return done && toast("🖨 Sent to printer");
  if (done && done !== true) toast("✓ PDF saved: " + done, 4000);
}

/** The list as a page: every account on one line. */
function ldListDoc(rows, d) {
  const W = ldWords(d.side),
    places = ldPlaces(rows);
  const cell = (n) => `<td class="n${n < 0 ? " neg" : ""}">${stNumber(n)}</td>`;
  return `${docHeader(`${W.one} list`, ldPeriod(d), places.join(", "))}
    <table><thead><tr><th>#</th><th>${W.one}</th><th>Phone</th><th class="n">Balance before</th><th class="n">${W.taken}</th><th class="n">Paid</th><th class="n">${W.left}</th></tr></thead>
    <tbody>${rows
      .map(
        (r, i) =>
          `<tr><td>${i + 1}</td><td>${escapeHtml(r.name)}${places.length > 1 ? ` (${escapeHtml(r.srcName)})` : ""}</td><td>${escapeHtml(r.phone)}</td>${cell(r.opening)}${cell(r.taken)}${cell(r.paid)}${cell(r.closing)}</tr>`,
      )
      .join("")}
      <tr class="tot"><td></td><td>Total</td><td></td>${["opening", "taken", "paid", "closing"].map((k) => cell(ldSum(rows, k))).join("")}</tr></tbody></table>
    ${docFooter()}`;
}

/** Excel: the list, and with `full` a second sheet with every account's entries and items. */
/** Every ledger with its items as one Excel sheet, in the order of rows. */
function ldLedgerSheet(rows, d, full) {
  const W = ldWords(d.side);
  const money = (h, w = 15) => ({ h, w, t: "money" });
  const cols = [
    { h: "Date", w: 12, t: "date" },
    { h: "Voucher", w: 18 },
    { h: "Details", w: 58 },
    money(W.taken),
    money("Paid"),
    money(W.left),
  ];
  const place = new Map(rows.map((r, i) => [`${r.src}:${r.id}`, i]));
  const order = (r) => place.get(`${r.src}:${r.id}`);
  return {
    name: "Ledgers",
    title: `${bizName(bizF)} — ${W.one.toLowerCase()} ledgers`,
    subtitle: `${ldPeriod(d)} · ${full.length} accounts`,
    landscape: true,
    footer: `${bizName(bizF)} · ledgers ${ldPeriod(d)}`,
    blocks: [...full]
      .sort((a, b) => order(a) - order(b))
      .map((r) => ({
        heading: [r.name, r.phone, r.srcName].filter(Boolean).join(" · "),
        cols,
        rows: [
          ["", "", "Balance before", "", "", r.opening],
          ...r.entries.flatMap((e) => [
            {
              v: [e.date, e.no, e.text, e.up || "", e.down || "", e.balance],
              red: e.reversal,
            },
            ...e.items.map((t) => ["", "", "      " + t, "", "", ""]),
          ]),
        ],
        total: ["Total", "", "", r.taken, r.paid, r.closing],
      })),
  };
}
function ldWorkbook(rows, d, full) {
  const W = ldWords(d.side),
    places = ldPlaces(rows);
  const money = (h, w = 15) => ({ h, w, t: "money" });
  const sheets = [
    {
      name: `${W.many} list`,
      title: `${bizName(bizF)} — ${W.many.toLowerCase()}`,
      subtitle: `${ldPeriod(d)} · ${places.join(", ")} · ${rows.length} accounts`,
      landscape: true,
      footer: `${bizName(bizF)} · ${W.many} ${ldPeriod(d)}`,
      blocks: [
        {
          cols: [
            { h: W.one, w: 32 },
            { h: "Branch", w: 16 },
            { h: "Phone", w: 15 },
            { h: "Address", w: 28 },
            money("Balance before"),
            money(W.taken),
            money("Paid"),
            money(W.left),
            { h: W.last, w: 12, t: "date" },
            { h: "Last paid", w: 12, t: "date" },
          ],
          rows: rows.map((r) => ({
            v: [
              r.name,
              r.srcName,
              r.phone,
              r.address,
              r.opening,
              r.taken,
              r.paid,
              r.closing,
              r.lastBill,
              r.lastPaid,
            ],
            red: r.closing < 0,
          })),
          total: [
            "Total",
            "",
            "",
            "",
            ...["opening", "taken", "paid", "closing"].map((k) => ldSum(rows, k)),
            "",
            "",
          ],
        },
      ],
    },
  ];
  if (full) sheets.push(ldLedgerSheet(rows, d, full));
  return reportExcel({ sheets });
}

/* The full statement of one account of any branch, the same for both businesses (owner, 2026-12-23):
   every bill with its products, every payment, the balance after each, and under it the products
   taken on credit added up. A name anywhere in the dashboard opens it. */
let ldOne = null;
const ldTitle = (e) =>
  ({
    sales: "Bill",
    sale_returns: "Goods returned",
    opd: "OPD visit",
    payments: e.down ? "Payment received" : "Payment",
    purchases: "Purchase order",
    purchase_returns: "Returned to supplier",
    opening_entries: "Opening balance",
    vouchers: "Journal",
  })[e.kind] || e.text;
/** "Retail Plus bill 230, Name" on this person's own statement needs no name. */
const ldNote = (e, name) =>
  e.note.replace(new RegExp(", *" + name.replace(/[^a-z0-9]+/gi, "[^a-z0-9]+") + "$", "i"), "");
/** The products on credit added up; what came back or was reversed is taken off. */
function ldProducts(entries) {
  const all = new Map();
  for (const e of entries) {
    if (e.atOnce) continue;
    const sign = e.up - e.down < 0 ? -1 : 1;
    for (const g of e.goods || []) {
      const k = g.code + "|" + g.name;
      const x = all.get(k) || { ...g, qty: 0, amount: 0, bills: 0, last: "" };
      x.qty += sign * g.qty;
      x.amount += sign * g.amount;
      if (sign > 0) [x.bills, x.last, x.price] = [x.bills + 1, e.date, g.price];
      all.set(k, x);
    }
  }
  return [...all.values()].filter((x) => x.bills).sort((x, y) => y.amount - x.amount);
}
/** An old balance was typed in as one amount: say that its products are not known, not missing here. */
const LD_OLD =
  "Old balance, entered as one amount. The bills and products behind it were not recorded.";
const ldIsOld = (e) => e.kind === "opening_entries" && !e.reversal;
function ldEntryRows(e, name, supplier) {
  const n = (v, cls = "") => `<td class="n ${cls}">${v ? stNumber(v) : ""}</td>`;
  const title = supplier && e.kind === "payments" ? "Payment made" : ldTitle(e);
  const notes = [ldNote(e, name), ...(e.notes || (e.goods ? [] : e.items))].filter(Boolean);
  if (e.atOnce) notes.push(`Paid at once: ${stNumber(e.atOnce.total)} by ${e.atOnce.method}`);
  return `<tr class="lde${e.reversal ? " neg" : ""}">
      <td class="u-nowrap">${escapeHtml(formatDate(e.date))} <span class="muted">${escapeHtml(e.time)}</span></td>
      <td colspan="4"><b>${e.reversal ? "Reversal: " : ""}${escapeHtml(title)}</b> <span class="muted">${escapeHtml([e.no, ...notes].filter(Boolean).join(" · "))}</span></td>
      ${n(e.up)}${n(e.down, "pos")}<td class="n b">${stNumber(e.balance)}</td>
    </tr>${ldIsOld(e) ? `<tr class="ldg"><td></td><td colspan="7" class="muted">${LD_OLD}</td></tr>` : ""}${(
      e.goods || []
    )
      .map(
        (g) =>
          `<tr class="ldg"><td></td><td>${escapeHtml(g.name)} <span class="muted u-fs11">${escapeHtml(g.code)}</span></td><td class="n">${formatQty(g.qty)} ${escapeHtml(g.unit)}</td><td class="n">${stNumber(g.price)}</td><td class="n">${stNumber(g.amount)}</td><td></td><td></td><td></td></tr>`,
      )
      .join("")}`;
}
const supplierSide = (side) => (side === "ap" ? "supplier" : "customer");
async function accountLedger(src, id, from = "", to = "") {
  if (from && to && from > to) [from, to] = [to, from];
  // all businesses: an account belongs to one of them, found by its number
  let business = bizF;
  const ask = (side, biz) =>
    call("accountLedgers", {
      side,
      business: biz,
      from,
      to,
      rows: true,
      paid: true,
      only: [{ src, id }],
    });
  const find = async (side) => {
    for (const biz of bizF ? [bizF] : BOTH) {
      const rows = (await ask(side, biz)) || [];
      if (rows.length) return ((business = biz), rows);
    }
    return [];
  };
  let side = "ar";
  let [r] = await find("ar");
  if (!r) [r, side] = [(await find("ap"))[0], "ap"];
  if (!r) return;
  // not used on this PC yet: the statement is in the books of the branch the customer belongs to
  let elsewhere = [];
  if (r.self) {
    await loadAway(null, business);
    elsewhere = awayOf({
      name: r.name,
      business,
      type: supplierSide(side),
    });
    if (elsewhere.length && !r.entries.length && !from && !to)
      return accountLedger(elsewhere[0].src, elsewhere[0].party_id);
  }
  const start = r.entries[0]
    ? r.entries[0].balance - r.entries[0].up + r.entries[0].down
    : r.opening;
  // the opening balance is what the account began with: it is not something taken now
  r.entries.forEach((e) => {
    if (e.kind === "opening_entries") e.up = e.down = 0;
  });
  const W = ldWords(side),
    supplier = side === "ap",
    items = ldProducts(r.entries);
  ldOne = { r, d: { side, from, to, business } };
  const tile = (l, v, cls = "") =>
    `<div class="kpi ${cls}"><div class="l">${l}</div><div class="v s">${stMoney(v)}</div></div>`;
  const go = `accountLedger('${escapeHtml(src)}',${+id},document.getElementById('alf').value,document.getElementById('alt').value)`;
  // the phone draws the same entries as cards, newest first (stmtCards)
  const cards = stmtCards(
    {
      broughtForward: start,
      rows: r.entries.map((e) => ({ ...e, ref: ldTitle(e) + " " + e.no })),
    },
    (e) =>
      (e.goods || [])
        .map(
          (g) =>
            `<div class="it"><span>${escapeHtml(g.name)}</span><span class="q">${formatQty(g.qty)} × ${stNumber(g.price)} = ${stNumber(g.amount)}</span></div>`,
        )
        .join("") +
      (ldIsOld(e) ? `<div class="it-note">${LD_OLD}</div>` : "") +
      (e.atOnce ? `<div class="it-note">Paid at once: ${stNumber(e.atOnce.total)}</div>` : ""),
    W.taken,
    "Paid",
    { up: (e) => e.up, down: (e) => e.down, when: (e) => formatDate(e.date) + " · " + e.time },
  );
  openModal(`<h3>${icon("journal-text")} ${escapeHtml(r.name)}</h3>
    <p class="muted u-m-0-0-6">${escapeHtml([r.phone, r.farm, r.address, r.srcName].filter(Boolean).join(" · "))}</p>
    ${elsewhere.map((o) => `<p class="u-m-0-0-6"><span class="chip warn">${escapeHtml(o.srcName)}: ${stNumber(o.balance)}</span> <button class="link" onclick="accountLedger('${escapeHtml(o.src)}',${+o.party_id})">Open that statement</button></p>`).join("")}
    <div class="row">
      <div class="fld sm"><label for="alf">From</label><input id="alf" type="date" value="${from}"></div>
      <div class="fld sm"><label for="alt">To</label><input id="alt" type="date" value="${to}"></div>
      <div class="fld xs u-self-end">${searchBtn(go, "algo")}</div>
      <div class="fld u-self-end"><div class="exp">${[
        ["print", "printer", "Print"],
        ["pdf", "filetype-pdf", "PDF"],
        ["excel", "file-earmark-spreadsheet", "Excel"],
      ]
        .map(
          ([k, i, l]) =>
            `<button class="btn sm sec" id="al-${k}" onclick="ldBooks([ldOne.r],ldOne.d,'${k}','Ledger '+safeName(ldOne.r.name))">${icon(i)} ${l}</button>`,
        )
        .join("")}</div></div>
    </div>
    <div class="kpi-row u-mt6">${tile("Balance before", r.opening)}${tile(W.taken, r.taken, "w")}${tile("Paid", r.paid)}${tile(r.closing < 0 ? "Paid ahead" : W.left, Math.abs(r.closing), r.closing > 0 ? "d" : "")}</div>
    ${cards}
    <div class="tablewrap ldstmt pconly u-mt6"><table id="altable"><thead><tr><th>Date</th><th>Bill and products</th><th class="n">Quantity</th><th class="n">Price</th><th class="n">Amount</th><th class="n">${W.taken}</th><th class="n">Paid</th><th class="n">Balance</th></tr></thead>
      <tbody>${start ? `<tr class="muted"><td></td><td colspan="4">Balance before</td><td></td><td></td><td class="n">${stNumber(start)}</td></tr>` : ""}${r.entries.map((e) => ldEntryRows(e, r.name, supplier)).join("")}
      <tr class="tot"><td></td><td colspan="4">Total</td><td class="n">${stNumber(r.taken)}</td><td class="n">${stNumber(r.paid)}</td><td class="n">${stNumber(r.closing)}</td></tr></tbody></table></div>
    ${
      items.length
        ? `<h3 class="u-mt12">${icon("box-seam")} Products ${supplier ? "bought" : "taken"} on credit (${items.length})</h3>
    <div class="tablewrap ldstmt"><table id="alitems"><thead><tr><th>Product</th><th class="n">Quantity</th><th class="n">Bills</th><th class="n">Last price</th><th>Last taken</th><th class="n">Amount</th></tr></thead>
      <tbody>${items
        .map(
          (g) =>
            `<tr><td class="b">${escapeHtml(g.name)} <span class="muted u-fs11">${escapeHtml(g.code)}</span></td><td class="n">${formatQty(g.qty)} ${escapeHtml(g.unit)}</td><td class="n">${g.bills}</td><td class="n">${stNumber(g.price)}</td><td>${escapeHtml(formatDate(g.last))}</td><td class="n b">${stNumber(g.amount)}</td></tr>`,
        )
        .join("")}</tbody></table></div>`
        : ""
    }
    <div class="sb u-mt10"><div class="flex wrap">${
      r.self
        ? `<button class="btn" onclick="payParty(${+id})">${icon("cash")} ${supplier ? "Pay" : "Receive payment"}</button>
        <button class="btn sec" onclick="profileModal(${+id})">${icon("pencil")} Edit</button>`
        : ""
    }${supplier ? "" : `<button class="btn sec" id="aldetail" onclick="customerDetail('${escapeHtml(src)}',${+id})">${icon("person-lines-fill")} Full detail</button>${window.PM_WEB && can("admin.whatsapp") && r.closing > 0 ? `<button class="btn sec" id="alwa" onclick="whatsappAutobot('customers',ldOne.r.name)">${icon("whatsapp")} WhatsApp reminder</button>` : ""}`}</div><button class="btn sec" onclick="closeModal()">Close</button></div>`);
  document.getElementById("modal").classList.add("full");
}
/** One of this PC's own accounts, by its number. */
const partyAccount = (id) =>
  can("admin.sales") ? accountLedger(xpSelf(), id) : partyLedgerModal(id);
