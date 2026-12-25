"use strict";
/* Owner side: Settings (shop, this PC, books, Retail Plus, closing, backups, updates).
   Sending and bringing in branch files is on the All branches page (owner-branches.js). */

/* ---- SETTINGS ---- */
// Settings in four tabs: the shop's lists, this PC, the books, and data brought in from elsewhere.
let sTab = "shop";
const SETTINGS_TABS = [
  ["shop", "Shop"],
  ["pc", "This PC"],
  ["books", "Books"],
  ["data", "Retail Plus history"],
];
ownerPages.Settings = (v) => {
  // the online head office keeps no books: only its online sync and backups are set here
  const tabs = headOffice() ? [["pc", "Online server"]] : SETTINGS_TABS;
  if (!tabs.some((t) => t[0] === sTab)) sTab = tabs[0][0];
  v.appendChild(
    makeElement(
      `<div class="seg groups u-mb10">${tabs.map(([k, n]) => `<button class="${k === sTab ? "on" : ""}" onclick="sTab='${k}';render()">${n}</button>`).join("")}</div>`,
    ),
  );
  const st = appData.settings,
    seq = renderSeq;
  const later = (...cards) =>
    Promise.all(cards).then((list) => {
      if (seq === renderSeq) list.forEach((c) => v.appendChild(c));
    });
  if (sTab === "shop") {
    v.appendChild(
      makeElement(`<div class="card">
          <h3>Prices, stock alerts and owner PIN</h3>
          <div class="row">
            <div class="fld xs"><label>Sales markup %</label><input id="smk" type="number" value="${st.retailMarkup || 0}"></div>
            <div class="fld xs"${isKT() ? " hidden" : ""}><label>OPD markup %</label><input id="smk2" type="number" value="${st.opdMarkup || 0}"></div>
            <div class="fld xs"${isKT() ? " hidden" : ""}><label for="smk3">Shower markup %</label><input id="smk3" type="number" min="0" max="100" value="${st.showerMarkup}"></div>
            <div class="fld xs"><label>Low-stock level</label><input id="slo" type="number" value="${st.lowStock || 0}"></div>
            <div class="fld xs u-self-end"><button class="btn" onclick="saveBiz()">Save</button>
            </div>
      <span class="u-flex1"></span>
            <div class="fld sm"><label>New owner PIN</label><input id="spin" type="password" inputmode="numeric" placeholder="4–8 digits"></div>
            <div class="fld xs u-self-end"><button class="btn sec" onclick="changePin()">Change PIN</button>
            </div>
          </div>
          <p class="muted u-fs12 u-m-6-0-0 help">Sales markup sets the suggested sale price when you add stock.${isKT() ? "" : " OPD markup is the target margin on OPD medicines. Shower markup is the share of a shower's price that counts as its profit (products of type Shower)."}</p>
        </div>`),
    );
    v.appendChild(controlsCard());
    v.appendChild(rulesCard());
    if (!isKT()) {
      v.appendChild(listEditor("Doctors", "doctors"));
      v.appendChild(svcEditor());
    }
    v.appendChild(listEditor("Expense categories", "expenseCats"));
    v.appendChild(
      listEditor("Fixed heads (Rent/Salaries/Electricity — split in monthly report)", "fixedCats"),
    );
    const rc = st.receipt;
    v.appendChild(
      makeElement(`<div class="card">
          <h3>Receipts</h3>
          <div class="row">
            <div class="fld"><label>Header lines (address, phone…)</label><textarea id="rch" rows="3">${escapeHtml(rc.header)}</textarea>
            </div>
            <div class="fld"><label>Footer</label><textarea id="rcf" rows="3">${escapeHtml(rc.footer)}</textarea>
            </div>
          </div>
          <div class="row u-mt6"><label class="flex" style="font-size:13px"><input type="checkbox" id="rca" ${rc.autoPrint ? "checked" : ""} class="u-w-auto"> Print a receipt automatically after each sale / OPD / return</label>&nbsp;&nbsp;<label class="flex" style="font-size:13px"><input type="checkbox" id="rcs" ${rc.silent ? "checked" : ""} class="u-w-auto"> Print straight to the default printer (no dialog)</label><span class="u-flex1"></span><button class="btn" onclick="saveReceipt()">Save</button>
          </div>
          <p class="muted u-fs12 u-m-6-0-0 help">Receipts never show cost or profit. Staff can see and reprint any bill with the Receipt button in the saved list.</p>
        </div>`),
    );
    v.appendChild(messagesCard());
  } else if (sTab === "pc") {
    if (headOffice()) later(syncCard(), backupCard());
    else later(branchesCard(), syncCard(), backupCard(), updateCard());
  } else if (sTab === "books") {
    v.appendChild(openingsCard());
    later(closingCard());
  } else {
    v.appendChild(historyCard());
    const box = makeElement('<div id="rb"></div>');
    v.appendChild(box);
    reportPages.history(box);
  }
};
// Counter controls: what the counter must explain. Checked again when the entry is saved.
function controlsCard() {
  const c = appData.settings.controls || {};
  const box = (id, on, text) =>
    `<label class="flex" style="font-size:13px;margin:3px 0"><input type="checkbox" id="${id}" ${on ? "checked" : ""} class="u-w-auto"> ${text}</label>`;
  return makeElement(`<div class="card">
      <h3>Counter controls</h3>
      ${box("ctlPrice", c.priceReason, "A price different from the list price needs a reason")}
      <div class="flex" style="font-size:13px;margin:3px 0">A discount above <input id="ctlDisc" type="number" min="0" max="100" value="${c.discountPct ?? 10}" style="width:64px;margin:0 6px"> % of the bill needs a reason</div>
      ${box("ctlExp", c.expenseNote, "Every expense needs a note (a “Miscellaneous” expense always does)")}
      ${box("ctlToday", c.counterTodayOnly, "The counter can reverse only today's entries (older ones need the owner and show in that day's report)")}
      ${box("ctlCash", c.cashNeverNegative !== false, "Never pay out more cash than the drawer holds (cash cannot go below zero)")}
      <div class="sb u-mt6"><span class="muted u-fs12 help">Stock transfers are reversed by the owner only. Every changed price appears in the owner report's red flags.</span><button class="btn" onclick="saveControls()">Save</button></div>
    </div>`);
}
async function saveControls() {
  const g = (x) => document.getElementById(x);
  if (
    await call("saveUi", {
      controls: {
        priceReason: g("ctlPrice").checked,
        discountPct: +g("ctlDisc").value,
        expenseNote: g("ctlExp").checked,
        counterTodayOnly: g("ctlToday").checked,
        cashNeverNegative: g("ctlCash").checked,
      },
    })
  ) {
    toast("✓ Saved");
    await refresh();
    render();
  }
}
async function saveBiz() {
  const showerPct = +document.getElementById("smk3").value || 0;
  if (showerPct < 0 || showerPct > 100) return toast("⚠ Shower markup must be from 0 to 100", 3000);
  if (
    await call("saveUi", {
      retailMarkup: +document.getElementById("smk").value || 0,
      opdMarkup: +document.getElementById("smk2").value || 0,
      showerMarkup: showerPct,
      lowStock: +document.getElementById("slo").value || 0,
    })
  ) {
    toast("✓ Saved");
    await refresh();
    render();
  }
}
async function saveReceipt() {
  const g = (x) => document.getElementById(x);
  if (
    await call("saveUi", {
      receiptHeader: g("rch").value,
      receiptFooter: g("rcf").value,
      autoPrint: g("rca").checked,
      silentPrint: g("rcs").checked,
    })
  ) {
    toast("✓ Saved");
    await refresh();
    render();
  }
}
async function changePin() {
  const p = document.getElementById("spin").value.trim();
  if (await call("setPin", p)) {
    toast("✓ PIN changed");
    document.getElementById("spin").value = "";
  }
}
function openingsCard() {
  const list = bizRows(appData.openings).slice().reverse();
  const label = (o) =>
    o.kind === "cash"
      ? `Opening ${o.mop}`
      : o.kind === "stock"
        ? `Opening stock: ${prod(o.productId)?.name || ""} × ${formatQty(o.qty)}`
        : `Opening balance: ${party(o.partyId)?.name || ""} (${o.side === "ap" ? "we owe" : "owes us"})`;
  // Opening capital per business = cash + stock + receivables − payables (reversals net out).
  const sum = {};
  for (const o of appData.openings) {
    const t = (sum[o.business] = sum[o.business] || { cash: 0, stock: 0, ar: 0, ap: 0 });
    if (o.kind === "cash") t.cash += o.amount;
    else if (o.kind === "stock") t.stock += o.amount;
    else t[o.side === "ap" ? "ap" : "ar"] += o.amount;
  }
  const cut = appData.meta.cutoff;
  const steps = `<ol style="margin:6px 0 10px 18px;padding:0;font-size:12px;line-height:1.7">
    <li>Set the <b>cut-off date</b> (e.g. the last day of the month you count stock).</li>
    <li>Post <b>cash and wallet</b> balances below, per business.</li>
    <li><b>Products → Upload Excel</b> with counted opening stock and cost.</li>
    <li><b>Parties → Upload Excel</b> with customer and supplier balances.</li>
    <li>Check the totals below against the last Retail Plus reports, then go live.</li></ol>`;
  return makeElement(`<div class="card">
      <h3>Opening balances (cut-off)</h3>${steps}
      <div class="row">
        <div class="fld sm"><label>Cut-off date</label><input id="cutd" type="date" value="${cut || ""}"></div>
        <div class="fld xs u-self-end"><button class="btn sec" onclick="saveCutoff()">Set</button>
        </div>
        <div class="fld" style="align-self:center">${cut ? `<span class="chip ok">Openings dated ${escapeHtml(cut)}</span>` : '<span class="chip warn">Not set — openings are blocked until it is</span>'}</div>
      </div>
      <div class="tablewrap u-mt8">
        <table>
          <thead>
            <tr><th>Business</th><th class="n">Cash & wallets</th><th class="n">Stock</th><th class="n">Receivables</th><th class="n">Payables</th><th class="n">Opening capital</th>
            </tr>
          </thead>
          <tbody>${Object.keys(appData.meta.businessNames)
            .map((b) => {
              const t = sum[b] || { cash: 0, stock: 0, ar: 0, ap: 0 };
              return `<tr><td>${escapeHtml(bizName(b))}</td><td class="n">${formatNumber(t.cash)}</td><td class="n">${formatNumber(t.stock)}</td><td class="n">${formatNumber(t.ar)}</td><td class="n">${formatNumber(t.ap)}</td><td class="n b">${formatNumber(t.cash + t.stock + t.ar - t.ap)}</td>
        </tr>`;
            })
            .join("")}</tbody>
        </table>
      </div>
      <div class="row u-mt8">
        <div class="fld"><label>Business</label>${bizSelect("obz", bizF || "pets_medic")}
        </div>
        <div class="fld sm"><label>Method</label>${modeSelect("omo")}
        </div>
        <div class="fld sm"><label>Amount</label><input id="oam" type="number"></div>
        <div class="fld xs u-self-end"><button class="btn" onclick="saveOpeningCash()">Post cash</button>
        </div>
      </div>
  ${
    list.length
      ? `<div class="tablewrap" style="margin-top:8px;max-height:30vh">
      <table>
        <tbody>${list
          .map(
            (
              o,
            ) => `<tr${revStyle(o)}><td>${formatDate(o.date)}</td><td>${escapeHtml(label(o))} <span class="muted">${escapeHtml(bizName(o.business))}</span>${o.isReversal ? " — " + escapeHtml(o.note) : ""}</td><td class="n">${formatNumber(o.amount)}</td><td>${revCell("opening_entries", o, "opening entry")}</td>
    </tr>`,
          )
          .join("")}</tbody>
      </table>
    </div>`
      : ""
  }
      <p class="muted u-fs11 u-m-6-0-0 help">Each opening posts against opening capital. A wrong one is reversed (red), never edited.</p>
    </div>`);
}
async function saveCutoff() {
  const d = document.getElementById("cutd").value;
  if (await call("setCutoff", d)) {
    toast("✓ Cut-off date set");
    await refresh();
    render();
  }
}
async function saveOpeningCash() {
  const amount = +document.getElementById("oam").value || 0;
  if (amount <= 0) {
    toast("Enter amount");
    return;
  }
  if (
    await call("post", "opening", {
      kind: "cash",
      business: document.getElementById("obz").value,
      payment_method: document.getElementById("omo").value,
      amount,
    })
  ) {
    toast("✓ Opening posted");
    await refresh();
    render();
  }
}
function listEditor(title, key) {
  return makeElement(
    `<div class="card">
        <h3>${title}</h3>${(appData.settings[key] || []).map((x, i) => `<span class="chip" style="margin:2px;padding:4px 9px">${escapeHtml(x)} <button class="link del" onclick="delListItem('${key}',${i})">${icon("x-lg")}</button></span>`).join("")}
        <div class="row u-mt6">
          <div class="fld"><input id="la_${key}" placeholder="Add…" onkeydown="if(event.key==='Enter')addListItem('${key}')"></div>
          <div class="fld xs"><button class="btn sm" onclick="addListItem('${key}')">Add</button>
          </div>
        </div>
      </div>`,
  );
}
async function saveList(key, list) {
  if (await call("saveUi", { [key]: list })) {
    await refresh();
    render();
  }
}
function addListItem(key) {
  const v = document.getElementById("la_" + key).value.trim();
  if (!v) return;
  saveList(key, [...(appData.settings[key] || []), v]);
}
function delListItem(key, i) {
  const l = [...appData.settings[key]];
  l.splice(i, 1);
  saveList(key, l);
}
function svcEditor() {
  return makeElement(
    `<div class="card">
        <h3>Services & fees</h3>
        <table>
          <tbody>${appData.settings.services
            .map(
              (
                s,
                i,
              ) => `<tr><td>${escapeHtml(s.name)}</td><td class="n"><input type="number" value="${s.fee}" style="width:84px;text-align:right" onchange="setSvcFee(${i},this.value)"></td><td style="width:26px"><button class="link del" onclick="delSvc(${i})">${icon("x-lg")}</button></td>
      </tr>`,
            )
            .join("")}</tbody>
        </table>
        <div class="row u-mt6">
          <div class="fld"><input id="svn" placeholder="Service…"></div>
          <div class="fld sm"><input id="svf" type="number" placeholder="Fee"></div>
          <div class="fld xs"><button class="btn sm" onclick="addSvc()">Add</button>
          </div>
        </div>
      </div>`,
  );
}
function setSvcFee(i, v) {
  const l = appData.settings.services.map((s) => ({ ...s }));
  l[i].fee = +v || 0;
  saveList("services", l);
}
function delSvc(i) {
  const l = [...appData.settings.services];
  l.splice(i, 1);
  saveList("services", l);
}
function addSvc() {
  const n = document.getElementById("svn").value.trim();
  if (!n) return;
  saveList("services", [
    ...appData.settings.services,
    { name: n, fee: +document.getElementById("svf").value || 0 },
  ]);
}

