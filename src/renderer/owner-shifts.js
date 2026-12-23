"use strict";
/* ===================== ADMIN: Human Resources (Branches & group → Human Resources) =====================
   Every counter account with what it did on one day; a click opens that person's shift in full.
   Who counted the money and closed the day is shown too. Figures: src/db/shifts.js. */

let shDay = "", // the day shown ("" = today)
  shBranch = "";
const shTime = (x) => (x.start ? `${x.start} – ${x.end}` : "");
const shSales = (x) => x.sales + x.opd;
const shOnline = (x) =>
  Object.entries(x.received || {}).reduce((a, [m, v]) => a + (m === "Cash" ? 0 : v), 0);
let shAccounts = []; // the cards on the page

/* The web accounts (Users & roles) give the name, login name and type as they are now, and the
   people who have not signed in at this branch yet. Without the right to see users, the books'
   own names and types are shown. */
async function shiftAccounts(rows, branch) {
  if (!window.PM_WEB || !can("users.view")) return rows;
  const r = await window.db.userAccess("list").catch(() => null);
  if (!r || !r.ok || !r.data?.users) return rows;
  const own = appData.meta.branches.find((b) => b.id === appData.meta.branchId);
  const list = rows.map((x) => ({ ...x }));
  for (const u of r.data.users) {
    const mine = list.find(
      (x) =>
        x.src === own?.code &&
        ((x.posKey && x.posKey === u.posKey) || (u.posUserId && x.user_id === u.posUserId)),
    );
    if (mine)
      Object.assign(mine, { name: u.name, username: u.username, type: u.role || mine.type });
    else if (
      own &&
      !headOffice() &&
      (!branch || branch === own.code) &&
      own.business === bizF &&
      u.active &&
      (!u.business || u.business === bizF) &&
      u.permissions.some((p) => p.startsWith("counter."))
    )
      list.push({
        src: own.code,
        srcName: own.name,
        user_id: 0,
        name: u.name,
        username: u.username,
        type: u.role || "",
        worked: false,
        isNew: true,
      });
  }
  return list;
}

function shiftsPage(v) {
  const list = appData.meta.branches.filter((b) => b.business === bizF && seesBranch(b.code));
  v.appendChild(
    makeElement(`<div class="card">
      <div class="row u-self-end">
        <div class="fld sm"><label>Day</label><input type="date" id="shday" value="${shDay || today()}"></div>
        <div class="fld xs u-self-end">${searchBtn("shGo(document.getElementById('shday').value || today())")}</div>
        <div class="fld sm"><label>Branch</label><select id="shbr" onchange="shBranch=this.value;shiftsRun()"><option value="">All branches</option>${list
          .map(
            (b) =>
              `<option value="${escapeHtml(b.code)}"${b.code === shBranch ? " selected" : ""}>${escapeHtml(b.name)}</option>`,
          )
          .join("")}</select></div>
        <div class="fld u-self-end"><div class="seg" id="shquick"><button onclick="shGo(today())">Today</button><button onclick="shGo(addDays(today(),-1))">Yesterday</button></div></div>
      </div>
      <p class="muted u-fs12 help">An account shows here after its first sign-in at that branch. Cash = what came in through this person less what they paid out.</p>
      <div id="shout" class="u-mt10"></div>
    </div>`),
  );
  return shiftsRun();
}
function shGo(day) {
  shDay = day;
  document.getElementById("shday").value = day;
  shiftsRun();
}
async function shiftsRun() {
  const day = shDay || today(),
    branch = shBranch;
  const found = await call("cashierShifts", { day, business: bizF, branch: branch || undefined });
  const rows = found && (await shiftAccounts(found.people, branch));
  const out = document.getElementById("shout");
  if (!rows || !out || day !== (shDay || today()) || branch !== shBranch) return;
  shAccounts = rows;
  out.innerHTML =
    shClosings(found.closings, day) +
    (rows.length
      ? `<div class="shgrid" id="shgrid">${rows
          .map(
            (
              x,
              i,
            ) => `<button type="button" class="shcard${x.worked || x.dayClose ? "" : " off"}" onclick="openShiftCard(${i})">
            <span class="shname">${icon("person-circle")} <b>${escapeHtml(x.name)}</b> <span class="chip">${escapeHtml(x.type)}</span></span>
            <span class="muted">${x.username ? `ID: ${escapeHtml(x.username)} · ` : ""}${escapeHtml(x.srcName)}${x.worked ? ` · ${shTime(x)}` : ""}</span>
            ${
              x.worked
                ? `<span class="shfig"><span>Sale<b>${stMoney(shSales(x))}</b></span><span>Cash<b>${stMoney(x.received.Cash || 0)}</b></span><span>Online<b>${stMoney(shOnline(x))}</b></span><span>Returns<b${x.returned ? ' class="neg"' : ""}>${stMoney(x.returned)}</b></span></span>`
                : `<span class="muted">${x.isNew ? "Has not signed in yet" : "No entries this day"}</span>`
            }
            ${x.dayClose ? `<span class="shclose">${shCloseChips(x.dayClose)}</span>` : ""}
          </button>`,
          )
          .join("")}</div>`
      : '<div class="empty">No accounts here yet. Add them in User management → Users & roles.</div>');
}

