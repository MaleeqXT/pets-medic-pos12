"use strict";
/* Owner side: All branches. Every branch's books side by side, for the business in mode.

   Each branch PC saves a branch file at day end (a complete copy of its books) and sends it by
   USB or WhatsApp. Any PC can bring in the other branches' files: they are kept beside this
   PC's books and read side by side, never copied into them. The newest file of a branch
   replaces its older one, so a branch can never be counted twice. */

// Categorical colours in fixed order (one per branch id), values are always labelled.
const BR_COLORS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17"];
const brColor = (b) => BR_COLORS[(b.branch_id - 1) % BR_COLORS.length];
const BR_PERIODS = [
  ["month", "This month"],
  ["last", "Last month"],
  ["quarter", "Last 3 months"],
  ["year", "This year"],
  ["custom", "Dates…"],
];
let brPeriod = "month";
let brRange = null; // { from, to } when brPeriod is "custom"
let brData = null; // the last combined result, for the Excel download

function brDates(p) {
  const t = today(),
    m = t.slice(0, 7);
  if (p === "last") {
    const pm = shiftMonth(m, -1);
    return { from: `${pm}-01`, to: monthEnd(pm) };
  }
  if (p === "quarter") return { from: addDays(t, -89), to: t };
  if (p === "year") return { from: `${t.slice(0, 4)}-01-01`, to: t };
  if (p === "custom" && brRange) return brRange;
  return { from: `${m}-01`, to: t };
}
// Branches with entries for this business; this PC is shown anyway when it is the only one.
function branchesShown(r) {
  const has = (b) => b.summary.revenue || b.summary.expenses || Math.abs(b.bs.assets) >= 1;
  const list = r.branches.filter(has);
  return list.length ? list : r.branches.filter((b) => b.self);
}
const growth = (now, before) =>
  before > 0 ? ((now - before) / before) * 100 : now > 0 && before === 0 ? null : 0;
function growthChip(now, before) {
  const g = growth(now, before);
  if (g === null) return '<span class="chip">new</span>';
  if (Math.abs(g) < 0.5) return '<span class="chip">same</span>';
  return `<span class="chip ${g > 0 ? "ok" : "danger"}">${icon(g > 0 ? "arrow-up-short" : "arrow-down-short")}${Math.abs(g).toFixed(0)}%</span>`;
}
// Bills in the period: sale bills, plus OPD visits for The Pets Medic.
const billsOf = (s) => (s.salesBills || 0) + (brKT() ? 0 : s.opdVisits || 0);

// The business selected when the branch page was drawn.
let branchPageBusiness = "";
const brKT = () => branchPageBusiness === "khosa_traders";
ownerPages.Branches = (v) => branchesPage(v, bizF, false);
async function branchesPage(v, biz, group) {
  branchPageBusiness = biz;
  const seq = renderSeq;
  const request = (v.branchRequest = Symbol());
  const { from, to } = brDates(brPeriod);
  const [files, r] = await Promise.all([
    call("branchFiles"),
    call("combined", { from, to, business: branchPageBusiness }),
  ]);
  if (seq !== renderSeq || v.branchRequest !== request || !files || !r) return;
  let box = v.querySelector("#brbox");
  if (!box) v.appendChild((box = makeElement('<div id="brbox"></div>')));
  const oldProducts = box.querySelector("#gpgroup"); // stays on screen until its new figures are in
  box.replaceChildren();
  v = box;
  brData = r;
  const registered = appData.meta.branches.filter((b) => b.business === biz && seesBranch(b.code));
  // A branch with nothing for this business in the books (e.g. Bhalwal in Khosa Traders mode)
  // is left out of the comparison; its zeros would only crowd it.
  const withData = r.branches.filter(
    (b) => b.summary.revenue || b.summary.expenses || Math.abs(b.bs.assets) >= 1,
  );
  const shown = group ? withData : branchesShown(r);
  const hidden = r.branches.filter((b) => !shown.includes(b));
  v.appendChild(branchFilesCard(files, registered, biz));
  v.appendChild(branchPeriodBar(r));
  if (group) {
    v.appendChild(groupTiles(r, files, registered));
    if (!shown.length) {
      const row = makeElement('<div class="grid2"></div>');
      row.appendChild(branchInsights(shown, r, files, registered));
      v.appendChild(row);
      v.appendChild(
        makeElement(
          `<div class="hint" id="grpempty">${icon("info-circle")} No branch has entries for ${escapeHtml(bizName(biz))} in this period. Use <b>Bring in files</b> to load a report from another branch.</div>`,
        ),
      );
      return;
    }
  } else if (r.branches.length < 2)
    v.appendChild(
      makeElement(
        `<div class="hint">${icon("info-circle")} Only this PC's books are here. Bring in the other branches' files (button above) to compare them.</div>`,
      ),
    );
  v.appendChild(branchCards(shown, r));
  const row = makeElement('<div class="grid2"></div>');
  row.appendChild(branchInsights(shown, r, group ? files : null, registered));
  row.appendChild(branchBars(shown));
  v.appendChild(row);
  v.appendChild(branchDaily(shown, r));
  v.appendChild(branchTopSellers(shown));
  if (group) {
    // month-end view of every product across the branches (follows the period switch above)
    const gp = oldProducts || makeElement('<div id="gpgroup"></div>');
    v.appendChild(gp);
    productsAcrossCard(gp, {
      from,
      to,
      business: branchPageBusiness,
      title: "Products across branches: high and low runners, not sold",
    });
  }
  v.appendChild(branchFullTable(shown, r));
  if (hidden.length)
    v.appendChild(
      makeElement(
        `<p class="muted u-fs11">Not shown: ${hidden.map((b) => escapeHtml(b.name)).join(", ")} (no ${escapeHtml(bizName(branchPageBusiness))} entries).</p>`,
      ),
    );
}

