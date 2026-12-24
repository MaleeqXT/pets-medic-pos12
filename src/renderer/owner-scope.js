"use strict";
/* The drop-down at the top of the owner's pages (owner, 2026-12-24): All businesses, Khosa Traders,
   The Pets Medic with all its branches, or one branch. Every report follows it, and the choice stays
   while moving from page to page.

     bizF         the business of the page now drawn; "" = all businesses together (reports only)
     viewBiz      the last real business: what the pages about one business show (products, stock in,
                  customers, settings…), which cannot be about both
     scopeBranch  the branch chosen: a code, "" = every branch, null = not chosen yet

   The reports are read on the server with { scope: { branch } } (src/main/ipc.js scopeBooks and
   scopeDir). The sales, insights and stock reports work from appData; for them the same snapshot is
   read from the chosen books and put in its place while such a page is open. ownData is always this
   PC's own snapshot. Reading only: nothing is saved from the joined books. */

let viewBiz = "";
let scopeAll = false;
let scopeBranch = null;
let drawnBiz = null; // bizF as the last page was drawn: anything else was set by a link or button
let ownData = null;
let scopedData = null; // { key, data }

const SCOPE_SNAPSHOT = ["insights", "find", "sales", "opd"]; // reports that work from appData
const SCOPE_STOCK = ["inlist", "outlist", "report", "moves", "slow", "reorder"];
const ONE_BUSINESS_REPORTS = ["alerts", "ledgers"]; // lists people work through

/** Is the page now open a report, which can show all businesses or one branch? */
const followsScope = () =>
  mode === "office" &&
  (["OwnerReport", "DayBook"].includes(oTab) ||
    (oTab === "Reports" && !ONE_BUSINESS_REPORTS.includes(rTab)) ||
    (oTab === "Stock" && SCOPE_STOCK.includes(skTab)));

/** The branch the page is limited to, "" = every branch. The everyday pages open on the clinic this
    PC is locked to (Settings → This PC); the Owner report opens on all of them. */
function scopeCode() {
  if (bizF !== "pets_medic" || !followsScope()) return "";
  if (scopeBranch != null) return scopeBranch;
  const clinic = appData?.meta.clinic;
  return oTab !== "OwnerReport" && clinic && clinic !== "*" ? clinic : "";
}
/** What a report sends along with its question. */
const scopeArg = () => (followsScope() ? { scope: { branch: scopeCode() } } : {});
/** Does a branch's row belong to the choice? A Khosa Traders PC set to a clinic counts as it. */
const clinicOf = (src) => appData?.meta.aliases?.[src] || String(src || "").replace(/\.pc$/, ""); // .pc = its own PC's copy
function inScope(src) {
  const code = scopeCode();
  return !code || clinicOf(src) === code || (src === xpSelf() && appData.meta.clinic === code);
}
const branchNamed = (code) =>
  appData.meta.branches.find((b) => b.code === clinicOf(code))?.name || code;
const ALL_NAME = "All businesses";
/** The choice in words: for the business line of a report, and for its branch line. */
const scopeName = () =>
  bizF
    ? [bizName(bizF), scopeCode() && branchNamed(scopeCode())].filter(Boolean).join(" · ")
    : ALL_NAME;
const scopePlace = () =>
  !followsScope()
    ? placeName()
    : scopeCode()
      ? branchNamed(scopeCode())
      : bizF && !appData.meta.wider?.[bizF]
        ? placeName()
        : bizF
          ? "All branches"
          : ALL_NAME;

// Joined books: an entry of another branch has its id plus 1,000,000,000 x the branch's place.
const scopeOwnId = (id) => +id % 1e9;
const scopeSrcOf = (id) =>
  +id >= 1e9 ? appData.meta.slots?.[Math.floor(+id / 1e9)] || xpSelf() : xpSelf();

/** Runs a search or a tool on this PC's own books while a report shows others. */
function withOwn(work) {
  if (!ownData || appData === ownData) return work();
  const shown = appData;
  appData = ownData;
  try {
    return work();
  } finally {
    appData = shown;
  }
}
/** Files about accounts and money are made per business, never one for both. The heading of a file
    follows bizF, so it is set while that business's file is put together (nothing is drawn). */
function withBusiness(business, make) {
  const shown = bizF;
  bizF = business;
  try {
    return make();
  } finally {
    bizF = shown;
  }
}

