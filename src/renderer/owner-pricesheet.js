"use strict";
/* Owner side: the Price sheet — the same columns as the Excel product template, edited in the app.
   Type into a cell, the cell turns yellow; "Save changes" saves every changed product at once
   (one transaction, after a backup). Enter / ↓ / ↑ move down and up a column like Excel, and a
   column copied from Excel can be pasted into the first cell. Stock and cost are shown but never
   edited here: stock changes only through Stock in / Adjust, cost is the weighted average.
   Every change is kept in the Change log (product_changes, v10). */

const PS_COLS = [
  // [field in productPayload, heading, kind, width] — prices sit next to the name
  ["code", "Code", "text", 80],
  ["name", "Name", "text", 220],
  ["sale_price", "Sale price", "num", 80],
  ["trade_price", "Trade price", "num", 80],
  ["company", "Company", "text", 110],
  ["unit", "Unit", "text", 55],
  ["low_alert", "Low alert", "num", 65],
  ["expiry_req", "Expiry", "bool", 50],
  ["active", "Active", "bool", 50],
  ["category", "Category", "text", 100],
  ["urdu_name", "Urdu name", "text", 120],
];
const PS_MAX_ROWS = 400; // more than this: type in the search box to narrow the list
let psEdits = {}; // product id → { field: new value }
let priceSheetSearch = "";
let psCompany = "";
let psOnlyChanged = false;

const psOrig = (p) => productPayload(p);
function psValue(p, f) {
  const e = psEdits[p.id];
  return e && f in e ? e[f] : psOrig(p)[f];
}
const psSame = (a, b, kind) =>
  kind === "num"
    ? (a === "" || a == null ? "" : +a) === (b === "" || b == null ? "" : +b)
    : kind === "bool"
      ? !!a === !!b
      : String(a ?? "").trim() === String(b ?? "").trim();
function psSet(id, f, val) {
  const p = prod(id);
  const kind = PS_COLS.find((c) => c[0] === f)[2];
  psEdits[id] = psEdits[id] || {};
  if (psSame(val, psOrig(p)[f], kind)) delete psEdits[id][f];
  else psEdits[id][f] = val;
  if (!Object.keys(psEdits[id]).length) delete psEdits[id];
  psCount();
}
const psChangedIds = () => Object.keys(psEdits).map(Number);
function psCount() {
  const n = psChangedIds().length;
  const b = document.getElementById("psBar");
  if (!b) return;
  b.hidden = !n;
  document.getElementById("psN").textContent = `${n} product${n === 1 ? "" : "s"} changed`;
}
function psRows() {
  const q = priceSheetSearch.toLowerCase();
  return bizRows(appData.products)
    .filter((p) => !psCompany || (p.company || "") === psCompany)
    .filter((p) => !psOnlyChanged || psEdits[p.id])
    .filter(
      (p) =>
        !q ||
        `${p.code} ${p.name} ${p.company || ""} ${p.category || ""}`.toLowerCase().includes(q),
    );
}

