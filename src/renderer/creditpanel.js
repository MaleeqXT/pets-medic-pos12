"use strict";
/* The credit customers under the admin reports, with a bar above them (owner, 2026-12-23): balances
   as on any date, only the customers whose oldest unpaid bill is so many days old (e.g. 2 to 2), a
   name search, and Print / PDF / Excel of the list shown. A name opens the customer's ledger.
   The report above it keeps its own dates and downloads. Reads only. */

let cpCredit = null; // the list as read: { asOf, rows }
let cpFrom = "";
let cpTo = "";
let cpName = "";

function creditPanel(host, credit) {
  if (!host || !credit) return;
  cpCredit = credit;
  cpFrom = cpTo = cpName = "";
  const enter = `onkeydown="if(event.key==='Enter')cpSearch()"`;
  const save = `<div class="ldset"><b>Save this list</b>${[
    ["print", "printer", "Print"],
    ["pdf", "filetype-pdf", "PDF"],
    ["excel", "file-earmark-spreadsheet", "Excel"],
  ]
    .map(
      ([how, i, l]) =>
        `<button type="button" class="btn sm sec cpsave" id="cp-list-${how}" onclick="cpSave('${how}',this)">${icon(i)} ${l}</button>`,
    )
    .join("")}</div>`;
  host.innerHTML = `<div class="pbar" id="cpbar">
      <div class="fld sm"><label for="cpd">As on</label><input id="cpd" type="date" required max="${today()}" value="${credit.asOf}"></div>
      <div class="fld xs"><label for="cpf">Days from</label><input id="cpf" type="number" min="0" step="1" placeholder="0" ${enter}></div>
      <div class="fld xs"><label for="cpt">Days to</label><input id="cpt" type="number" min="0" step="1" placeholder="any" ${enter}></div>
      ${searchBtn("cpSearch()", "cpgo")}
      <div class="fld sm"><label for="cpq">Find a name</label><input id="cpq" type="search" placeholder="Name" oninput="cpName=this.value;cpDraw()"></div>
    </div>
    <div class="ldbar">${save}<span id="cpall">${creditAllButtons(credit.asOf)}</span></div>
    <div id="cplist"></div>`;
  cpDraw();
}

/** The customers on the screen: what is printed and saved is exactly these. */
function cpShown() {
  const q = cpName.trim().toLowerCase();
  return cpCredit.rows.filter(
    (x) =>
      (cpFrom === "" || x.days >= +cpFrom) &&
      (cpTo === "" || x.days <= +cpTo) &&
      (!q || `${x.name} ${x.phone || ""}`.toLowerCase().includes(q)),
  );
}
const cpDays = () =>
  cpFrom === "" && cpTo === ""
    ? ""
    : cpTo === ""
      ? `${cpFrom} days and older`
      : +cpFrom === +cpTo
        ? `${+cpTo} days old`
        : `${+cpFrom} to ${+cpTo} days old`;
const cpNote = () =>
  [cpDays(), cpName.trim() && `name "${cpName.trim()}"`].filter(Boolean).join(", ");

function cpDraw() {
  const box = document.getElementById("cplist");
  if (!box) return;
  const rows = cpShown();
  box.innerHTML = creditHtml(
    { ...cpCredit, rows, note: cpNote() },
    { all: cpCredit.rows, ledger: can("admin.sales") },
  );
  document.querySelectorAll(".cpsave").forEach((b) => (b.disabled = !rows.length));
}
async function cpSearch() {
  const [day, from, to] = ["cpd", "cpf", "cpt"].map((id) => document.getElementById(id));
  if (![day, from, to].every((x) => x.reportValidity())) return;
  if (from.value !== "" && to.value !== "" && +from.value > +to.value)
    [from.value, to.value] = [to.value, from.value];
  [cpFrom, cpTo] = [from.value, to.value];
  if (day.value !== cpCredit.asOf) {
    const box = document.getElementById("cplist");
    const request = (box.request = Symbol());
    const credit = await loadCredit(day.value, true);
    if (!box.isConnected || box.request !== request) return;
    if (!credit) return; // call() has said why; the old list stays
    cpCredit = credit;
    document.getElementById("cpall").innerHTML = creditAllButtons(credit.asOf);
  }
  cpDraw();
}
/** One of the coloured groups: only those days; pressed again, everyone. */
function cpBand(from, to) {
  const same = cpFrom === from && cpTo === to;
  document.getElementById("cpf").value = same ? "" : from;
  document.getElementById("cpt").value = same ? "" : to;
  return cpSearch();
}