// "2026-12-23 21:40:05.123" → "21:40", with the date when it was not the day itself
const shAt = (at, day) =>
  (at.slice(0, 10) === day ? "" : `${formatDate(at.slice(0, 10))} `) + at.slice(11, 16);
const shDiff = (n) =>
  Math.abs(n) < 1
    ? '<span class="chip ok">Count matches</span>'
    : `<span class="chip danger">${stMoney(Math.abs(n))} ${n > 0 ? "over" : "short"}</span>`;
/** What this person did at closing: "Closed the day 21:40", and how the count came out. */
function shCloseChips(c, day = shDay || today()) {
  return [
    ...c.events.map((e) =>
      e.action === "close"
        ? `<span class="chip ok">${icon("lock")} Closed the day ${shAt(e.at, day)}</span>`
        : `<span class="chip warn">${icon("unlock")} Opened it again ${shAt(e.at, day)}</span>`,
    ),
    c.counts.length ? shDiff(c.difference) : "",
  ].join(" ");
}
/** Who closed or reopened the day, and when: one line per branch; nothing while it is still open. */
function shClosings(list, day) {
  return (list || [])
    .filter((x) => x.last)
    .map(({ srcName, last }) => {
      const closed = last.action === "close",
        who = last.user_id ? last.name || "?" : "";
      const text = closed
        ? who
          ? `Day closed by ${who} at ${shAt(last.at, day)}`
          : last.note || "Closed automatically"
        : `Opened again by ${who || "?"} at ${shAt(last.at, day)}${last.note ? `: ${last.note}` : ""}`;
      return `<div class="shday"><span class="chip ${closed && who ? "ok" : "warn"}">${icon(closed ? "lock" : "unlock")}</span> <b>${escapeHtml(srcName)}</b> <span>${escapeHtml(text)}</span></div>`;
    })
    .join("");
}
/** The same as rows of the shift's Excel and PDF. */
const shCloseRows = (d) =>
  !d.dayClose
    ? []
    : [
        ...d.dayClose.events.map((e) => [
          shAt(e.at, d.day),
          e.action === "close" ? "Closed the day" : "Opened the day again",
          "",
          "",
          "",
          e.note || "",
          "",
        ]),
        ...d.dayClose.counts.map((c) => [
          c.time,
          "Money counted",
          "",
          `Should be ${stNumber(c.expected)}, difference ${stNumber(c.difference)}`,
          c.method,
          c.note,
          stNumber(c.counted),
        ]),
      ];

/** The count and the closing in the person's panel. */
function shCloseHtml(d) {
  const c = d.dayClose;
  if (!c) return "";
  return `<div class="u-mt8" id="shcloseout">
      <div class="sb"><h4 class="u-m0">Day close</h4><span>${shCloseChips(c, d.day)}</span></div>
      ${
        c.counts.length
          ? `<table class="u-mt6"><thead><tr><th>Counted</th><th>Time</th><th class="n">Should be</th><th class="n">Counted amount</th><th class="n">Difference</th><th>Note</th></tr></thead><tbody>${c.counts
              .map(
                (x) =>
                  `<tr><td><b>${escapeHtml(x.method)}</b></td><td>${x.time}</td><td class="n">${stNumber(x.expected)}</td><td class="n">${stNumber(x.counted)}</td><td class="n${x.difference < 0 ? " neg" : ""}">${stNumber(x.difference)}</td><td>${escapeHtml(x.note)}</td></tr>`,
              )
              .join("")}</tbody></table>`
          : '<p class="muted u-m0">The money was counted by someone else.</p>'
      }
      ${c.events
        .filter((e) => e.note)
        .map((e) => `<p class="muted u-m0">${escapeHtml(e.note)}</p>`)
        .join("")}
    </div>`;
}