// ---- branch files: save this branch's, bring in the others' ----
function branchFilesCard(files, registered, business) {
  const me = files.thisBranch;
  const chips = registered
    .map((b) => {
      const f = files.files.find((x) => x.code === b.code);
      const status =
        b.id === me.id
          ? '<span class="chip ok">this PC · live</span>'
          : !f
            ? '<span class="chip">no file yet</span>'
            : `<span class="chip ${f.daysOld >= 2 ? "warn" : "ok"}">${f.daysOld >= 2 ? f.daysOld + " days old" : "up to date"}</span>`;
      const detail =
        b.id === me.id
          ? "Entries on this PC"
          : f
            ? `File made ${escapeHtml(formatDate(f.exportedAt))} ${escapeHtml(f.exportedAt.slice(11, 16))}${f.lastClosedDay ? ` · closed up to ${escapeHtml(formatDate(f.lastClosedDay))}` : ""}`
            : "Bring in its file to include it";
      const inUse = b.id === me.id || !!f;
      return `<button type="button" class="brfile" style="--bc:${brColor({ branch_id: b.id })}" onclick="editBranchModal(${b.id}, ${inUse})" aria-label="Edit ${escapeHtml(b.name)}"><b>${escapeHtml(b.name)}</b>${status}<span class="brfile-edit">${icon("pencil")}</span><span class="muted">${detail}</span></button>`;
    })
    .join("");
  return makeElement(`<div class="card">
      <div class="sb" style="flex-wrap:wrap">
        <h3 class="u-m0">${icon("diagram-3")} Branch files</h3>
        <div class="flex" style="flex-wrap:wrap">
          <button class="btn sm" id="addBranchBtn" onclick="addBranchModal()">${icon("plus-lg")} Add branch</button>
          <button class="btn sm sec" onclick="bringBranchFiles()">${icon("box-arrow-in-down")} Bring in files</button>
          <button class="btn sm sec" onclick="sendBranchFile()">${icon("box-arrow-up")} Save this branch's file</button>
          <button class="btn sm sec" onclick="branchExcelModal()">${icon("file-earmark-spreadsheet")} This branch in Excel</button>
        </div>
      </div>
      <div class="brfiles">${chips || `<p class="muted">No branches registered for ${escapeHtml(bizName(business))}.</p>`}</div>
      <p class="muted help" style="font-size:11px;margin:8px 0 0">Each branch can send its day file as an Excel workbook. Older .pmbranch files also work. A newer file replaces the branch's previous file.</p>
    </div>`);
}
function addBranchModal() {
  openBranchEditor({ business: branchPageBusiness });
}
function editBranchModal(id, inUse) {
  const branch = appData.meta.branches.find((b) => b.id === id);
  if (branch) openBranchEditor(branch, inUse);
}
function openBranchEditor({ id, business, name = "", code = "" }, inUse = false) {
  const businessOptions = Object.entries(appData.meta.businessNames)
    .map(
      ([key, label]) =>
        `<option value="${escapeHtml(key)}"${key === business ? " selected" : ""}>${escapeHtml(label)}</option>`,
    )
    .join("");
  openModal(`<form id="${id ? "editBranchForm" : "addBranchForm"}" data-id="${id || ""}" data-business="${escapeHtml(business)}" onsubmit="saveBranch(event)">
    <h3>${id ? "Edit branch" : "Add branch"}</h3>
    ${id && !inUse ? `<div class="fld"><label for="branchBusiness">Business</label><select id="branchBusiness" name="business">${businessOptions}</select></div>` : `<p class="muted u-fs12">Business <b>${escapeHtml(bizName(business))}</b></p>`}
    <div class="row">
      <div class="fld"><label for="branchName">Branch name</label><input id="branchName" name="name" value="${escapeHtml(name)}" required maxlength="80" autocomplete="off"></div>
      <div class="fld sm"><label for="branchCode">Branch code</label><input id="branchCode" name="code" value="${escapeHtml(code)}" ${inUse ? "readonly" : "required"} minlength="2" maxlength="8" pattern="[A-Za-z](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){1,7}" title="2 to 8 characters. Start with a letter and use dashes between letters or numbers." placeholder="e.g. AH-39899" autocomplete="off"></div>
    </div>
    ${inUse ? `<p class="muted u-fs12">This branch is in use. You can change its name.</p>` : ""}
    <div class="sb u-mt12">
      <div class="flex"><button type="submit" class="btn">${id ? "Update branch" : "Save branch"}</button><button type="button" class="btn sec" onclick="closeModal()">Cancel</button></div>
      ${id && !inUse ? `<button type="button" class="btn sec branch-delete" onclick="showBranchDelete(this.form, true)">Delete branch</button>` : ""}
    </div>
    ${
      id && !inUse
        ? `<div data-delete-confirm class="branch-delete-confirm u-mt12" hidden>
      <p>Delete <b>${escapeHtml(name)}</b> from the branch list?</p>
      <div class="flex"><button type="button" class="btn sec" data-keep-branch onclick="showBranchDelete(this.form, false)">Keep branch</button><button type="button" class="btn branch-delete-action" onclick="removeBranch(this)">Confirm delete</button></div>
    </div>`
        : ""
    }
  </form>`);
  document.getElementById("branchName").focus();
}
function showBranchDelete(form, shown) {
  const confirm = form.querySelector("[data-delete-confirm]");
  confirm.hidden = !shown;
  if (shown) confirm.querySelector("[data-keep-branch]").focus();
}
function saveBranch(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const fields = new FormData(form);
  const branch = {
    business: fields.get("business") || form.dataset.business,
    name: fields.get("name"),
    code: fields.get("code"),
  };
  const id = Number(form.dataset.id);
  return id
    ? submitBranchChange(
        form,
        event.submitter || form.querySelector('button[type="submit"]'),
        "updated",
        "updateBranch",
        id,
        branch,
      )
    : submitBranchChange(
        form,
        event.submitter || form.querySelector('button[type="submit"]'),
        "added",
        "createBranch",
        branch,
      );
}
function removeBranch(button) {
  const form = button.form;
  return submitBranchChange(form, button, "deleted", "deleteBranch", Number(form.dataset.id));
}
async function submitBranchChange(form, button, action, method, ...args) {
  if (form.dataset.saving) return;
  form.dataset.saving = "1";
  button.disabled = true;
  try {
    const saved = await call(method, ...args);
    if (!saved) return;
    if (form.isConnected) closeModal();
    toast(
      saved.mysqlPending
        ? `${saved.name} ${action} on this PC. The app will retry syncing the change to MySQL.`
        : `✓ ${saved.name} ${action}${action === "added" ? " to " + bizName(saved.business) : ""}`,
    );
    await refresh();
    render();
  } finally {
    delete form.dataset.saving;
    button.disabled = false;
  }
}
async function sendBranchFile(day) {
  const r = await call("exportBranchFile", day ? { day } : {});
  if (!r || r === true) return; // cancelled
  toast(
    `✓ Saved ${r.name} (Excel). Send it by USB or WhatsApp; any other PC brings it in under All branches.`,
    5000,
  );
}
async function bringBranchFiles() {
  const files = await call("pickBranchFiles");
  if (!files || !files.length) return;
  const done = [],
    failed = [];
  for (const f of files) {
    let r = await window.db.importBranchFile(f);
    if (
      !r.ok &&
      /OLDER/.test(r.error) &&
      (await askConfirm(r.error + "\n\nUse the older file anyway?"))
    )
      r = await window.db.importBranchFile(f, { allowOlder: true });
    if (r.ok)
      done.push(
        `${r.data.name} (made ${formatDate(r.data.exported_at)} ${r.data.exported_at.slice(11, 16)})`,
      );
    else failed.push(`${f.split(/[\\/]/).pop()}: ${r.error}`);
  }
  if (failed.length)
    await askConfirm("Not brought in:\n" + failed.join("\n"), {
      title: "Some files were not brought in",
      ok: "OK",
      cancel: "Close",
    });
  if (done.length) toast("✓ Brought in: " + done.join(", "), 4000);
  await refresh();
  render();
}
function branchExcelModal() {
  openModal(`<h3>${icon("file-earmark-spreadsheet")} ${escapeHtml(placeName())} in Excel</h3>
    <p class="muted u-fs12 help">Sales, ${isKT() ? "" : "OPD, "}expenses, recoveries, money by method and stock on hand of ${escapeHtml(bizName(bizF))}, one sheet each.</p>
    <div class="row">
      <div class="fld sm"><label for="bxf">From</label><input id="bxf" type="date" value="${today()}" required></div>
      <div class="fld sm"><label for="bxt">To</label><input id="bxt" type="date" value="${today()}" required></div>
    </div>
    <div class="sb u-mt12"><span></span>
      <div class="flex"><button class="btn sec" onclick="closeModal()">Cancel</button><button class="btn" onclick="saveBranchExcel(this)">Save…</button></div>
    </div>`);
}
function readBranchRange(fromId, toId) {
  const from = document.getElementById(fromId);
  const to = document.getElementById(toId);
  if (!from.reportValidity() || !to.reportValidity()) return null;
  if (from.value > to.value) {
    toast("The From date must be on or before the To date");
    to.focus();
    return null;
  }
  return { from: from.value, to: to.value };
}
async function saveBranchExcel(button) {
  const range = readBranchRange("bxf", "bxt");
  if (!range || button.disabled) return;
  const { from, to } = range;
  button.disabled = true;
  try {
    const f = await call("exportBranchExcel", { from, to, business: bizF });
    if (!f || f === true) return;
    if (button.isConnected) closeModal();
    toast("✓ Saved " + f, 4000);
  } finally {
    button.disabled = false;
  }
}
function showBranchRange() {
  const range = readBranchRange("brf", "brt");
  if (!range) return;
  brRange = range;
  brReload();
}
// Another period: read first, then swap the figures. The page above them does not move.
function brReload() {
  const box = document.getElementById("brbox");
  if (!box) return render();
  return branchesPage(box.parentElement, branchPageBusiness, oTab === "Group");
}