/* ---- io ---- */
async function backup() {
  const f = await call("backup");
  if (f && f !== true) toast("✓ Backup saved: " + f.split(/[\\/]/).pop(), 4000);
}
/* ---- Settings: Retail Plus history ---- */
// Retail Plus keeps everything in SQL Server (database Retail_Plus on RPSERVER), not in files.
// The export script on that PC writes one CSV per table; this card reads that folder into a
// separate read-only file. The books are never touched by it.
function historyCard() {
  const h = appData.meta.history;
  const info = h
    ? `<table class="u-m-6-0">
        <tbody>
          <tr><td>Exported from</td><td>${escapeHtml(h.server || "?")} on ${escapeHtml(h.exportedAt || "?")}</td>
          </tr>
          <tr><td>Brought in</td><td>${escapeHtml(h.importedAt || "")}</td>
          </tr>
          <tr><td>Tables / rows</td><td>${formatNumber(h.tables)} / ${formatNumber(h.rows)}</td>
          </tr>
          <tr><td>Bills from</td><td>${escapeHtml(h.firstSale || "?")} to ${escapeHtml(h.lastSale || "?")}</td>
          </tr>
        </tbody>
      </table>
      ${(h.warnings || []).length ? `<div class="muted u-fs11">${h.warnings.map(escapeHtml).join("<br>")}</div>` : ""}`
    : `<p class="muted u-fs12">Nothing brought in yet.</p>`;
  return makeElement(`<div class="card">
      <h3>Retail Plus history</h3>
      <p class="help" style="font-size:12px;margin:4px 0 8px">On the PC where Retail Plus works, press <b>Read from Retail Plus</b>: the app finds the Retail Plus database, backs it up and reads every table. On any other PC, bring an export folder on USB (made with <b>Export Retail Plus data.cmd</b>) and press <b>Bring in from a folder</b>.</p>
    ${info}
      <div class="flex"><button class="btn" onclick="rpRead()">${icon("plug")} Read from Retail Plus${h ? " again" : ""}</button><button class="btn sec" onclick="historyImport()">${icon("folder2-open")} Bring in from a folder</button>
      </div>
      <p class="muted u-fs11 u-m-6-0-0 help">Read-only, shown below and in Sales → Insights &amp; forecast → Month by month. The previous copy is kept as a backup.</p>
    </div>`);
}
// Reads Retail Plus on this PC. The SQL login (if the server asks for one) is typed by the owner,
// used for this one read and never saved.
async function rpRead(login) {
  if (!login)
    openModal(`<h3>Read from Retail Plus</h3>
      <div class="hint">Keep Retail Plus closed or idle. Its database is backed up first (a copy-only backup that does not disturb Retail Plus), then every table is read. Nothing in Retail Plus is changed.</div>
    <pre id="rplog" style="max-height:260px;overflow:auto;font-size:11px;background:var(--bg2,#f4f4f4);padding:8px;border-radius:6px;white-space:pre-wrap">Starting…</pre>
      <div class="sb u-mt10"><span class="muted u-fs12" id="rpst">Working — this can take a few minutes.</span><button class="btn sec" id="rpclose" onclick="closeModal()" disabled>Close</button>
      </div>`);
  else {
    document.getElementById("rplog").textContent += "\nTrying the SQL login…";
  }
  const logBox = () => document.getElementById("rplog");
  window.db.onRetailPlusProgress((line) => {
    const b = logBox();
    if (b) {
      b.textContent += "\n" + line;
      b.scrollTop = b.scrollHeight;
    }
  });
  const r = await window.db.retailPlusRead(login || {});
  const st = document.getElementById("rpst"),
    cl = document.getElementById("rpclose");
  if (cl) cl.disabled = false;
  if (!r.ok) {
    if (st) st.innerHTML = '<span class="neg">Stopped: ' + escapeHtml(r.error) + "</span>";
    return;
  }
  if (r.data.needsLogin || r.data.loginRefused) {
    if (st)
      st.innerHTML = r.data.loginRefused
        ? '<span class="neg">That user name or password was refused. Try again.</span>'
        : "The server <b>" +
          escapeHtml(r.data.needsLogin) +
          "</b> wants the SQL login that Retail Plus uses.";
    const b = logBox();
    if (b && !document.getElementById("rpu"))
      b.insertAdjacentHTML(
        "afterend",
        `<div class="row u-mt8">
            <div class="fld sm"><label>SQL user</label><input id="rpu" value="sa"></div>
            <div class="fld sm"><label>Password</label><input id="rpp" type="password" autocomplete="off"></div>
            <div class="fld xs u-self-end"><button class="btn" onclick="rpLogin()">Connect</button>
            </div>
          </div>
          <p class="muted u-fs11">Used for this read only. It is not saved anywhere.</p>`,
      );
    setTimeout(() => document.getElementById("rpp")?.focus(), 50);
    return;
  }
  const i = r.data.info;
  if (st)
    st.innerHTML = `<span class="pos">${icon("check-lg")} ${formatNumber(i.tables)} tables, ${formatNumber(i.rows)} rows brought in.</span>`;
  await refresh();
  render();
  openModal(
    `<h3>${icon("check-lg")} Retail Plus history brought in</h3>
      <p>${formatNumber(i.tables)} tables, ${formatNumber(i.rows)} rows. Bills from ${escapeHtml(i.firstSale || "?")} to ${escapeHtml(i.lastSale || "?")}.</p>
      <p class="muted u-fs12">See Reports → Retail Plus history and Sales → Insights &amp; forecast → Month by month.</p>
      <div class="sb u-mt10"><span></span><button class="btn" onclick="closeModal()">OK</button>
      </div>`,
  );
}
function rpLogin() {
  const user = document.getElementById("rpu").value.trim(),
    password = document.getElementById("rpp").value;
  if (!user || !password) {
    toast("Type the user and password");
    return;
  }
  document.getElementById("rpp").value = "";
  document.getElementById("rpclose").disabled = true;
  rpRead({ user, password });
}
async function historyImport() {
  toast("Reading the export folder… this can take a minute", 4000);
  const info = await call("historyImport");
  if (!info || info === true) return; // no folder chosen
  toast(`✓ ${formatNumber(info.tables)} tables, ${formatNumber(info.rows)} rows brought in`, 5000);
  await refresh();
  render();
}