let shCard = null; // the account whose panel is open
function openShiftCard(i) {
  shCard = shAccounts[i];
  return openShift(shCard.src, shCard.user_id);
}
// An account that has not signed in yet has nothing in the books: an empty shift.
const shNothing = (x, day) => ({
  ...x,
  day,
  items: [],
  entries: [],
  days: [],
  totals: {
    start: "",
    end: "",
    ...Object.fromEntries(
      "bills sales visits opd credit returns returned returnedCash recovered expenses cash"
        .split(" ")
        .map((k) => [k, 0]),
    ),
    money: {},
    received: {},
  },
});
async function openShift(src, userId, day = shDay || today()) {
  const d = userId
    ? await call("cashierShift", { src, user_id: userId, day, business: bizF })
    : shNothing(shCard, day);
  if (!d) return;
  if (shCard && shCard.src === src && shCard.user_id === userId)
    Object.assign(d, { name: shCard.name, type: shCard.type, username: shCard.username });
  const t = d.totals;
  const cashIn = t.received.Cash || 0;
  const online = Object.entries(t.received).filter(([m]) => m !== "Cash");
  const go = (to) => `openShift('${escapeHtml(src)}',${+userId},'${to}')`;
  const tile = (l, val, sub = "", cls = "") =>
    `<div class="kpi ${cls}"><div class="l">${l}</div><div class="v s">${val}</div>${sub ? `<div class="muted u-fs11">${sub}</div>` : ""}</div>`;
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const what = (e) =>
    [e.service, ...e.items.map((l) => `${l.name} × ${formatQty(Math.abs(l.qty))}`)]
      .filter(Boolean)
      .join(", ");
  const pay = (e) =>
    e.paid != null && Math.abs(e.amount - e.paid) > 0.004
      ? e.method === "Credit" || e.method === "Account" || !e.paid
        ? "On credit"
        : `${e.method} ${stNumber(e.paid)}, rest on credit`
      : e.method;
  stReport(
    `Shift ${safeName(d.name)} ${day}`,
    ["Time", "Entry", "Customer", "Item", "Pay", "Note", "Amount"],
    [
      ...shCloseRows(d),
      ...d.entries.map((e) => [
        e.time,
        `${e.kind} ${e.no}${e.state ? ` (${e.state})` : ""}`,
        e.who || (e.kind === "Sale" || e.kind === "Return" ? "Walk-in" : ""),
        what(e),
        pay(e),
        e.note || "",
        stNumber(e.amount),
      ]),
    ],
    `${d.name} · ${d.srcName} · ${formatDate(day)} ${shTime(t)} · Sale ${stNumber(shSales(t))} · Returns ${stNumber(t.returned)} · Cash ${stNumber(t.cash)}`,
  );
  openModal(`<h3>${icon("person-circle")} ${escapeHtml(d.name)} <span class="chip">${escapeHtml(d.type)}</span></h3>
    <div class="muted">${d.username ? `ID: ${escapeHtml(d.username)} · ` : ""}${escapeHtml(d.srcName)}${t.start ? ` · shift ${shTime(t)}` : ""}</div>
    <div class="shdate u-mt8" id="shdate">
      <button class="btn sm sec" aria-label="Day before" onclick="${go(addDays(day, -1))}">${icon("chevron-left")}</button>
      <input type="date" id="shpday" aria-label="Day" value="${day}" max="${today()}">
      ${searchBtn(`openShift('${escapeHtml(src)}',${+userId},document.getElementById('shpday').value||undefined)`)}
      <button class="btn sm sec" aria-label="Next day" ${day >= today() ? "disabled" : ""} onclick="${go(addDays(day, 1))}">${icon("chevron-right")}</button>
      <button class="btn sm sec" onclick="${go(today())}">Today</button>
      <button class="btn sm sec shxls" onclick='window.__x("Shift ${escapeHtml(safeName(d.name))} ${day}")'>${icon("download")} Excel</button>
      <button class="btn sm sec" onclick='window.__p("Shift ${escapeHtml(safeName(d.name))} ${day}")'>${icon("filetype-pdf")} PDF</button>
    </div>
    <div class="kpi-row shfigs u-mt8" id="shfigs">
      ${tile("Total sale", stMoney(shSales(t)), [plural(t.bills, "bill"), t.visits ? plural(t.visits, "OPD visit") : ""].filter(Boolean).join(" · "))}
      ${tile("Cash received", stMoney(cashIn))}
      ${tile("Online received", stMoney(shOnline(t)), online.map(([m, x]) => `${escapeHtml(m)} ${stNumber(x)}`).join(" · "))}
      ${tile("Sale on credit", stMoney(t.credit))}
      ${tile("Returns", stMoney(t.returned), `${plural(t.returns, "return")} · cash given back ${stNumber(t.returnedCash)}`, t.returned ? "d" : "")}
      ${tile("Old credit paid back", stMoney(t.recovered), "counted in cash / online")}
      ${tile("Other cash paid out", stMoney(Math.round((cashIn - t.returnedCash - t.cash) * 100) / 100), `expenses ${stNumber(t.expenses)}`)}
      ${tile("Cash to hand over", stMoney(t.cash), "received − returns − paid out")}
    </div>
    ${shCloseHtml(d)}
    <div class="sb u-mt8"><h4 class="u-m0">Products sold</h4>${d.items.length ? `<div class="flex"><span class="muted" id="shcount"></span><button class="iconbtn" id="shfull" title="Full screen: every product of this shift" aria-label="Full screen" onclick="shiftProducts()">${icon("arrows-fullscreen")}</button></div>` : ""}</div>
    ${
      d.items.length
        ? `<div class="tablewrap shfull u-mt6"><table id="shitems"><thead><tr><th>Item</th><th class="n">Sold</th><th class="n">Amount</th><th class="n">Returned</th></tr></thead><tbody>${d.items
            .map(
              (x) =>
                `<tr><td>${escapeHtml(x.name)} <span class="muted">${escapeHtml(x.code || "")}</span></td><td class="n">${formatQty(x.qty)} ${escapeHtml(x.unit || "")}</td><td class="n">${stNumber(x.amount)}</td><td class="n neg">${x.backQty ? formatQty(x.backQty) : ""}</td></tr>`,
            )
            .join("")}</tbody></table></div>`
        : '<div class="empty">No products sold this day.</div>'
    }
    <div class="sb u-mt10"><span></span><button class="btn sec" onclick="closeModal()">Close</button></div>`);
  document.getElementById("modal").classList.add("wide");
  shShown = d;
  fitShift();
  setTimeout(fitShift, 60); // again once the pop-up has its header and footer bars
}