// ---- period ----
function branchPeriodBar(r) {
  const custom = brPeriod === "custom";
  return makeElement(`<div class="card brperiod">
      <div class="seg">${BR_PERIODS.map(([k, l]) => `<button class="${k === brPeriod ? "on" : ""}" onclick="brPeriod='${k}';brReload()">${l}</button>`).join("")}</div>
      ${
        custom
          ? `<input id="brf" aria-label="From" type="date" value="${r.from}" required><input id="brt" aria-label="To" type="date" value="${r.to}" required>${searchBtn("showBranchRange()")}`
          : ""
      }
      <span class="muted">${escapeHtml(formatDate(r.from))} – ${escapeHtml(formatDate(r.to))}${r.previous ? `, compared with ${escapeHtml(formatDate(r.previous.from))} – ${escapeHtml(formatDate(r.previous.to))}` : ""}</span>
      <span class="sp"></span>
      <button class="btn sm sec" onclick="branchWorkbook()">${icon("download")} Excel</button>
      <button class="btn sm sec" onclick="branchWorkbook('pdf')">${icon("filetype-pdf")} PDF</button>
    </div>`);
}

// ---- one card per branch, then all branches ----
function branchCards(list, r) {
  const total = r.total.summary,
    all = total.revenue || 0;
  const card = (name, s, prev, bs, color, share, cls = "") => {
    const bills = billsOf(s);
    return `<div class="brcard ${cls}" style="--bc:${color}">
        <div class="brname">${escapeHtml(name)}</div>
        <div class="brbig">${money(s.revenue)} ${prev ? growthChip(s.revenue, prev.revenue) : ""}</div>
        <div class="muted u-fs11">sales${share != null ? ` · ${share.toFixed(0)}% of all branches` : ""}</div>
        ${share != null ? `<div class="brshare"><i style="width:${Math.max(2, share)}%"></i></div>` : ""}
        <dl>
          <dt>Net profit</dt><dd class="${s.netProfit < 0 ? "neg" : ""}">${money(s.netProfit)}</dd>
          <dt>Gross margin</dt><dd>${(s.marginPct || 0).toFixed(1)}%</dd>
          <dt>${brKT() ? "Bills" : "Bills & visits"}</dt><dd>${formatNumber(bills)}</dd>
          <dt>Average bill</dt><dd>${bills ? money(Math.round(s.revenue / bills)) : "—"}</dd>
          <dt>Expenses</dt><dd>${money(s.expenses)}</dd>
          <dt>Customers owe</dt><dd>${money(bs.receivables)}</dd>
          <dt>Cash & bank</dt><dd>${money(bs.cash)}</dd>
        </dl>
      </div>`;
  };
  return makeElement(
    `<div class="brcards">${list
      .map((b) =>
        card(
          b.name + (b.self ? " (this PC)" : ""),
          b.summary,
          b.prev,
          b.bs,
          brColor(b),
          all ? (b.summary.revenue / all) * 100 : 0,
        ),
      )
      .join(
        "",
      )}${list.length > 1 ? card("All branches", total, r.total.prev, r.total.bs, "#1f2937", null, "total") : ""}</div>`,
  );
}