/* Save all credit customers (owner, 2026-12-23): everyone who owes in one file, whatever is picked
   on the screen: the list and, for who may see the sales pages, every ledger with its items, each
   branch the person may see. Dashboard only: the counter's Accounts list has its own Excel / PDF. */
function creditAllButtons(day = "") {
  const b = (how, i, l) =>
    `<button type="button" class="btn sm crall" onclick="saveAllCredit('${how}',this,'${escapeHtml(day)}')">${icon(i)} ${l}</button>`;
  return `<div class="ldset"><b>Save all credit customers</b>${b("pdf", "filetype-pdf", "PDF")}${b("excel", "file-earmark-spreadsheet", "Excel")}</div>`;
}
async function saveAllCredit(how, button, day) {
  const full = mode === "office" && can("admin.sales");
  day = day || today();
  button.disabled = true;
  try {
    const all = await loadCredit(day, mode === "office");
    if (!all) return;
    if (!all.rows.length) return toast("⚠ No customer owes anything on this date.");
    // all businesses: one file for each
    for (const biz of mode === "office" && !bizF ? BOTH : [shownBusiness()]) {
      const rows = all.rows.filter((x) => !x.business || x.business === biz);
      if (rows.length) await saveCreditOf(biz, { ...all, rows }, how, day, full);
    }
  } finally {
    button.disabled = false;
  }
}
async function saveCreditOf(biz, credit, how, day, full) {
  const { rows } = credit;
  const name = `${safeName(bizName(biz))} All credit customers ${day}`;
  const only = rows.map((x) => ({ src: x.src, id: x.id }));
  const ask = { side: "ar", business: biz, from: "", to: day, only };
  if (how === "excel") {
    const sheets = [withBusiness(biz, () => creditSheet(credit))];
    if (full) {
      const books = await call("accountLedgers", { ...ask, rows: true });
      if (!books) return;
      sheets.push(withBusiness(biz, () => ldLedgerSheet(rows, ask, books)));
    }
    return saveFile(
      name + ".xlsx",
      withBusiness(biz, () => reportExcel({ sheets })),
    );
  }
  if (!full)
    return await saveDocPdf(
      withBusiness(biz, () => cpDocument(credit)),
      name,
      biz,
    );
  toast(`Making one PDF of ${rows.length} customers…`, 5000);
  const file = await call("accountLedgersDoc", { ...ask, credit: true, name });
  if (file && file !== true) toast("✓ PDF saved: " + file, 4000);
}
function cpDocument(credit) {
  const places = [...new Set(credit.rows.map((x) => x.branch).filter(Boolean))].join(", ");
  return `${docHeader("Credit customers", `As on ${formatDate(credit.asOf)}`, places || undefined)}${creditHtml(credit)}${docFooter()}`;
}

/** The list as shown: how = print | pdf | excel */
async function cpSave(how, button) {
  const day = cpCredit.asOf;
  button.disabled = true;
  try {
    for (const biz of bizF ? [bizF] : BOTH) {
      const rows = cpShown().filter((x) => !x.business || x.business === biz);
      if (rows.length) await cpSaveOf(biz, rows, how, day);
    }
  } finally {
    button.disabled = false;
  }
}
async function cpSaveOf(biz, rows, how, day) {
  const name = [safeName(bizName(biz)), "Credit customers", cpDays(), day]
    .filter(Boolean)
    .join(" ");
  const credit = { ...cpCredit, rows, note: cpNote() };
  if (how === "excel")
    return saveFile(
      name + ".xlsx",
      withBusiness(biz, () => reportExcel({ sheets: [creditSheet(credit)] })),
    );
  const body = withBusiness(biz, () => cpDocument(credit));
  if (how === "pdf") return await saveDocPdf(body, name, biz);
  if (await call("printDoc", docPrintPage(body, name, biz))) toast("🖨 Sent to printer");
}