/* ---- the choice ---- */
/** [value, label] for this login: only the businesses and branches it may see. */
function scopeOptions() {
  const names = appData.meta.businessNames;
  const many = Object.keys(names).length > 1;
  const out = [];
  if (many && followsScope()) out.push(["", ALL_NAME]);
  if (names.khosa_traders) out.push(["khosa_traders", names.khosa_traders]);
  if (names.pets_medic) {
    const clinics = appData.meta.branches.filter(
      (b) => b.business === "pets_medic" && seesBranch(b.code),
    );
    const each = followsScope() && clinics.length > 1;
    if (each || many || !clinics.length)
      out.push(["pets_medic", names.pets_medic + (each ? " (all branches)" : "")]);
    if (followsScope()) for (const b of clinics) out.push([b.code, b.name, 1]);
  }
  return out;
}
const scopeValue = () => (bizF ? scopeCode() || bizF : "");
function scopeSelect() {
  if (oTab === "Users" || oTab === "Group") return "";
  const list = scopeOptions();
  if (list.length < 2) return "";
  const now = scopeValue();
  return `<label class="scopebox"><span>Show</span><select id="scopeSel" aria-label="Business or branch shown" onchange="pickScope(this.value)">${list
    .map(
      ([v, l, inside]) =>
        `<option value="${escapeHtml(v)}"${v === now ? " selected" : ""}>${inside ? "\u00a0\u00a0\u00a0" : ""}${escapeHtml(l)}</option>`,
    )
    .join("")}</select></label>`;
}
/** value: "" = all businesses, a business, or a branch's code */
function pickScope(value) {
  const biz = appData.meta.businessNames[value] ? value : value ? "pets_medic" : "";
  scopeAll = !biz;
  if (biz) viewBiz = biz;
  scopeBranch = biz === "pets_medic" ? (value === biz ? "" : value) : null;
  bizF = drawnBiz = biz;
  orBr = scopeBranch || null;
  render();
  waDueBar();
}
function scopeReset() {
  viewBiz = "";
  scopeAll = false;
  scopeBranch = drawnBiz = ownData = scopedData = null;
}

/* ---- before a page is drawn ---- */
/** Settles which business the page shows. A business set by a link or button wins over the choice. */
function scopePrepare() {
  if (mode !== "office") return;
  if (drawnBiz === null && viewOnly()) {
    scopeAll = true; // the look-only owner starts with everything
  } else if (bizF !== drawnBiz) {
    if (bizF) {
      viewBiz = bizF;
      scopeAll = false;
      scopeBranch = null;
    }
  }
  if (onlyBusiness()) {
    viewBiz = onlyBusiness();
    scopeAll = false;
  }
  viewBiz ||= counterBusiness();
  if (scopeAll && oTab === "Group") viewBiz = "pets_medic"; // the branches are the clinics'
  bizF = drawnBiz = scopeAll && followsScope() ? "" : viewBiz;
}
/** Which snapshot the page needs: "" = this PC's own. */
function scopeKey() {
  const reads =
    followsScope() &&
    (oTab === "Stock" || (oTab === "Reports" && SCOPE_SNAPSHOT.includes(rTab))) &&
    (scopeCode() || ownData?.meta.wider?.[bizF]);
  return reads ? JSON.stringify([ownData.meta.stamp, bizF, scopeCode()]) : "";
}
/** Puts the right snapshot in appData; false = it has to be read first (scopeLoad). */
function scopeReady() {
  if (!ownData) return true;
  const key = scopeKey();
  if (key && scopedData?.key !== key) return false;
  appData = key ? scopedData.data : ownData;
  return true;
}
async function scopeLoad() {
  const key = scopeKey();
  if (key && scopedData?.key !== key) {
    const r = await call("scopeState", { business: bizF || undefined, ...scopeArg() });
    if (!r || r === true) return false;
    // names, rights and settings are this PC's and this login's
    const { meta, settings, productFields } = ownData || {};
    if (meta) scopedData = { key, data: { ...r, meta, settings, productFields } };
  }
  return scopeReady();
}
/** After refresh(): the page on screen keeps the books it shows. */
async function scopeKeep() {
  if (mode !== "office") return;
  scopePrepare();
  if (!scopeReady()) await scopeLoad();
}