// ---- plain-language findings ----
function branchInsights(list, r, files, registered) {
  const out = [];
  // The group page shows which registered branches have reported.
  if (files) {
    const me = files.thisBranch;
    for (const b of registered) {
      if (b.id === me.id) continue;
      const f = files.files.find((x) => x.code === b.code);
      if (!f)
        out.push([
          "warn",
          `<b>${escapeHtml(b.name)}</b> has not sent a report yet, so it is not in these figures.`,
        ]);
      else if (f.daysOld >= 2)
        out.push([
          "warn",
          `<b>${escapeHtml(b.name)}</b>: its last report is ${f.daysOld} days old (made ${escapeHtml(formatDate(f.exportedAt))}). Ask for today's file.`,
        ]);
    }
  }
  const days = Math.max(1, Math.round((new Date(r.to) - new Date(r.from)) / 864e5) + 1);
  const withSales = list.filter((b) => b.summary.revenue > 0);
  const all = r.total.summary.revenue || 0;
  const by = (f) => withSales.slice().sort((a, b) => f(b) - f(a));
  if (withSales.length > 1) {
    const lead = by((b) => b.summary.revenue)[0];
    out.push([
      "ok",
      `<b>${escapeHtml(lead.name)}</b> sold the most: ${money(lead.summary.revenue)}, ${((lead.summary.revenue / all) * 100).toFixed(0)}% of all branches.`,
    ]);
    const g = withSales
      .filter((b) => b.prev && b.prev.revenue > 0)
      .map((b) => [b, growth(b.summary.revenue, b.prev.revenue)]);
    g.sort((a, b) => b[1] - a[1]);
    if (g.length && g[0][1] >= 5)
      out.push([
        "ok",
        `<b>${escapeHtml(g[0][0].name)}</b> grew fastest: sales up ${g[0][1].toFixed(0)}% on the period before.`,
      ]);
    const down = g.filter((x) => x[1] <= -10);
    for (const [b, x] of down)
      out.push([
        "warn",
        `<b>${escapeHtml(b.name)}</b> sales are down ${Math.abs(x).toFixed(0)}% on the period before. Check stock and staff there.`,
      ]);
    const m = by((b) => b.summary.marginPct);
    const best = m[0],
      worst = m[m.length - 1];
    if (best.summary.marginPct - worst.summary.marginPct >= 3)
      out.push([
        "warn",
        `Gross margin: <b>${escapeHtml(best.name)}</b> ${best.summary.marginPct.toFixed(1)}%, <b>${escapeHtml(worst.name)}</b> ${worst.summary.marginPct.toFixed(1)}%. Check prices and discounts at ${escapeHtml(worst.name)}.`,
      ]);
    const avg = withSales.filter((b) => billsOf(b.summary));
    if (avg.length > 1)
      out.push([
        "",
        `Average bill: ${avg.map((b) => `${escapeHtml(b.name)} ${money(Math.round(b.summary.revenue / billsOf(b.summary)))}`).join(" · ")}.`,
      ]);
  } else if (withSales.length === 1) {
    const b = withSales[0];
    out.push([
      "",
      `<b>${escapeHtml(b.name)}</b> sold ${money(b.summary.revenue)} (${money(Math.round(b.summary.revenue / days))} a day).`,
    ]);
  }
  for (const b of withSales) {
    const s = b.summary;
    if (s.netProfit < 0)
      out.push([
        "danger",
        `<b>${escapeHtml(b.name)}</b> made a loss of ${money(-s.netProfit)} in this period.`,
      ]);
    if (s.expenses / s.revenue > 0.25)
      out.push([
        "warn",
        `<b>${escapeHtml(b.name)}</b> spent ${((s.expenses / s.revenue) * 100).toFixed(0)}% of its sales on expenses.`,
      ]);
    const perDay = s.revenue / days;
    if (b.bs.receivables > 0 && perDay > 0 && b.bs.receivables / perDay >= 7)
      out.push([
        "warn",
        `<b>${escapeHtml(b.name)}</b>: customers owe ${money(b.bs.receivables)}, about ${Math.round(b.bs.receivables / perDay)} days of its sales. Push recoveries.`,
      ]);
  }
  // Best seller across all branches together.
  const top = new Map();
  for (const b of list)
    for (const p of b.top) {
      const t = top.get(p.name) || { name: p.name, unit: p.unit, qty: 0, amount: 0, at: 0 };
      t.qty += p.qty;
      t.amount += p.amount;
      t.at++;
      top.set(p.name, t);
    }
  const best = [...top.values()].sort((a, b) => b.amount - a.amount)[0];
  if (best)
    out.push([
      "",
      `Best seller across branches: <b>${escapeHtml(best.name)}</b>, ${formatQty(best.qty)} ${escapeHtml(best.unit || "")} for ${money(best.amount)}${best.at > 1 ? ` (top seller at ${best.at} branches)` : ""}.`,
    ]);
  for (const c of r.checks)
    if (files && /no file yet/.test(c.text))
      continue; // already said above, by branch
    else
      out.push([
        c.level === "danger" ? "danger" : c.level === "warn" ? "warn" : "",
        escapeHtml(c.text),
      ]);
  if (!r.checks.length && list.length > 1)
    out.push(["ok", "Every branch's books balance and every stock transfer was received."]);
  const dot = {
    ok: "check-circle-fill",
    warn: "exclamation-triangle-fill",
    danger: "x-octagon-fill",
    "": "dot",
  };
  return makeElement(`<div class="card">
      <h3>${icon("lightbulb")} What stands out</h3>
      <ul class="brinsights">${out.map(([lvl, t]) => `<li class="${lvl}">${icon(dot[lvl])}<span>${t}</span></li>`).join("")}</ul>
    </div>`);
}