function priceSheet(v) {
  const companies = [...new Set(bizRows(appData.products).map((p) => p.company || ""))]
    .filter(Boolean)
    .sort();
  v.appendChild(
    makeElement(`<div class="card">
        <div class="sb">
          <h3>Price sheet — ${escapeHtml(bizName(bizF))}</h3>
          <div class="flex"><button class="btn sm sec" onclick="dlTemplate()">${icon("download")} Same sheet in Excel</button></div>
        </div>
        <div class="hint">Change any white cell and press Enter. Changed cells turn yellow; nothing is saved until you press <b>Save changes</b>. Enter or ↓ moves down, ↑ moves up. You can paste a column copied from Excel into the first cell. Stock and cost are read-only here (stock changes through Stock in / Adjust; cost is the average of what you paid). Every change is kept in the <b>Change log</b>.</div>
        <div class="row" style="margin:8px 0;align-items:flex-end">
          <div class="fld"><label>Search</label><input id="psQ" placeholder="code, name, company…" value="${escapeHtml(priceSheetSearch)}"></div>
          <div class="fld sm"><label>Company</label><select id="psCo"><option value="">All companies</option>${companies.map((c) => `<option ${c === psCompany ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}</select></div>
          <label style="font-size:12px;display:flex;gap:6px;align-items:center;margin-bottom:6px"><input type="checkbox" id="psOnly" ${psOnlyChanged ? "checked" : ""} class="u-w-auto"> Only changed</label>
        </div>
        <div class="psbar" id="psBar" hidden><span id="psN"></span><span class="sp"></span><button class="btn sm sec" onclick="psUndo()">Undo all</button><button class="btn sm" onclick="psSave()">${icon("check-lg")} Save changes</button></div>
        <div class="tablewrap pswrap" id="psGrid"></div>
      </div>`),
  );
  const redraw = () => psDraw();
  document.getElementById("psQ").oninput = (e) => {
    priceSheetSearch = e.target.value;
    redraw();
  };
  document.getElementById("psCo").onchange = (e) => {
    psCompany = e.target.value;
    redraw();
  };
  document.getElementById("psOnly").onchange = (e) => {
    psOnlyChanged = e.target.checked;
    redraw();
  };
  psDraw();
  psCount();
}

function psDraw() {
  const box = document.getElementById("psGrid");
  if (!box) return;
  const all = psRows();
  const rows = all.slice(0, PS_MAX_ROWS);
  const cell = (p, [f, , kind, w], r, c) => {
    const val = psValue(p, f);
    const changed = psEdits[p.id] && f in psEdits[p.id];
    const at = `data-r="${r}" data-c="${c}" data-id="${p.id}" data-f="${f}"`;
    if (kind === "bool")
      return `<td class="${changed ? "chg" : ""}" style="text-align:center"><input type="checkbox" ${at} ${val ? "checked" : ""} class="u-w-auto"></td>`;
    return `<td class="${changed ? "chg" : ""}"><input ${at} class="${kind === "num" ? "n" : ""}" value="${escapeHtml(val ?? "")}" style="width:${w}px"></td>`;
  };
  const margin = (p) => {
    const price = +psValue(p, "sale_price") || 0;
    if (!(p.avgCost > 0) || !price) return "—";
    const m = ((price - p.avgCost) / p.avgCost) * 100;
    return `<span class="${price < p.avgCost ? "neg" : ""}">${m.toFixed(0)}%</span>`;
  };
  box.innerHTML = `<table class="pstable">
      <thead><tr>${PS_COLS.map((c) => `<th${c[2] === "num" ? ' class="n"' : ""}>${c[1]}</th>`).join("")}<th>Bus.</th><th class="n">Stock</th><th class="n">Cost</th><th class="n">Margin</th></tr></thead>
      <tbody>${rows
        .map(
          (p, r) =>
            `<tr${psValue(p, "active") ? "" : ' class="muted"'}>${PS_COLS.map((c, ci) => cell(p, c, r, ci)).join("")}<td class="muted">${p.business === "khosa_traders" ? "KT" : "PM"}</td><td class="n ro">${p.isService ? "—" : formatQty(p.qty)}</td><td class="n ro">${formatNumber(p.avgCost)}</td><td class="n ro" id="psM${p.id}">${margin(p)}</td></tr>`,
        )
        .join("")}</tbody></table>
    <div class="muted u-fs12 u-mt6">${all.length > rows.length ? `Showing ${rows.length} of ${all.length} products — type in Search or pick a company to see the rest.` : `${all.length} product(s).`}</div>`;
  box.oninput = (e) => {
    const t = e.target;
    if (!t.dataset.f) return;
    const val = t.type === "checkbox" ? t.checked : t.value;
    psSet(+t.dataset.id, t.dataset.f, val);
    t.closest("td").classList.toggle(
      "chg",
      !!(psEdits[t.dataset.id] && t.dataset.f in psEdits[t.dataset.id]),
    );
    if (t.dataset.f === "sale_price") {
      const m = document.getElementById("psM" + t.dataset.id);
      if (m) m.innerHTML = margin(prod(+t.dataset.id));
    }
  };
  box.onchange = box.oninput;
  box.onkeydown = (e) => {
    const t = e.target;
    if (!t.dataset.r) return;
    const step = e.key === "Enter" || e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = box.querySelector(`[data-r="${+t.dataset.r + step}"][data-c="${t.dataset.c}"]`);
    if (next) {
      next.focus();
      if (next.select) next.select();
    }
  };
  // Paste from Excel: rows go down the column, tab-separated values go across.
  box.onpaste = (e) => {
    const t = e.target;
    if (!t.dataset.r) return;
    const text = (e.clipboardData || window.clipboardData).getData("text");
    if (!/[\t\n]/.test(text.trim())) return;
    e.preventDefault();
    const lines = text.replace(/\r/g, "").replace(/\n$/, "").split("\n");
    lines.forEach((line, i) =>
      line.split("\t").forEach((val, j) => {
        const inp = box.querySelector(
          `[data-r="${+t.dataset.r + i}"][data-c="${+t.dataset.c + j}"]`,
        );
        if (!inp) return;
        if (inp.type === "checkbox") inp.checked = /^(y|yes|true|1)$/i.test(val.trim());
        else inp.value = val.trim();
        inp.dispatchEvent(new Event("input", { bubbles: true }));
      }),
    );
    toast(`Pasted ${lines.length} row(s) — check the yellow cells, then Save changes`);
  };
}

function psUndo() {
  psEdits = {};
  psDraw();
  psCount();
}

async function psSave() {
  const ids = psChangedIds();
  if (!ids.length) return;
  for (const id of ids) {
    const e = psEdits[id];
    const p = prod(id);
    for (const f of ["sale_price", "trade_price", "low_alert"])
      if (f in e && String(e[f]).trim() !== "" && !(+e[f] >= 0)) {
        toast(`⚠ ${p.code} ${p.name}: ${f.replace("_", " ")} must be a number`, 4000);
        return;
      }
    for (const f of ["code", "name"])
      if (f in e && !String(e[f]).trim()) {
        toast(`⚠ ${p.code}: ${f} cannot be blank`, 4000);
        return;
      }
  }
  const prices = ids.filter((id) => "sale_price" in psEdits[id] || "trade_price" in psEdits[id]);
  const lines = ids
    .slice(0, 8)
    .map((id) => {
      const p = prod(id),
        e = psEdits[id];
      const bits = Object.keys(e).map((f) => {
        const label = PS_COLS.find((c) => c[0] === f)[1];
        const old = psOrig(p)[f];
        return `${label}: ${typeof old === "boolean" || PS_COLS.find((c) => c[0] === f)[2] === "bool" ? (old ? "yes" : "no") : (old ?? "")} → ${typeof e[f] === "boolean" ? (e[f] ? "yes" : "no") : e[f]}`;
      });
      return `• ${p.code} ${p.name} — ${bits.join(", ")}`;
    })
    .join("\n");
  const ok = await askConfirm(
    `Save changes to ${ids.length} product(s)${prices.length ? ` (${prices.length} with a new price)` : ""}?\n\n${lines}${ids.length > 8 ? `\n…and ${ids.length - 8} more` : ""}\n\nThe database is backed up first. New prices apply to bills from now on; bills already saved keep their price.`,
    { title: "Save the price sheet", ok: "Save changes", cancel: "Go back" },
  );
  if (!ok) return;
  const list = ids.map((id) => {
    const p = prod(id),
      e = psEdits[id];
    return productPayload(p, e);
  });
  const r = await call("saveProductSheet", list);
  if (!r) return;
  psEdits = {};
  await refresh();
  render();
  toast(`✓ Saved ${r.saved} product(s)`);
}

/* ---- Change log ---- */
async function productLog(v) {
  const box = makeElement(
    `<div class="card"><h3>Product changes</h3><div class="muted">Loading…</div></div>`,
  );
  v.appendChild(box);
  const rows = (await call("productChanges", { limit: 1000 })) || [];
  const mine = rows.filter((r) => {
    const p = prod(r.product_id);
    return !p || inBiz(p);
  });
  const label = (f) =>
    f === "sell_by_weight" ? "Sold by weight" : (PS_COLS.find((c) => c[0] === f) || [f, f])[1];
  const fmt = (f, x) =>
    x == null
      ? '<span class="muted">blank</span>'
      : ["sell_by_weight", "expiry_req", "active"].includes(f)
        ? +x
          ? "yes"
          : "no"
        : escapeHtml(x);
  box.innerHTML = `<div class="sb"><h3>Product changes — ${escapeHtml(bizName(bizF))} (${mine.length})</h3><button class="btn sm sec" onclick="psLogXls()">${icon("file-earmark-spreadsheet")} Excel</button></div>
    <div class="hint">Every change made to a product in the form, the price sheet or an Excel import, newest first. This list cannot be edited.</div>
    ${
      mine.length
        ? `<div class="tablewrap"><table><thead><tr><th>When</th><th>Product</th><th>What</th><th>Was</th><th>Now</th><th>By</th><th>From</th></tr></thead><tbody>${mine
            .map(
              (r) =>
                `<tr><td class="u-nowrap">${escapeHtml(formatDate(r.changed_at))} ${escapeHtml(r.changed_at.slice(11, 16))}</td><td>${escapeHtml(r.code)} ${escapeHtml(r.name)}</td><td>${escapeHtml(label(r.field))}</td><td>${fmt(r.field, r.old_value)}</td><td class="b">${fmt(r.field, r.new_value)}</td><td>${escapeHtml(r.user || "")}</td><td class="muted">${escapeHtml(r.source === "sheet" ? "price sheet" : r.source === "import" ? "Excel import" : "product form")}</td></tr>`,
            )
            .join("")}</tbody></table></div>`
        : '<div class="empty">No changes yet.</div>'
    }`;
  window.psLogRows = mine;
}
function psLogXls() {
  const rows = window.psLogRows || [];
  xlsxDownload("Product_changes", [
    ["When", "Code", "Product", "What", "Was", "Now", "By", "From"],
    ...rows.map((r) => [
      formatDate(r.changed_at) + " " + r.changed_at.slice(11, 16),
      r.code,
      r.name,
      (PS_COLS.find((c) => c[0] === r.field) || [r.field, r.field])[1],
      r.old_value ?? "",
      r.new_value ?? "",
      r.user || "",
      r.source,
    ]),
  ]);
}