/* ---- all businesses: The Pets Medic | Khosa Traders | Together ---- */
const BOTH = ["pets_medic", "khosa_traders"];
/** The same question for each business, so their entries are never read as one. */
async function eachBusiness(ask) {
  const list = bizF ? [bizF] : BOTH;
  const parts = await Promise.all(list.map(ask));
  if (!parts.every(Array.isArray)) return null;
  return parts.flatMap((rows, i) => rows.map((x) => ({ business: list[i], ...x })));
}
/** Customer or supplier balances on a day; all businesses = the accounts of each, one after the other. */
async function scopeBalances(spec) {
  const ask = (business) => call("balancesAsOf", { ...spec, ...scopeArg(), business });
  if (bizF) return ask(bizF);
  const parts = await Promise.all(BOTH.map(ask));
  if (!parts.every((p) => p && p.rows)) return null;
  const totals = {};
  for (const p of parts)
    for (const [k, v] of Object.entries(p.totals || {}))
      totals[k] = typeof v === "number" ? Math.round(((totals[k] || 0) + v) * 100) / 100 : v;
  const rows = parts.flatMap((p, i) =>
    p.rows.map((r) => ({
      ...r,
      business: BOTH[i],
      srcName: BOTH[i] === "khosa_traders" || r.self !== false ? placeName(BOTH[i]) : r.srcName,
    })),
  );
  return { ...(parts.find((p) => p.source !== "none") || parts[0]), rows, totals };
}
/** Whose entry: the branch, or Khosa Traders. For lists that hold several. */
const scopeMany = () => !scopeCode() && (!bizF || !!appData.meta.wider?.[bizF]);
function scopeWhere(x) {
  if (x.business === "khosa_traders") return bizName(x.business);
  const src = scopeSrcOf(x.id);
  return src === xpSelf() ? placeName("pets_medic") : branchNamed(src);
}
/** Rows of several statements side by side, joined by their label and kept in order.
    lists: one list of [label, amount, …] per column group */
function sideRows(lists) {
  const order = [];
  for (const rows of lists) {
    let at = 0;
    for (const [label] of rows) {
      const i = order.indexOf(label);
      if (i >= 0) at = i + 1;
      else order.splice(at++, 0, label);
    }
  }
  const width = Math.max(1, ...lists.flat().map((r) => r.length - 1));
  return order.map((label) => [
    label,
    ...lists.flatMap((rows) => {
      const r = rows.find((x) => x[0] === label);
      return Array.from({ length: width }, (_, i) => r?.[i + 1] ?? "");
    }),
  ]);
}
/** One statement for all businesses. rowsOf(answer) gives [label, amount, …]; a row without amounts
    is a heading; totals are the labels drawn bold. */
async function sideBySide(
  out,
  title,
  method,
  opts,
  rowsOf,
  { totals = [], heads = [""], extra } = {},
) {
  const box = document.getElementById(out);
  const all = await stRead(out, method, opts, async (o) => {
    const parts = await Promise.all(
      [...BOTH, undefined].map((business) => call(method, { ...o, business })),
    );
    return parts.every((p) => p && p !== true) && parts;
  });
  if (!all) return;
  // a line that is 0 for everyone says nothing (headings and totals stay)
  const rows = sideRows(all.map(rowsOf))
    .filter(
      ([label, ...v]) => totals.includes(label) || v.some((x) => x) || v.every((x) => x === ""),
    )
    .map((row) => row.map((v) => (v === 0 ? 0 : v)));
  const names = [...BOTH.map(bizName), "Together"];
  const head = ["Line", ...names.flatMap((n) => heads.map((h) => (h ? `${n} · ${h}` : n)))];
  stReport(title, head, rows, `${scopeName()} · ${extra}`);
  const cell = (v) => `<td class="n ${v < 0 ? "neg" : ""}">${v === "" ? "" : stNumber(v)}</td>`;
  box.innerHTML = `${expBar(title)}<div class="tablewrap"><table class="sides" id="sides"><thead><tr>${head
    .map((h, i) => `<th${i ? ' class="n"' : ""}>${escapeHtml(h)}</th>`)
    .join("")}</tr></thead><tbody>${rows
    .map(([label, ...values]) => {
      const heading = values.every((v) => v === "");
      return `<tr${heading || totals.includes(label) ? ' class="b"' : ""}><td${heading ? ` colspan="${head.length}"` : ""}>${escapeHtml(label)}</td>${heading ? "" : values.map(cell).join("")}</tr>`;
    })
    .join("")}</tbody></table></div>`;
}