// ---- side-by-side bars for the main measures ----
function branchBars(list) {
  const measures = [
    ["Sales", (b) => b.summary.revenue],
    ["Gross profit", (b) => b.summary.grossProfit],
    ["Net profit", (b) => b.summary.netProfit],
    ["Expenses", (b) => b.summary.expenses],
    ["Customers owe us", (b) => b.bs.receivables],
    ["Stock value", (b) => b.bs.inventory],
  ];
  return makeElement(`<div class="card">
      <h3>${icon("bar-chart")} Compare</h3>
      <div class="cmpbars">${measures
        .map(([label, f]) => {
          const max = Math.max(1, ...list.map((b) => Math.abs(f(b))));
          return `<div class="cmp"><div class="cmpt">${label}</div>${list
            .map((b) => {
              const v = f(b);
              return `<div class="cmpr" title="${escapeHtml(b.name)}: ${formatNumber(v)}"><span>${escapeHtml(b.name)}</span><i style="width:${(Math.abs(v) / max) * 100}%;background:${v < 0 ? "var(--danger)" : brColor(b)}"></i><b class="${v < 0 ? "neg" : ""}">${formatNumber(Math.round(v))}</b></div>`;
            })
            .join("")}</div>`;
        })
        .join("")}</div>
    </div>`);
}