/* ---- Settings: closing days and months ---- */
// Closing a month locks it for everyone; the owner can reopen it to correct something.
const closedMonthSet = () => new Set(appData.meta.closed.months);
const activeDaysIn = (m) =>
  new Set(
    [
      ...appData.sales,
      ...appData.opd,
      ...appData.expenses,
      ...appData.payments,
      ...appData.vouchers,
      ...appData.purchases,
      ...appData.adjustments,
      ...appData.transfers,
      ...(appData.advances || []),
    ]
      .filter((x) => x.date.startsWith(m))
      .map((x) => x.date),
  );
async function closingCard() {
  const h = await call("periods");
  if (!h) return makeElement("<div></div>");
  const startM = (appData.meta.cutoff || "0000-00").slice(0, 7);
  const months = [
    ...new Set([
      today().slice(0, 7),
      ...[1, 2, 3, 4, 5].map((n) => shiftMonth(today().slice(0, 7), -n)),
    ]),
  ].filter(
    (m) =>
      m === today().slice(0, 7) ||
      (m >= startM && (closedMonthSet().has(m) || activeDaysIn(m).size)),
  );
  const closed = new Set(appData.meta.closed.months),
    closedDays = new Set(appData.meta.closed.days);
  const rows = months
    .map((m) => {
      const days = [...activeDaysIn(m)],
        open = days.filter((d) => !closedDays.has(d) && d < today());
      const isCur = m === today().slice(0, 7);
      return `<tr><td>${escapeHtml(m)}</td><td>${closed.has(m) ? `<span class="chip">${icon("lock")} Closed</span>` : '<span class="chip ok">Open</span>'}</td>
      <td class="n">${days.length}</td><td>${open.length ? `<span class="chip warn">${open.length} day(s) not closed</span>` : days.length ? '<span class="muted">all closed</span>' : '<span class="muted">—</span>'}</td>
      <td>${closed.has(m) ? `<button class="link" onclick="reopenMonthModal('${m}')">reopen</button>` : isCur ? '<span class="muted">current month</span>' : `<button class="link" onclick="closeMonth('${m}', ${open.length})">close month</button>`}</td>
        </tr>`;
    })
    .join("");
  const events = [
    ...h.days.filter((e) => e.action === "reopen").map((e) => ({ ...e, what: "Day " + e.period })),
    ...h.months.map((e) => ({ ...e, what: "Month " + e.period })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 8);
  return makeElement(`<div class="card">
      <h3>Closing days and months</h3>
      <div class="hint help">The counter closes each day after counting the cash. Close a month once its figures are final: nothing can then be entered or reversed in it. To correct a mistake found later, reopen the month here.</div>
      <table>
        <thead>
          <tr><th>Month</th><th>Status</th><th class="n">Days with entries</th><th>Days</th><th></th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    ${
      events.length
        ? `<h3 style="margin:10px 0 4px;font-size:13px">Recent reopenings and month closes</h3>
      <table>
        <tbody>${events
          .map(
            (
              e,
            ) => `<tr><td>${escapeHtml(e.at)}</td><td>${escapeHtml(e.what)}</td><td>${e.action === "reopen" ? '<span class="chip warn">reopened</span>' : '<span class="chip">closed</span>'}</td><td>${escapeHtml(e.note)}</td><td class="muted">${escapeHtml(e.user)}</td>
      </tr>`,
          )
          .join("")}</tbody>
      </table>`
        : ""
    }
    </div>`);
}
async function closeMonth(m, openDays) {
  if (
    openDays &&
    !(await askConfirm(
      `${openDays} day(s) in ${m} were never closed at the counter. Close the month anyway?`,
    ))
  )
    return;
  if (!(await askConfirm(`Close ${m}? Nothing can be entered or reversed in it afterwards.`)))
    return;
  if (await call("closeMonth", m, "")) {
    toast(`✓ ${m} closed`);
    await refresh();
    render();
    if (await askConfirm(`${m} is closed. Save this branch's file for the owner now?`))
      sendBranchFile();
  }
}
function reopenMonthModal(m) {
  openModal(`<h3>Reopen ${escapeHtml(m)}</h3>
    <div class="hint">Only reopen a month to fix something that cannot be corrected in the current month. The reason is kept.</div>
    <div class="row">
      <div class="fld"><label>Reason (required)</label><input id="rmn"></div>
    </div>
    <div class="sb u-mt12"><span></span>
      <div class="flex"><button class="btn sec" onclick="closeModal()">Cancel</button><button class="btn" onclick="reopenMonth('${m}')">Reopen</button>
      </div>
    </div>`);
}
async function reopenMonth(m) {
  const note = document.getElementById("rmn").value.trim();
  if (!note) {
    toast("Reason required");
    return;
  }
  if (await call("reopenMonth", m, note)) {
    closeModal();
    toast(`${m} reopened`);
    await refresh();
    render();
  }
}

/* ---- Settings: backups ---- */
async function backupCard() {
  const b = await call("backupStatus");
  if (!b) return makeElement("<div></div>");
  const when = (iso) =>
    iso
      ? new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })
      : "never";
  const stale =
    b.secondFolder && (!b.secondLast || Date.now() - new Date(b.secondLast) > 7 * 864e5);
  return makeElement(`<div class="card">
      <h3>Backups</h3>
      <div class="hint help">Automatic: when the app opens each day (last 30 kept), every hour while it is open, and when it closes. Nothing for staff to remember.</div>
      <table>
        <tbody>
          <tr><td>Last backup</td><td>${escapeHtml(when(b.last?.at))}${b.last?.problem ? ` <span class="chip danger">${escapeHtml(b.last.problem)}</span>` : ""}</td>
          </tr>
          <tr><td>Backups on this PC</td><td>${formatNumber(b.count)} in <span class="muted">${escapeHtml(b.folder)}</span></td>
          </tr>
          <tr><td>Second copy</td><td>${b.secondFolder ? `${escapeHtml(b.secondFolder)} · last copied ${escapeHtml(when(b.secondLast))} ${stale ? '<span class="chip warn">over 7 days ago</span>' : ""}` : '<span class="chip warn">not set</span> <span class="muted u-fs11">a disk failure would lose everything</span>'}</td>
          </tr>
        </tbody>
      </table>
      <div class="flex" style="margin-top:6px;flex-wrap:wrap"><button class="btn sec" onclick="backup()">${icon("floppy")} Backup now</button><button class="btn sec" onclick="setBackupFolder()">${icon("device-hdd")} ${b.secondFolder ? "Change" : "Choose"} second folder (USB / other drive)</button>${b.secondFolder ? '<button class="btn sm sec" onclick="setBackupFolder(true)">Stop copying</button>' : ""}<button class="btn sec" id="restorebtn" onclick="restoreModal()">${icon("arrow-counterclockwise")} Restore a backup…</button>
      </div>
    </div>`);
}
async function setBackupFolder(clear) {
  const r = await call("setBackupFolder", !!clear);
  if (!r || (r === true && !clear)) return; // refused, or no folder chosen
  toast(clear ? "Second copy turned off" : "✓ Backups will also be copied to " + r, 3500);
  render();
}