/* ----- products sold ----- */
let shShown = null; // the shift in the panel and on the full-screen page
// The panel lists as many products as the window has room for; full screen lists them all.
function fitShift() {
  const rows = [...document.querySelectorAll("#shitems tbody tr")];
  if (!rows.length) return;
  const modal = document.getElementById("modal"),
    room = () => modal.getBoundingClientRect().top + modal.scrollHeight <= innerHeight - 12;
  rows.forEach((r) => (r.hidden = false));
  let shown = rows.length;
  while (shown > 5 && !room()) rows[--shown].hidden = true;
  document.getElementById("shcount").textContent =
    shown < rows.length
      ? `${shown} of ${rows.length} products`
      : `${rows.length} ${rows.length === 1 ? "product" : "products"}`;
}
window.addEventListener("resize", () => setTimeout(fitShift, 60));

const SH_SORT = {
  amount: ["Highest amount", (a, b) => b.amount - a.amount],
  qty: ["Most sold", (a, b) => b.qty - a.qty],
  last: ["Sold last", (a, b) => (b.last || "").localeCompare(a.last || "")],
  back: ["Most returned", (a, b) => b.backAmount - a.backAmount],
  name: ["Name A to Z", (a, b) => a.name.localeCompare(b.name)],
};
let shList = { q: "", cat: "", sort: "amount", only: "" }; // the choices on the full-screen page