// ---- sales per day (per month for long periods), stacked by branch ----
function branchDaily(list, r) {
  const days = [];
  for (let d = r.from; d <= r.to && days.length < 400; d = addDays(d, 1)) days.push(d);
  const monthly = days.length > 62;
  const keys = monthly ? [...new Set(days.map((d) => d.slice(0, 7)))] : days;
  const valueOf = (b, k) =>
    monthly
      ? Object.entries(b.daily)
          .filter(([d]) => d.startsWith(k))
          .reduce((a, [, v]) => a + v, 0)
      : b.daily[k] || 0;
  const cols = keys.map((k) => ({ k, parts: list.map((b) => [b, Math.max(0, valueOf(b, k))]) }));
  const max = Math.max(1, ...cols.map((c) => c.parts.reduce((a, p) => a + p[1], 0)));
  const label = (k) => (monthly ? k : k.slice(8));
  return makeElement(`<div class="card">
      <div class="sb"><h3 class="u-m0">${icon("calendar3")} Sales ${monthly ? "per month" : "per day"}</h3>
        <div class="legend">${list.map((b) => `<span><i style="background:${brColor(b)}"></i>${escapeHtml(b.name)}</span>`).join("")}</div>
      </div>
      <div class="stackchart" role="img" aria-label="Sales by ${monthly ? "month" : "day"} for each branch">${cols
        .map((c) => {
          const tot = c.parts.reduce((a, p) => a + p[1], 0);
          const tip = `${monthly ? c.k : formatDate(c.k)}: ${c.parts.map(([b, v]) => `${b.name} ${formatNumber(v)}`).join(", ")}`;
          return `<div class="stk" title="${escapeHtml(tip)}"><div class="stkbar" style="height:${(tot / max) * 100}%">${c.parts
            .filter((p) => p[1] > 0)
            .map(([b, v]) => `<i style="flex:${v};background:${brColor(b)}"></i>`)
            .join("")}</div><span>${label(c.k)}</span></div>`;
        })
        .join("")}</div>
    </div>`);
}