/* ---- Settings: what this screen works as (owner, 2026-12-24): Khosa Traders or one clinic of The Pets
   Medic. Pick the place and press Lock; Change moves the screen to the place picked and
   keeps it locked (or unlocked) as it was (owner, 2026-12-25). Every button needs the owner code. A locked screen refuses every entry of another place. It is this screen's choice (src/db/screens.js), so nothing in the
   books changes and nobody else's screen does. Needs the permission admin.pcbranch. On a new PC with no
   entries the first choice also says which branch the PC is. ---- */
const placeText = (b) => (b.business === "pets_medic" ? `${b.name} (The Pets Medic)` : b.name);
async function branchesCard() {
  const r = await call("branchFiles");
  if (!r) return makeElement("<div></div>");
  const all = appData.meta.branches;
  const at = r.screen;
  const lock = r.lock;
  const now =
    all.find((b) => b.code === (lock || at).code) ||
    all.find((b) =>
      at.counter === "pets_medic" ? b.code === at.clinic : b.business === at.counter,
    );
  const choices = all
    .filter((b) => (!onlyBusiness() || b.business === onlyBusiness()) && seesBranch(b.code))
    .sort((a, b) => (a.business === b.business ? a.id - b.id : a.business < b.business ? -1 : 1));
  if (lock && !choices.includes(now)) choices.unshift(now); // locked to a place this login may not choose
  const allowed = can("admin.pcbranch");
  const may =
    allowed && (!lock || (seesBranch(now.code) && [now.business, ""].includes(onlyBusiness())));
  const named = (code) => all.find((b) => b.code === code)?.name || "not chosen";
  const change = (c) =>
    `${formatDate(c.at.slice(0, 10))} ${c.locked ? "locked to" : c.from === c.to ? "unlocked" : "changed to"} ${named(c.to)} (${c.by})`;
  const state = lock
    ? `Locked to <b>${escapeHtml(placeText(now))}</b>`
    : `Not locked. Works as <b>${now ? escapeHtml(placeText(now)) : "not chosen yet"}</b>`;
  return makeElement(`<div class="card">
      <h3>This screen works as</h3>
      <div class="brlock${lock ? " on" : ""}">${icon(lock ? "lock-fill" : "unlock")} ${state}</div>
      <div class="row">
        <div class="fld" style="max-width:260px"><label for="thisbr">Company or branch</label><select id="thisbr" ${may ? "" : "disabled"}>${now ? "" : '<option value="">Choose…</option>'}${choices.map((b) => `<option value="${escapeHtml(b.code)}" ${b === now ? "selected" : ""}>${escapeHtml(placeText(b))}</option>`).join("")}</select>
        </div>
        ${may ? `<div class="brbtns" data-now="${escapeHtml(now?.code || "")}" data-locked="${lock ? 1 : ""}" data-new="${r.locked ? "" : 1}"><button class="btn" id="thisbr-lock" onclick="changePlace('${lock ? "unlock" : "lock"}')">${icon(lock ? "unlock" : "lock-fill")} ${lock ? "Unlock" : "Lock"}</button><button class="btn sec" id="thisbr-change" onclick="changePlace('change')">${icon("arrow-left-right")} Change</button></div>` : ""}
      </div>
      ${allowed ? "" : `<div class="muted u-fs12 u-mt6" id="brno">Your role cannot change this. The admin can allow it in Users & roles.</div>`}
      <div class="help muted u-fs12 u-mt6">A locked screen makes entries only for the place it is locked to. Only this screen changes; saved entries stay with the branch they were made for.</div>
      ${r.screenLog.length ? `<div class="muted u-fs11 u-mt6" id="brlog">Last changes: ${escapeHtml(r.screenLog.map(change).join("; "))}</div>` : ""}
    </div>`);
}
/** what: 'lock' this screen to the place picked in the list, 'unlock' it (it stays where it is), or
 *  'change' to the place picked and keep the lock as it is. */