// One row per product with the bills it was on. Reversed bills are left out, as in the totals.
function shiftItems(d) {
  const total = d.items.reduce((a, x) => a + x.amount, 0);
  return d.items.map((x) => {
    const bills = d.entries
      .filter((e) => !e.state)
      .flatMap((e) => e.items.filter((l) => l.product_id === x.product_id).map((l) => ({ e, l })));
    const sold = bills.filter(({ e }) => e.kind !== "Return");
    return {
      ...x,
      bills,
      times: new Set(sold.map(({ e }) => e.kind + e.id)).size,
      last: sold.length ? sold[0].e.time : "", // entries come newest first
      price: x.qty ? x.amount / x.qty : 0,
      share: total ? (x.amount / total) * 100 : 0,
      net: x.amount - x.backAmount,
    };
  });
}
function shiftProducts() {
  const d = shShown,
    list = shiftItems(d),
    sum = (f) => list.reduce((a, x) => a + f(x), 0),
    best = list.slice().sort(SH_SORT.qty[1])[0],
    cats = [...new Set(list.map((x) => x.category).filter(Boolean))].sort(),
    gap = Math.round((shSales(d.totals) - sum((x) => x.amount)) * 100) / 100,
    tile = (l, v, sub = "") =>
      `<div class="kpi"><div class="l">${l}</div><div class="v s">${v}</div>${sub ? `<div class="muted u-fs11">${sub}</div>` : ""}</div>`;
  shList = { q: "", cat: "", sort: "amount", only: "" };
  const name = `Products ${safeName(d.name)} ${d.day}`;
  stReport(
    name,
    [
      "Code",
      "Product",
      "Category",
      "Bills",
      "Sold",
      "Unit",
      "Price",
      "Amount",
      "Returned",
      "Returned amount",
      "After returns",
      "Last sold",
      "Stock left",
    ],
    list.map((x) => [
      x.code,
      x.name,
      x.category || "",
      x.times,
      x.qty,
      x.unit || "",
      stNumber(x.price),
      stNumber(x.amount),
      x.backQty,
      stNumber(x.backAmount),
      stNumber(x.net),
      x.last,
      x.stock,
    ]),
    `${d.name} (${d.type}) · ${d.srcName} · ${formatDate(d.day)} ${shTime(d.totals)}`,
  );
  openModal(`<div class="sb">
      <div><h3 class="u-m0">${icon("box-seam")} Products sold · ${escapeHtml(d.name)}</h3>
        <div class="muted">${escapeHtml(d.type)} · ${escapeHtml(d.srcName)} · ${formatDate(d.day)}${d.totals.start ? ` · ${shTime(d.totals)}` : ""}</div></div>
      <div class="flex"><button class="btn sm sec" onclick="openShift('${escapeHtml(d.src)}',${+d.user_id},'${d.day}')">${icon("arrow-left")} Back to the shift</button>${expBar(name)}</div>
    </div>
    <div class="kpi-row u-mt8" id="sptiles">
      ${tile("Products", formatNumber(list.length))}
      ${tile("Amount", stMoney(sum((x) => x.amount)), gap ? `OPD fees less bill discounts: ${stNumber(gap)}` : "")}
      ${tile("Returned", stMoney(sum((x) => x.backAmount)))}
      ${tile("After returns", stMoney(sum((x) => x.net)))}
      ${best && best.qty > 0 ? tile("Most sold", escapeHtml(best.name), `${formatQty(best.qty)} ${escapeHtml(best.unit || "")}`) : ""}
    </div>
    <div class="row u-mt8">
      <div class="fld"><label>Search</label><input id="spq" placeholder="Product, barcode, customer…" autocomplete="off" oninput="shList.q=this.value;drawShiftProducts()"></div>
      <div class="fld sm"><label>Category</label><select id="spcat" onchange="shList.cat=this.value;drawShiftProducts()"><option value="">All categories</option>${cats.map((c) => `<option>${escapeHtml(c)}</option>`).join("")}</select></div>
      <div class="fld sm"><label>Show</label><select id="sponly" onchange="shList.only=this.value;drawShiftProducts()"><option value="">All products</option><option value="back">Returned only</option><option value="low">Stock finished</option></select></div>
      <div class="fld sm"><label>Order by</label><select id="spsort" onchange="shList.sort=this.value;drawShiftProducts()">${Object.entries(
        SH_SORT,
      )
        .map(([k, [l]]) => `<option value="${k}">${l}</option>`)
        .join("")}</select></div>
    </div>
    <div class="tablewrap shfull u-mt8" id="splist"></div>`);
  document.getElementById("modal").classList.add("full");
  drawShiftProducts();
}
function drawShiftProducts() {
  const words = shList.q.toLowerCase().split(/\s+/).filter(Boolean);
  const rows = shiftItems(shShown)
    .filter((x) => !shList.cat || x.category === shList.cat)
    .filter((x) => !shList.only || (shList.only === "back" ? x.backQty > 0 : x.stock <= 0))
    .filter((x) => {
      const text = [x.name, x.code, x.category, ...x.bills.map(({ e }) => e.who)]
        .join(" ")
        .toLowerCase();
      return words.every((w) => text.includes(w));
    })
    .sort(SH_SORT[shList.sort][1]);
  const sum = (k) => rows.reduce((a, x) => a + x[k], 0);
  document.getElementById("splist").innerHTML = rows.length
    ? `<table id="spt"><thead><tr><th>#</th><th>Product</th><th class="n">Bills</th><th class="n">Sold</th><th class="n">Price</th><th class="n">Amount</th><th class="n">Share</th><th class="n">Returned</th><th class="n">After returns</th><th>Last sold</th><th class="n">Stock left</th><th></th></tr></thead><tbody>${rows
        .map(
          (
            x,
            i,
          ) => `<tr><td>${i + 1}</td><td><b>${escapeHtml(x.name)}</b><div class="muted u-fs11">${escapeHtml([x.code, x.category].filter(Boolean).join(" · "))}</div></td>
            <td class="n">${x.times}</td><td class="n">${formatQty(x.qty)} ${escapeHtml(x.unit || "")}</td><td class="n">${stNumber(x.price)}</td><td class="n b">${stNumber(x.amount)}</td><td class="n">${x.share.toFixed(1)}%</td>
            <td class="n neg">${x.backQty ? `${formatQty(x.backQty)} · ${stNumber(x.backAmount)}` : ""}</td><td class="n">${stNumber(x.net)}</td><td>${x.last}</td><td class="n${x.stock <= 0 ? " neg" : ""}">${formatQty(x.stock)}</td>
            <td><button class="btn sm sec" aria-expanded="false" onclick="toggleShiftBills(this,${x.product_id})">Bills</button></td></tr>`,
        )
        .join(
          "",
        )}<tr class="b sptotal"><td></td><td>Total</td><td></td><td></td><td></td><td class="n">${stNumber(sum("amount"))}</td><td></td><td class="n neg">${stNumber(sum("backAmount"))}</td><td class="n">${stNumber(sum("net"))}</td><td></td><td></td><td></td></tr></tbody></table>`
    : '<div class="empty">No product matches.</div>';
}
// The bills a product was on, opened under its row.
function toggleShiftBills(button, productId) {
  const row = button.closest("tr"),
    open = button.getAttribute("aria-expanded") === "true";
  button.setAttribute("aria-expanded", String(!open));
  if (open) return row.nextElementSibling.remove();
  const x = shiftItems(shShown).find((i) => i.product_id === productId);
  row.after(
    makeElement(
      `<table><tbody><tr class="spbills"><td colspan="12">${x.bills
        .map(
          ({ e, l }) =>
            `<div><span class="muted">${e.time}</span><span>${escapeHtml(e.kind)} ${escapeHtml(e.no)}</span><span>${escapeHtml(e.who || "Walk-in")}</span><span>${formatQty(l.qty)} × ${stNumber(l.qty ? l.amount / l.qty : 0)}</span><b${e.kind === "Return" ? ' class="neg"' : ""}>${e.kind === "Return" ? "−" : ""}${stNumber(l.amount)}</b><span class="muted">${escapeHtml(e.method || "")}</span></div>`,
        )
        .join("")}</td></tr></tbody></table>`,
    ).querySelector("tr"),
  );
}