// ---- best sellers at each branch ----
function branchTopSellers(list) {
  return makeElement(`<div class="card">
      <h3>${icon("trophy")} Best sellers at each branch</h3>
      <div class="topgrid">${list
        .map(
          (b) =>
            `<div style="--bc:${brColor(b)}" class="topcol"><div class="brname">${escapeHtml(b.name)}</div>${
              b.top.length
                ? `<table><tbody>${b.top
                    .slice(0, 6)
                    .map(
                      (p, i) =>
                        `<tr><td class="muted">${i + 1}</td><td>${escapeHtml(p.name)}</td><td class="n">${formatQty(p.qty)} ${escapeHtml(p.unit || "")}</td><td class="n b">${formatNumber(p.amount)}</td></tr>`,
                    )
                    .join("")}</tbody></table>`
                : '<div class="empty">Nothing sold in this period.</div>'
            }</div>`,
        )
        .join("")}</div>
    </div>`);
}

// ---- every measure in one table, for the accountant ----
function branchRows(list, r) {
  const metrics = METRICS.filter(([k]) => !(brKT() && (k === "opd" || k === "opdVisits")));
  const fmt = (k, v) => (k === "marginPct" ? (v || 0).toFixed(1) + "%" : formatNumber(v || 0));
  const pl = metrics.map(([k, l]) => [k, l, ...list.map((b) => b.summary[k]), r.total.summary[k]]);
  const bs = BS_ROWS.map(([k, l]) => [
    k,
    l,
    ...list.map((b) => b.bs[k]),
    k === "dueFromBranches"
      ? Math.max(r.branchNet, 0)
      : k === "dueToBranches"
        ? Math.max(-r.branchNet, 0)
        : r.total.bs[k],
  ]);
  return { pl, bs, fmt };
}
function branchFullTable(list, r) {
  const { pl, bs, fmt } = branchRows(list, r);
  const row = ([k, l, ...vals]) =>
    `<tr${k === "difference" && vals.some((v) => Math.abs(v || 0) >= 1) ? ' style="color:var(--danger)"' : ""}><td>${escapeHtml(l)}</td>${vals
      .map((v, i) => `<td class="n${i === vals.length - 1 ? " b" : ""}">${fmt(k, v)}</td>`)
      .join("")}</tr>`;
  return makeElement(`<details class="card brfull">
      <summary><b>All figures</b> <span class="muted">profit and loss for the period, balance sheet at ${escapeHtml(formatDate(r.to))}</span></summary>
      <div class="tablewrap u-mt8">
        <table>
          <thead><tr><th></th>${list.map((b) => `<th class="n">${escapeHtml(b.name)}</th>`).join("")}<th class="n">All branches</th></tr></thead>
          <tbody>${pl.map(row).join("")}
            <tr><td colspan="${list.length + 2}" class="b" style="padding-top:10px">Balance sheet at ${escapeHtml(formatDate(r.to))}</td></tr>${bs.map(row).join("")}
          </tbody>
        </table>
      </div>
      <p class="muted u-fs11 help">Stock sent between branches cancels out in "All branches" once both files are in. A branch's figures are only as recent as its latest file.</p>
    </details>`);
}