async function changePlace(what) {
  const card = document.querySelector(".brbtns").dataset;
  const lock = what === "lock" || (what === "change" && !!card.locked);
  const code = what === "unlock" ? card.now : document.getElementById("thisbr").value;
  const to = appData.meta.branches.find((b) => b.code === code);
  if (!to) return toast("Choose the company or branch first");
  if (what === "change" && code === card.now)
    return toast("Pick another company or branch in the list first");
  const word = { lock: "Lock", unlock: "Unlock", change: "Change" }[what];
  const title = {
    lock: `Lock this screen to ${placeText(to)}?`,
    unlock: `Unlock ${placeText(to)}?`,
    change: `Change this screen to ${placeText(to)}?`,
  }[what];
  const v = await askDialog(
    `<h3>${icon({ lock: "lock-fill", unlock: "unlock", change: "arrow-left-right" }[what])} ${escapeHtml(title)}</h3>
      ${lock ? `<p class="hint">Only ${escapeHtml(to.name)} entries can be made here after this.</p>` : ""}
      <label class="u-mt8" for="brPin">Owner code</label><input id="brPin" type="password" inputmode="numeric" autocomplete="off" maxlength="8">
      ${askButtons(word, "Cancel")}`,
    () => ({ pin: document.getElementById("brPin")?.value || "" }),
    "brPin",
  );
  if (!v) return render();
  if (!v.pin) return toast("Type the owner code");
  if (!(await call("setScreenPlace", to.code, v.pin, lock))) return render(); // wrong code: nothing changed
  // a new PC with no entries: the PC itself is this branch too (its bill numbers and branch files)
  if (card.new && what !== "unlock") await call("setThisBranch", to.id, {});
  if (what !== "unlock") {
    // a half-typed bill or visit belongs to the place it was started in
    for (const k of Object.keys(posDrafts)) delete posDrafts[k];
    bill = visit = saleReturnDraft = acOpen = trDraft = rcvDraft = null;
    scopeReset();
    if (authInfo?.required) sessionStorage.setItem("posBiz", to.business);
    bizF = to.business;
  }
  await refresh();
  render();
  toast(
    what === "unlock"
      ? "✓ Unlocked"
      : lock
        ? `✓ Locked to ${to.name}`
        : `✓ This screen now works as ${to.name}`,
  );
}