// ---- the whole page in one Excel file, a sheet per view ----
function branchWorkbook(as = "xlsx") {
  const r = brData;
  if (!r) return;
  const list = branchesShown(r);
  const names = list.map((b) => b.name);
  const { pl, bs } = branchRows(list, r);
  const val = (k, v) => (k === "marginPct" ? Math.round((v || 0) * 10) / 10 : v || 0);
  const sheets = [];
  const heading = `${bizName(branchPageBusiness)} — all branches, ${formatDate(r.from)} to ${formatDate(r.to)}`;
  const add = (name, aoa) =>
    sheets.push(
      XLSX_STYLED.fromAoa(name, aoa, aoa[0].length === 1 ? {} : { title: `${heading} — ${name}` }),
    );
  add("Comparison", [
    [`${bizName(branchPageBusiness)} — all branches, ${formatDate(r.from)} to ${formatDate(r.to)}`],
    ["Measure", ...names, "All branches"],
    ...pl.map(([k, l, ...v]) => [l, ...v.map((x) => val(k, x))]),
    [
      `Sales change vs ${formatDate(r.previous.from)} to ${formatDate(r.previous.to)} (%)`,
      ...list.map((b) => {
        const g = growth(b.summary.revenue, b.prev?.revenue || 0);
        return g === null ? "new" : Math.round(g * 10) / 10;
      }),
      Math.round((growth(r.total.summary.revenue, r.total.prev.revenue || 0) || 0) * 10) / 10,
    ],
    [],
    [`Balance sheet at ${formatDate(r.to)}`],
    ...bs.map(([k, l, ...v]) => [l, ...v.map((x) => val(k, x))]),
  ]);
  const days = [];
  for (let d = r.from; d <= r.to && days.length < 400; d = addDays(d, 1)) days.push(d);
  add("Sales by day", [
    ["Date", ...names, "Total"],
    ...days.map((d) => {
      const v = list.map((b) => b.daily[d] || 0);
      return [d, ...v, v.reduce((a, x) => a + x, 0)];
    }),
  ]);
  add("Best sellers", [
    ["Branch", "Rank", "Product", "Qty", "Unit", "Amount"],
    ...list.flatMap((b) => b.top.map((p, i) => [b.name, i + 1, p.name, p.qty, p.unit, p.amount])),
  ]);
  add("Files & checks", [
    ["Branch", "Source", "Entries up to"],
    ...r.branches.map((b) => [
      b.name,
      b.self ? "this PC" : `file made ${b.exportedAt}`,
      b.lastEntry || "",
    ]),
    [],
    ["Check", "Text"],
    ...r.checks.map((c) => [c.level, c.text]),
  ]);
  const buf = (as === "pdf" ? reportPdf : reportExcel)({
    sheets,
    letter: REPORT_HEAD[branchPageBusiness],
  });
  saveFile(
    `All_branches_${bizName(branchPageBusiness).replace(/\s+/g, "_")}_${r.from}_to_${r.to}.${as}`,
    buf,
  );
}