/* ---- Settings: update the app from a USB file ---- */
async function updateCard() {
  const v = await call("appVersion");
  // In a browser there is no installed app to swap: the server runs the files in its own folder.
  if (window.PM_WEB)
    return makeElement(`<div class="card">
      <h3>App version</h3>
      <div>This is version <b>${escapeHtml(v || "?")}</b>, opened in the browser. Updating from a USB file works only in the installed desktop app.</div>
    </div>`);
  return makeElement(`<div class="card">
      <h3>Update the app</h3>
      <div class="sb"><span>This PC runs version <b>${escapeHtml(v || "?")}</b></span><button class="btn sm" onclick="pickUpdate()">${icon("disc")} Choose update file…</button>
      </div>
      <p class="muted u-fs11 u-m-6-0-0">Bring the <b>.pmupdate</b> file on a USB stick. The database is backed up first, the app closes, updates itself and opens again. Your data is not touched; the old version is kept as app.asar.old.</p>
    </div>`);
}
async function pickUpdate() {
  const u = await call("pickUpdate");
  if (!u || u === true) return;
  const warn = u.older
    ? `<div class="hint u-danger">This file is OLDER (${escapeHtml(u.version)}) than this PC (${escapeHtml(u.current)}). Only go back if the owner was told to.</div>`
    : !u.newer
      ? `<div class="hint">Same version number as this PC (${escapeHtml(u.version)}). Use it only if this is a newer build of the same version.</div>`
      : "";
  openModal(`<h3>Update to version ${escapeHtml(u.version)}?</h3>
    <table>
      <tbody>
        <tr><td>This PC</td><td class="b">${escapeHtml(u.current)}</td>
        </tr>
        <tr><td>Update file</td><td class="b">${escapeHtml(u.version)}</td>
        </tr>
        <tr><td>File made</td><td>${escapeHtml(u.made)}</td>
        </tr>
        <tr><td>Size</td><td>${(u.size / 1048576).toFixed(1)} MB</td>
        </tr>
      </tbody>
    </table>${warn}
    <p class="muted u-fs12">The database is backed up, the app closes, and it opens again by itself in a few seconds.</p>
    <div class="sb u-mt12"><span></span>
      <div class="flex"><button class="btn sec" onclick="closeModal()">Cancel</button><button class="btn" onclick="applyUpdate()">Back up and update</button>
      </div>
    </div>`);
}
async function applyUpdate() {
  const r = await call("applyUpdate");
  if (!r) return;
  closeModal();
  toast(`✓ Backed up (${r.backup}). Updating to ${r.version} — the app will reopen…`, 8000);
}

/* ---- Account rules: the numbers behind the account alerts, evaluations and ABC classes ---- */
const RULE_FIELDS = [
  ["slowDays", "Buying less often after (days without a bill)"],
  ["deadDays", "Dormant / dead money after (days without a bill)"],
  ["noPayDays", "No-payment alert after (days without a payment)"],
  ["lateDays", "Late bill after (days unpaid)"],
  ["abcA", "Class A holds the first (% of the money)"],
  ["abcB", "Class B goes up to (% of the money)"],
];
function rulesCard() {
  const r = appData.settings.accountRules;
  return makeElement(`<div class="card" id="rulescard">
      <h3>Account rules</h3>
      <div class="hint help">These numbers decide the account alerts (Reminders bell, Account alerts), the active / slowing / dormant label in an evaluation, and the A B C classes in Accounts. They apply to both businesses. "Older than 90 days" stays at 90: it is the last column of the ageing table.</div>
      <div class="row">${RULE_FIELDS.map(([k, l]) => `<div class="fld sm"><label>${l}</label><input id="rule_${k}" type="number" min="1" value="${r[k]}"></div>`).join("")}</div>
      <div class="flex u-mt8"><button class="btn" onclick="saveRules()">Save rules</button><button class="btn sec" onclick="saveRules(true)">Back to the usual numbers</button></div>
    </div>`);
}
async function saveRules(reset) {
  const rules = {};
  if (!reset) for (const [k] of RULE_FIELDS) rules[k] = +document.getElementById("rule_" + k).value;
  if (!(await call("saveUi", { accountRules: reset ? null : rules }))) return;
  ktAlerts = null; // worked out again with the new numbers
  await refresh();
  render();
  toast("✓ Rules saved. A number outside the sensible range keeps its usual value.");
}

/* ---- Settings: put a backup back (src/db/restore.js) ---- */
let restoreList = [];
const restoreWhen = (iso) =>
  iso ? new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "—";
const restoreLast = (b) =>
  b.lastEntry
    ? formatDate(b.lastEntry.slice(0, 10)) + " " + b.lastEntry.slice(11, 16)
    : "no entries";
async function restoreModal() {
  const r = await call("backupList");
  if (!r || r === true) return;
  restoreList = r.list;
  const usable = (b) => b.ok && !b.otherBranch;
  const entries = (b) =>
    b.counts
      ? `${formatNumber(b.counts.sales)} sales · ${formatNumber(b.counts.payments)} payments · ${formatNumber(b.counts.parties)} accounts`
      : "";
  const row = (b, i) =>
    `<tr class="${usable(b) ? "agrow" : "muted"}" ${usable(b) ? `onclick="restorePick(${i})"` : ""}><td>${escapeHtml(restoreWhen(b.modified))}<div class="muted u-fs11">${escapeHtml(b.label || "")} · ${escapeHtml(b.where)}</div></td><td>${escapeHtml(restoreLast(b))}</td><td class="u-fs12">${entries(b)}</td><td>${!b.ok ? `<span class="chip danger">${escapeHtml(b.problem)}</span>` : b.otherBranch ? `<span class="chip warn">other branch (${escapeHtml(b.branch || "")})</span>` : '<button class="btn sm sec">Choose</button>'}</td></tr>`;
  const last = r.log[0];
  openModal(`<h3>${icon("arrow-counterclockwise")} Restore a backup</h3>
    <p class="hint">The books go back to how they were in that backup. Your books as they are now are saved first, so nothing is lost for good.</p>
    ${last ? `<p class="muted u-fs12">Last restore: ${escapeHtml(restoreWhen(last.at))}${last.name ? " · " + escapeHtml(last.name) : ""}${last.user ? " · by " + escapeHtml(last.user) : ""}${last.ok === false ? " · refused: " + escapeHtml(last.problem || "") : ""}</p>` : ""}
    <div class="tablewrap patable">
      <table id="rstlist">
        <thead>
          <tr><th>Backup made</th><th>Last entry in it</th><th>What is in it</th><th></th></tr>
        </thead>
        <tbody>${restoreList.map(row).join("") || '<tr><td colspan="4" class="empty">No backups yet.</td></tr>'}</tbody>
      </table>
    </div>
    <div class="sb u-mt10"><button class="btn sec" onclick="restorePickFile()">${icon("folder2-open")} A backup from a USB / other folder…</button><button class="btn sec" onclick="closeModal()">Close</button>
    </div>`);
  document.getElementById("modal").classList.add("wide");
}
async function restorePickFile() {
  const b = await call("pickBackupFile");
  if (!b || b === true) return;
  if (!b.ok) return toast("⚠ " + b.problem, 5000);
  if (b.otherBranch) return toast(`⚠ This backup is of another branch (${b.branch || ""})`, 5000);
  restoreList.push(b);
  restorePick(restoreList.length - 1);
}
async function restorePick(i) {
  const b = restoreList[i];
  if (!b || !b.ok || b.otherBranch) return;
  const reason = await askReason(
    `Put back the backup made ${restoreWhen(b.modified)}?\n\nLast entry in it: ${restoreLast(b)}.\nEvery entry made after that leaves the books (it stays in the safety copy saved now).\nThe app starts again: everyone working on it must save first.\n\nWhy is it put back?`,
    {
      title: "Restore this backup",
      ok: "Restore and start again",
      placeholder: "for example: PC crashed, books damaged",
    },
  );
  if (!reason) return;
  const r = await call("restoreBackup", b.file, { reason });
  if (!r || r === true) return;
  openModal(`<h3>${icon("arrow-counterclockwise")} Putting the backup back…</h3>
    <p>Your books as they were are saved as <b>${escapeHtml(r.safety)}</b>.</p>
    <p class="hint">The app is starting again. This takes a few seconds.</p>`);
  if (window.PM_WEB) waitForRestart();
}
// web version: wait until the server is back, then load the screens again
async function waitForRestart() {
  await new Promise((ok) => setTimeout(ok, 2500));
  for (let i = 0; i < 90; i++) {
    try {
      const res = await fetch("/web/health", { cache: "no-store" });
      if (res.ok) return location.reload();
    } catch {
      /* still starting */
    }
    await new Promise((ok) => setTimeout(ok, 1000));
  }
  toast("⚠ The app did not start again. Start it from the desktop icon.", 8000);
}
