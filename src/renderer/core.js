"use strict";
/* Pets Medic POS: the screens. This file holds what every screen shares.

   How the screens get their data
   - appData is a read-only copy of the books, built from the SQLite database by the main process
     (window.db.state()). Screens only read it.
   - Every change goes through window.db (post / reverse / save…); then refresh() reloads appData.
   - At the counter, appData holds no cost, markup or profit at all.

   Files (index.html loads them in this order; they all share one page)
     core.js                 shared state, helpers, header and sidebar, keys, receipts
     documents.js            statements and day summaries shown, printed and saved as PDF / picture
     counter.js              counter screens: sale, OPD, expense, recovery, supplier pay, today
     counter-report.js       counter period report (any dates; PDF, Excel, print)
     counter-stock.js        counter Stock tab and "new stock arrived"
     accounts.js             counter: customer and supplier accounts, orders, transfers
     evaluation.js           account evaluation, alerts and collections (counter and admin)
     people.js               customer profiles, pets, reminder messages
     staff.js                staff, named logins and salaries
     owner-scope.js          the drop-down of businesses and branches on top of the admin pages
     owner-home.js           admin page list, attention list
     owner-reports.js        admin reports
     owner-statements.js     cash flow, trial balance, stock value, expenses by month
     owner-insights.js       insights and forecast
     owner-findsales.js      how much of an item / supplier / customer was sold
     owner-custhistory.js    one customer's purchase history
     owner-branches.js       every branch side by side
     owner-groupproducts.js  products across branches: high and low runners, not sold
     owner-explain.js        "where does this number come from?" panel and the Day book
     owner-report.js         owner report (any period against any other)
     owner-stock.js          stock in, returns to supplier, adjustments, reorder
     owner-products.js       products, customers and suppliers, Excel templates and import
     owner-pricesheet.js     price sheet (edit prices like Excel)
     owner-settings.js       settings
     owner-combined.js       both businesses side by side, account alerts page
     owner-shifts.js         what each cashier did on one day
     owner-search.js         the search box in the admin header
     owner-users.js          user management: accounts, roles and permissions (web version)
   Styles are in styles/ (small one-job classes in styles/utilities.css). Icons are Bootstrap Icons:
   use icon("name").

   Names you will meet everywhere
     appData                 the read-only copy of the books
     mode                    "counter" or "office" (office = the Admin side)
     counterBusiness()       the business this PC's counter works for
     shownBusiness()         the business on screen (the counter's, or the one Admin is viewing)
     bizF                    the business Admin is viewing; "" = all businesses (owner-scope.js)
     cSub / oTab             the counter screen / admin page now open
     rTab / sTab             the report / settings tab now open
     ownerPages, reportPages, stockPages
                             page name → the function that draws that page
     openOwnerPage(name)     opens an admin page
     makeElement(html)       turns an HTML string into an element
     escapeHtml(text)        makes text safe to put inside HTML
     money(n), formatNumber(n), formatQty(n), formatDate(day)
                             "Rs 1,234", "1,234", "2.5", "05/12/2026"
     prod(id), party(id)     look up a product / a customer or supplier
     can(permission)         may the signed-in account do this (always true in the desktop app) */

let appData = null;

async function refresh() {
  const r = await window.db.state(appData?.meta?.stamp);
  if (!r.ok) {
    if (r.code === "AUTH_REQUIRED") return startApp();
    alert("Could not load data: " + r.error);
    return;
  }
  if (r.data.same) {
    // nothing was saved since: the figures on this screen are the newest
    if (ownData) appData = ownData;
    if (mode !== "office" || (!bizF && !scopeAll) || onlyBusiness())
      bizF = posBiz() || counterBusiness();
    return scopeKeep();
  }
  // the admin changed this account's role meanwhile: draw the menus again for what it may do now
  const meta = r.data.meta;
  if (
    authInfo?.permissions &&
    (meta.workspace !== mode || String(meta.permissions) !== String(authInfo.permissions))
  )
    return startApp();
  appData = ownData = r.data;
  appData.productFields ||= []; // a server not yet restarted after an update does not send them
  if (typeof awayFor !== "undefined") awayFor = ""; // read again when a customer is next shown
  if (typeof ktAlerts !== "undefined") {
    ktAlerts = null; // figures may have changed
    if (ktAlertsBusy) ktAlertsAgain = true; // a load already running would bring the old figures
  }
  // The owner's view keeps its business across refreshes; otherwise it is this PC's counter business.
  if (mode !== "office" || (!bizF && !scopeAll) || onlyBusiness())
    bizF = posBiz() || counterBusiness();
  await scopeKeep();
}

// Calls window.db.<fn>; shows the error and returns null on failure, else the data (or true).
let callsWaiting = 0; // answers still to come (the screen keeps the old figures until then)
async function call(fn, ...args) {
  callsWaiting++;
  let r;
  try {
    r = await window.db[fn](...args);
  } finally {
    callsWaiting--;
  }
  if (!r.ok) {
    if (r.code === "AUTH_REQUIRED") {
      await startApp();
      return null;
    }
    if (r.code === "FORBIDDEN" && authInfo?.permissions) {
      const now = await window.db.authStatus();
      if (now.ok && String(now.data.permissions) !== String(authInfo.permissions)) await startApp();
    }
    toast("⚠ " + r.error, 4000);
    return null;
  }
  return r.data === undefined || r.data === null ? true : r.data;
}

/* ===== helpers ===== */
function today() {
  const d = new Date();
  return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
function monthStart() {
  return today().slice(0, 8) + "01";
}
const currencySymbol = () => appData.meta.currency || "Rs";
/* Money shows in whole rupees on every screen (owner's list, item 44); the books keep the exact value.
   Quantities and weights use qty(), which keeps up to 2 decimals (0.5 kg, 2.25 units). */
function money(n) {
  return currencySymbol() + " " + formatNumber(n);
}
function formatNumber(n) {
  n = Math.round(+n || 0);
  return (n === 0 ? 0 : n).toLocaleString("en-PK", { maximumFractionDigits: 0 });
}
function formatQty(n) {
  n = +n || 0;
  return n.toLocaleString("en-PK", { maximumFractionDigits: 2 });
}
function prod(id) {
  // while another branch's books are on screen, this PC's own products are still known
  return (
    appData.products.find((p) => p.id == id) ||
    (ownData && ownData !== appData ? ownData.products.find((p) => p.id == id) : undefined)
  );
}
function party(id) {
  if (id == null || id === "") return null;
  return (
    appData.parties.find((p) => p.id == id) ||
    (ownData && ownData !== appData ? ownData.parties.find((p) => p.id == id) : undefined)
  );
}
function escapeHtml(s) {
  return (s == null ? "" : "" + s).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
}
function makeElement(h) {
  const d = document.createElement("div");
  d.innerHTML = h.trim();
  return d.firstChild;
}
function lowOf(p) {
  return p.lowAlert != null ? p.lowAlert : appData.settings.lowStock || 0;
}
function bizName(b) {
  return { pets_medic: "The Pets Medic", khosa_traders: "Khosa Traders" }[b] || b || "";
}
const moneyModes = () => appData.settings.paymentModes.filter((m) => m !== "Credit");
const SAVE_KEYS = {
  sale: "saveBill",
  opd: "saveVisit",
  expense: "saveExp",
  recovery: "saveRecovery",
  suppay: "saveSupPay",
};
document.addEventListener("keydown", (e) => {
  const modalOpen = document.getElementById("modalbg")?.classList.contains("show");
  if (e.key === "Escape") {
    if (document.getElementById("moremenu")) document.getElementById("moremenu").remove();
    else if (modalOpen) closeModal();
    return;
  }
  if (!appData || mode !== "counter") return;
  // Alt+1, Alt+2… = the tabs from left to right, for laptops whose F-keys change sound or brightness
  if (e.altKey && !e.ctrlKey && !e.shiftKey && /^Digit[1-9]$/.test(e.code)) {
    const tab = counterActs().filter((a) => a[3])[+e.code.slice(5) - 1];
    if (!tab) return;
    e.preventDefault();
    if (!modalOpen) openCounter(tab[0]);
    return;
  }
  if (e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return; // Ctrl+F5 stays the browser's refresh
  if (modalOpen) {
    // the browser's own F5 (reload) or F3 (find) would throw away what is typed in the pop-up
    if (Object.values(FKEYS).includes(e.key)) e.preventDefault();
    return;
  }
  if (e.key === "F2" && canScreen("sale")) {
    e.preventDefault();
    if (cSub !== "sale") {
      cSub = "sale";
      render();
    }
    setTimeout(() => focusBox(document.getElementById("q")), 30);
  }
  const fk = Object.keys(FKEYS).find((k) => FKEYS[k] === e.key);
  if (fk) {
    e.preventDefault();
    let go = fk;
    if (fk === "orders") go = ordersOnSale() ? "sale" : counterHas("orders") ? "orders" : ""; // F4 = the Orders screen
    if (fk === "recovery" && recoveryInAccounts()) {
      go = "accounts"; // F6 = Accounts, on Customers
      acKind = "customer";
    }
    if (go && counterHas(counterMenuOf(go)) && canScreen(go)) {
      cSub = go;
      render();
    }
    return;
  }
  // 1–5 pick the payment method on the sale screen (not while typing in a box).
  if (
    cSub === "sale" &&
    bill &&
    /^[1-9]$/.test(e.key) &&
    !e.target.closest("input,textarea,select")
  ) {
    const m = billModes()[+e.key - 1];
    if (m) {
      bill.mop = m;
      drawPay();
    }
  }
  if (e.key === "F8" && cSub === "sale" && bill && typeof togglePriceBoxes === "function") {
    e.preventDefault();
    togglePriceBoxes();
    return;
  }
  if (e.key === "F9" && SAVE_KEYS[cSub] && typeof window[SAVE_KEYS[cSub]] === "function") {
    e.preventDefault();
    window[SAVE_KEYS[cSub]]();
  }
});
/* ---- type-to-search lists ----
   A <select data-search> becomes a box you type into: the list narrows as you type, ↑ ↓ move,
   Enter picks. The real <select> stays (hidden) and keeps the value, so screens read it as before.
   ticks = { set, change, text }: every entry also has a tick box to choose several; set holds their
   values, change() runs after each tick, text() is what the box says while some are ticked. */
const nativeValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
function makeSearchable(sel, ticks) {
  if (sel.dataset.combo) return;
  sel.dataset.combo = "1";
  const wrap = document.createElement("div");
  wrap.className = "combo";
  sel.parentNode.insertBefore(wrap, sel);
  wrap.appendChild(sel);
  sel.style.display = "none";
  const inp = document.createElement("input");
  inp.autocomplete = "off";
  inp.placeholder = "type to search…";
  const list = document.createElement("div");
  list.className = "combo-list";
  wrap.append(inp, list);
  const shown = () => {
    if (ticks?.set.size) return ticks.text();
    const o = sel.options[sel.selectedIndex];
    return o ? o.text : "";
  };
  const sync = () => {
    if (document.activeElement !== inp) inp.value = shown();
  };
  // Screens that set sel.value in code (e.g. "receive" from Accounts) keep the box in step.
  Object.defineProperty(sel, "value", {
    configurable: true,
    get() {
      return nativeValue.get.call(sel);
    },
    set(v) {
      nativeValue.set.call(sel, v);
      sync();
    },
  });
  new MutationObserver(sync).observe(sel, { childList: true, subtree: true });
  let items = [],
    hi = 0;
  const draw = (all) => {
    const q = all ? "" : inp.value.trim().toLowerCase();
    items = [...sel.options].filter((o) => !q || o.text.toLowerCase().includes(q));
    if (!ticks) items = items.slice(0, 80);
    hi = Math.max(
      0,
      items.findIndex((o) => o.value === sel.value && all),
    );
    list.innerHTML = items.length
      ? items
          .map(
            (o, i) =>
              `<div class="ci ${i === hi ? "on" : ""}" data-i="${i}">${ticks && o.value ? `<span class="cibox" title="Select"><input type="checkbox" tabindex="-1"${ticks.set.has(o.value) ? " checked" : ""}></span>` : ""}${escapeHtml(o.text)}</div>`,
          )
          .join("")
      : '<div class="ci muted">No match</div>';
    list.style.display = "block";
    list.querySelector(".ci.on")?.scrollIntoView({ block: "nearest" });
  };
  const close = () => {
    list.style.display = "none";
    inp.value = shown();
  };
  const pick = (o) => {
    nativeValue.set.call(sel, o.value);
    list.style.display = "none";
    inp.value = o.text;
    sel.dispatchEvent(new Event("change", { bubbles: true }));
  };
  inp.addEventListener("focus", () => {
    inp.select();
    draw(true);
  });
  inp.addEventListener("input", () => draw(false));
  inp.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (list.style.display !== "block") draw(true);
      if (!items.length) return;
      hi = (hi + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      list.querySelectorAll(".ci").forEach((d, i) => d.classList.toggle("on", i === hi));
      list.querySelector(".ci.on")?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      if (list.style.display === "block" && items[hi]) {
        e.preventDefault();
        e.stopPropagation();
        pick(items[hi]);
      }
    } else if (e.key === "Escape") {
      e.stopPropagation();
      close();
    }
  });
  list.addEventListener("mousedown", (e) => {
    const d = e.target.closest("[data-i]");
    if (ticks) e.preventDefault(); // the list stays open while ticking and scrolling
    if (!d) return;
    e.preventDefault();
    const o = items[+d.dataset.i];
    if (!e.target.closest(".cibox")) return pick(o);
    if (!ticks.set.delete(o.value)) ticks.set.add(o.value);
    d.querySelector("input").checked = ticks.set.has(o.value);
    inp.select(); // the next name can be typed at once
    ticks.change();
  });
  // the box shows what is chosen: it is ticked above, not by the browser
  list.addEventListener("click", (e) => e.target.closest(".cibox") && e.preventDefault());
  inp.addEventListener("blur", () => setTimeout(close, 120));
  sync();
}
new MutationObserver(() =>
  document
    .querySelectorAll("select[data-search]:not([data-combo])")
    .forEach((sel) => makeSearchable(sel)),
).observe(document.documentElement, { childList: true, subtree: true });

function openModal(h) {
  const modal = document.getElementById("modal");
  modal.className = "modal"; // drop "wide" left by an earlier pop-up
  // × in the top corner, like a Bootstrap modal (Cancel for a question)
  modal.innerHTML =
    `<button type="button" class="modal-x" aria-label="Close" onclick="closeModal()">${icon("x-lg")}</button>` +
    h;
  document.getElementById("modalbg").classList.add("show");
}
function closeModal() {
  document.getElementById("modalbg").classList.remove("show");
  if (askDone) askDone(null); // a question closed some other way counts as Cancel
}

// The app's own dialogs (instead of the browser's confirm / prompt). Enter = OK, Esc = Cancel.
let askDone = null;
function askDialog(html, readValue, focusId) {
  return new Promise((resolve) => {
    if (askDone) askDone(null);
    openModal(html);
    const onKey = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        finish(readValue());
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        finish(null);
      }
    };
    const finish = (v) => {
      if (!askDone) return;
      askDone = null;
      document.removeEventListener("keydown", onKey, true);
      document.getElementById("modalbg").classList.remove("show");
      resolve(v);
    };
    askDone = finish;
    document.addEventListener("keydown", onKey, true);
    document.getElementById("askYes").onclick = () => finish(readValue());
    document.getElementById("askNo").onclick = () => finish(null);
    setTimeout(() => document.getElementById(focusId)?.focus(), 30);
  });
}
const askButtons = (ok, cancel) =>
  `<div class="sb u-mt12"><span class="muted u-fs12">Enter = ${escapeHtml(ok)} · Esc = ${escapeHtml(cancel)}</span><div class="flex"><button class="btn sec" id="askNo">${escapeHtml(cancel)}</button><button class="btn" id="askYes">${escapeHtml(ok)}</button></div></div>`;
/** Yes / no. Resolves true (OK) or false (Cancel). */
async function askConfirm(message, { title = "Please check", ok = "OK", cancel = "Cancel" } = {}) {
  const v = await askDialog(
    `<h3>${escapeHtml(title)}</h3><p style="white-space:pre-line;margin:6px 0">${escapeHtml(message)}</p>${askButtons(ok, cancel)}`,
    () => true,
    "askYes",
  );
  return v === true;
}
/** Asks for a short reason. Resolves the text, or null when cancelled. Empty text is refused. */
async function askReason(
  message,
  { title = "Reason needed", ok = "Save", cancel = "Cancel", placeholder = "reason" } = {},
) {
  for (;;) {
    const v = await askDialog(
      `<h3>${escapeHtml(title)}</h3><p style="white-space:pre-line;margin:6px 0">${escapeHtml(message)}</p>
      <input id="askTxt" placeholder="${escapeHtml(placeholder)}" maxlength="200">${askButtons(ok, cancel)}`,
      () => (document.getElementById("askTxt")?.value || "").trim(),
      "askTxt",
    );
    if (v === null) return null;
    if (v) return v;
    toast("Write the reason first");
  }
}
document.getElementById("modalbg").addEventListener("click", (e) => {
  if (e.target.id === "modalbg") closeModal();
});
// How a bill was paid. Anything left on the customer's account (credit) is shown in red.
function payLabel(method, unpaid = 0) {
  if (method === "Credit") return '<span class="chip danger">Credit</span>';
  if (unpaid > 0.5)
    return `${escapeHtml(method)} <span class="chip danger">Credit ${formatNumber(unpaid)}</span>`;
  return escapeHtml(method || "");
}

// A Bootstrap icon (the font is in vendor/bootstrap-icons, so it works offline).
/* ---- Dates and the Search button (owner, 2026-12-23) ----
   Typing a date changes nothing by itself: Search (or Enter) brings the figures. The old figures stay
   on the screen until the new ones are ready, so nothing flashes "Loading". Until Search is pressed
   the button is amber, so nobody reads the old figures as the new day's. */
const searchBtn = (onclick, id = "") =>
  `<button type="button" class="btn sm searchbtn"${id ? ` id="${id}"` : ""} onclick="${onclick}">${icon("search")} Search</button>`;
/** "Loading…" only where there is nothing to look at yet; class "waiting" keeps it unseen unless the
    answer takes longer than a second and a half (owner, 2026-12-23: no loading screens). */
function waitText(box, html) {
  if (!box.childNodes.length) box.innerHTML = html;
}
// the Search button that belongs to a date box: the nearest one, never outside its own card
function searchBtnOf(input) {
  if (!input.matches?.('input[type="date"], input[type="month"]')) return null;
  for (let box = input.parentElement; box; box = box.parentElement) {
    const button = box.querySelector(".searchbtn");
    if (button) return button;
    if (box.matches(".card, .scr, .modal, .or-head, #view")) return null;
  }
  return null;
}
document.addEventListener("input", (e) => searchBtnOf(e.target)?.classList.add("due"));
document.addEventListener("keydown", (e) => {
  if (e.key === "Enter") searchBtnOf(e.target)?.click();
});
document.addEventListener("click", (e) => {
  const bar = e.target.closest?.(".pbar, .row, .daynav, .or-head, .shdate, .flex, .sb");
  if (e.target.closest?.("button")) bar?.querySelector(".searchbtn.due")?.classList.remove("due");
});
function icon(name) {
  return `<i class="bi bi-${name}" aria-hidden="true"></i>`;
}

// Short message at the bottom of the screen. A leading ✓, ⚠ or 🖨 becomes an icon.
const TOAST_ICONS = { "✓": "check-circle-fill", "⚠": "exclamation-triangle-fill", "🖨": "printer" };
let toastTimer;
function toast(message, ms = 1500) {
  const box = document.getElementById("toast");
  const first = Object.keys(TOAST_ICONS).find((symbol) => message.startsWith(symbol));
  box.textContent = "";
  if (first) {
    box.insertAdjacentHTML("beforeend", icon(TOAST_ICONS[first]) + " ");
    message = message.slice(first.length).trimStart();
  }
  box.append(message);
  box.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove("show"), ms);
}
// A new day starts fresh (owner 2026-12-10): when the date changes while the app is open, the
// earlier day is closed by the app (src/db/periods.js) and the screens move to the new day.
let shownDay = null;
setInterval(async () => {
  const t = today();
  if (shownDay && t !== shownDay && typeof appData !== "undefined" && appData?.meta) {
    shownDay = t;
    await refresh();
    render();
    toast(`New day: ${formatDate(t)}. Yesterday was closed.`, 4000);
  }
  shownDay = t;
}, 30000);
setInterval(() => {
  const c = document.getElementById("clock");
  if (c)
    c.textContent = new Date().toLocaleString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      day: "2-digit",
      month: "short",
    });
}, 1000);

// The business mode. The Pets Medic and Khosa Traders are separate businesses, so the app works
// for one at a time: the owner switches it in the owner header and the counter follows.
let bizF = "";
// Which business a link or alert opens. People choose it in the "Show" list (owner-scope.js; the switch
// in the left menu went away on 2026-12-24). It changes only what the owner screens show (owner's decision
// 2026-12-05). It never changes the business this PC's counter works for.
function setMode(b) {
  if (onlyBusiness()) return;
  const comparing = oTab === "Group" && grpTab === "all";
  if (b === bizF && !comparing && !scopeBranch) return;
  if (comparing) oTab = "DayBook";
  scopeAll = false;
  scopeBranch = orBr = null;
  bizF = drawnBiz = viewBiz = b;
  render();
  waDueBar();
  toast(
    appData.meta.lock
      ? `Showing ${bizName(b)}. New entries here are only for ${appData.meta.lock.name}: this screen is locked to it.`
      : authInfo?.required
        ? `Showing ${bizName(b)}. Your POS opens for ${bizName(b)} too.`
        : `Showing ${bizName(b)}. The counter on this PC still works for ${bizName(counterBusiness())}.`,
    3500,
  );
}
// Web version (owner, 2026-12-19): the POS an admin opens follows the business picked in the
// dashboard. It belongs to that browser tab's admin only: a cashier, and the PC's own setting, never
// change. Kept in sessionStorage so a page reload stays on the same business.
const posBiz = () =>
  mode === "counter" &&
  !onlyBusiness() &&
  !appData?.meta.lock && // a locked screen's POS is its own place's (Settings → This PC)
  authInfo?.required &&
  authInfo.canManage
    ? sessionStorage.getItem("posBiz") || ""
    : "";
// The small lock before the branch name in the header, on a screen locked to that branch.
const lockMark = () =>
  appData.meta.lock
    ? `<span title="Locked to ${escapeHtml(appData.meta.lock.name)}">${icon("lock-fill")}</span> `
    : "";
// The one business this account works for; "" = both (Admin, and the desktop app). The server sends
// such an account nothing of the other business.
const onlyBusiness = () => appData?.meta.onlyBusiness || "";
const posDrafts = {}; // the half-typed bill and visit of each business
function setPosBiz(b) {
  const before = sessionStorage.getItem("posBiz") || counterBusiness();
  sessionStorage.setItem("posBiz", b);
  if (b === before) return;
  posDrafts[before] = { bill, visit };
  bill = posDrafts[b]?.bill || null;
  visit = posDrafts[b]?.visit || null;
  sel = -1;
  // these belong to the other business
  saleReturnDraft = acOpen = trDraft = rcvDraft = null;
}
const inBiz = (x) => !bizF || x.business === bizF;

/* ===== export helpers (Excel + PDF), all local — no internet ===== */
function saveFile(filename, data) {
  const blob = data instanceof Blob ? data : new Blob([data]);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
// The heading of a report: the business on screen, or both on the side-by-side page.
const reportHead = (both = mode === "office" && !bizF) =>
  both
    ? {
        ...REPORT_HEAD.pets_medic,
        name: "THE PETS MEDIC & KHOSA TRADERS",
        lines: ["Both businesses side by side", "", ""],
      }
    : REPORT_HEAD[shownBusiness()];
// A report as an Excel file: the owner's template (logo, name, phones), locked against typing.
const reportExcel = (book) => XLSX_STYLED.build({ letter: reportHead(), ...book });
// Every Excel download is formatted (src/xlsxstyled.js): title, letterhead-colour header, banded
// rows, totals, whole-rupee amounts, real dates. opts.plain = an import template: column names
// stay in row 1 so the file can be uploaded back unchanged.
const dayMonthYear = (text) => String(text || "").replace(/\b(\d{4})-(\d\d)-(\d\d)\b/g, "$3/$2/$1"); // dates inside a sentence
function xlsxSubtitle() {
  return `${shownName()} · ${scopePlace()} · made ${formatDate(today())} ${new Date().toTimeString().slice(0, 5)}`;
}
function xlsxDownload(name, aoa, opts = {}) {
  const title = String(name).replace(/_/g, " ");
  const lone = (r) => r && r.length === 1 && String(r[0] ?? "") !== "";
  const ownTitle = lone(aoa[0]); // the table already starts with its title
  const ownSub = ownTitle && lone(aoa[1]); // … and its own subtitle line
  const sheet = XLSX_STYLED.fromAoa(
    title.slice(0, 31),
    aoa,
    opts.plain
      ? { plain: true }
      : ownTitle
        ? ownSub
          ? {}
          : { subtitle: xlsxSubtitle() }
        : { title, subtitle: dayMonthYear(opts.subtitle) || xlsxSubtitle() },
  );
  const buf = (opts.plain ? XLSX_STYLED.build : reportExcel)({
    sheets: [...(opts.first || []), sheet, ...(opts.more || [])],
    financial: opts.financial,
    ...(opts.letter ? { letter: opts.letter } : {}),
  });
  saveFile(name.replace(/\s+/g, "_") + "_" + today() + ".xlsx", buf);
}
function expBar(name) {
  return `<div class="exp"><button class="btn sm sec" onclick='window.__x("${name}")'>${icon("download")} Excel</button><button class="btn sm sec" onclick='window.__p("${name}")'>${icon("download")} PDF</button>
    </div>`;
}
let _reportData = {};
function setReport(name, head, rows, extra) {
  _reportData[name] = { head, rows, extra };
}
// Report rows hold amounts already formatted for the screen ("1,234"). Excel gets them back as
// real numbers (so they add up and sort); PDF shows raw numbers with separators.
const asNumber = (v) =>
  typeof v === "string" && /^-?(0|[1-9]\d{0,2}(,\d{3})*|[1-9]\d*)(\.\d+)?$/.test(v.trim())
    ? Number(v.replace(/,/g, ""))
    : v;
window.__x = (name) => {
  const r = _reportData[name];
  if (!r) return;
  if (r.financial) {
    xlsxDownload(name, [r.head, ...r.rows], {
      financial: true,
      subtitle: r.extra + " · " + scopePlace(),
      first: r.sold ? [soldSheet(r.sold, r.period)] : [],
      more: [
        ...(r.stock ? [stockSheet(r.stock, r.period)] : []),
        ...(r.credit ? [creditSheet(r.credit)] : []),
      ],
    });
    return;
  }
  xlsxDownload(name, [r.head, ...r.rows.map((row) => row.map(asNumber))], {
    letter: reportHead(r.both),
  });
};
window.__p = (name) => {
  const r = _reportData[name];
  if (!r) return;
  const shown = r.rows.map((row) =>
    row.map((v, i) =>
      typeof v !== "number"
        ? v
        : r.financial
          ? stNumber(v, r.head[i] === "Qty" ? 9 : 2)
          : formatNumber(v),
    ),
  );
  pdfDownload(name, r.head, shown, r.extra, r.credit, r.sold, reportHead(r.both), r.stock);
};

/* ===== record helpers (the accounting itself is in the main process ledger) ===== */
function inStock() {
  return appData.products
    .filter(inBiz)
    .reduce((a, p) => a + (p.isService ? 0 : p.stockValue || 0), 0);
}
function saleRev(s) {
  return s.total;
}
function saleCOGS(s) {
  return s.lines.reduce((a, l) => a + l.qtyBase * (l.costAtSale || 0), 0);
}
function opdProdRev(o) {
  return (o.products || []).reduce((a, l) => a + l.amount, 0);
}
function opdTotal(o) {
  return o.total;
}

// Saved-entry list helpers: reversals in red, a "reverse" link on live entries.
const revStyle = (x) => (x.isReversal ? ' style="color:var(--danger)"' : "");
// Returns sit in the sales / purchases lists with x.table set ('sale_returns' / 'purchase_returns').
function revCell(table, x, label) {
  if (x.isReversal) return '<span class="chip danger">reversal</span>';
  if (x.reversedBy) return '<span class="chip warn">reversed</span>';
  if (!canReverse(x)) return "";
  const t = x.table || table,
    l = x.isReturn ? "return" : label || "";
  return `<button class="link" onclick="reverseModal('${t}',${x.id},'${escapeHtml(l)}')">reverse</button>`;
}
// The counter may reverse anything from the current month; the owner anything in an open
// month. A closed month is never reversed into (the main process enforces the same rule).
function canReverse(x) {
  if (viewOnly()) return false;
  if (+x.id >= 1e9) return false; // another branch's entry (owner-scope.js)
  const m = (x.date || "").slice(0, 7);
  if ((appData.meta.closed?.months || []).includes(m)) return false;
  return mode === "office" || m === today().slice(0, 7);
}
const isDayClosed = (d) => (appData.meta.closed?.days || []).includes(d);

// What a sales-list (or purchases-list) row is, in words.
function entryTag(x) {
  if (x.isReversal) return `${x.refNo} reversed`;
  return x.isReturn ? `${x.no} (return of ${x.returnNo})` : x.no;
}
// Quantity still returnable per line of an original sale / purchase (net of returns and their reversals).
function returnableLines(orig, list, lineKey, qtyKey) {
  const back = {};
  list
    .filter((r) => r.isReturn && r.returnOf === orig.id)
    .forEach((r) =>
      r.lines.forEach((l) => (back[l[lineKey]] = (back[l[lineKey]] || 0) - l[qtyKey])),
    );
  return orig.lines.map((l) => ({
    ...l,
    returnedQty: back[l.lineId] || 0,
    left: Math.round((l[qtyKey] - (back[l.lineId] || 0)) * 1000) / 1000,
  }));
}
async function printReceipt(table, id) {
  if (await call("printReceipt", table, id)) toast("🖨 Sent to printer");
}
// The same entry on A4, on the business letterhead (Pets Medic pad bands / Khosa Traders letterhead).
async function printInvoiceA4(table, id) {
  if (await call("printInvoiceA4", table, id)) toast("🖨 A4 copy sent to printer");
}
// OPD visit written onto the business's own pad (Pets Medic prescription pad / Khosa Traders pad).
async function printPrescription(id) {
  if (await call("printPrescription", id)) toast("🖨 Prescription sent to printer");
}
// The receipt button in saved lists: shows the 80 mm receipt first, Print sends it.
const RCPT = `${icon("receipt")}Receipt`;
async function previewReceipt(table, id) {
  const p = await call("receiptPreview", table, id);
  if (!p) return;
  openModal(`<div class="sb">
      <h3 class="u-m0">Receipt preview · 80 mm thermal</h3><button class="btn sm sec" onclick="closeModal()">Close</button>
    </div>
    <div class="rpaper" id="rpaper"></div>
    <div class="sb u-mt12"><span class="muted u-fs12">Esc closes</span>
      <div class="flex"><button class="btn sec" onclick="closeModal()">Close</button>${table === "opd" ? `<button class="btn sec" onclick="printPrescription(${id})" title="The visit written on the ${p.business === "khosa_traders" ? "Khosa Traders" : "Pets Medic"} pad (no prices)">${icon("file-earmark-medical")} Prescription</button>` : ""}<button class="btn sec" onclick="printInvoiceA4('${table}',${id})" title="An A4 copy on the business letterhead">${icon("file-earmark-text")} A4 copy</button><button class="btn" id="rpprint" onclick="closeModal();printReceipt('${table}',${id})">${icon("printer")} Print</button>
      </div>
    </div>`);
  // A shadow root keeps the receipt's own fonts and sizes away from the app's styles.
  const host = document.getElementById("rpaper"),
    root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>${p.css}*{scrollbar-width:none}</style>${p.body}`;
  setTimeout(() => document.getElementById("rpprint")?.focus(), 50);
}
function reverseModal(table, id, label) {
  openModal(`<h3>Reverse ${escapeHtml(label || table)} ${escapeHtml(recNo(table, id))}</h3>
    <p class="muted u-fs12">Posts a cancelling <b class="u-danger">minus entry</b> (the original stays)${["sales", "opd", "sale_returns", "purchases", "purchase_returns"].includes(table) ? " and puts the stock back as it was" : ""}.</p>
    <div class="row">
      <div class="fld"><label>Comment / reason (required)</label><input id="rvr" placeholder="why reversing" onkeydown="if(event.key==='Enter')doReverse('${table}',${id})"></div>
    </div>
    <div class="sb u-mt12"><span></span>
      <div class="flex"><button class="btn sec" onclick="closeModal()">Cancel</button><button class="btn" style="background:var(--danger)" onclick="doReverse('${table}',${id})">Post reversal</button>
      </div>
    </div>`);
  setTimeout(() => document.getElementById("rvr")?.focus(), 50);
}
async function doReverse(table, id) {
  const reason = document.getElementById("rvr").value.trim();
  if (!reason) {
    toast("Comment required");
    return;
  }
  if (await call("reverse", table, id, reason)) {
    closeModal();
    toast("✓ Reversal posted");
    await refresh();
    render();
  }
}

// The clock time, where there is a real one (an opening balance is only stamped at day's end).
const stmtTime = (r) => (r.old || r.refTable === "opening_entries" ? "" : r.datetime.slice(11, 16));
// Total taken on credit and total paid in the rows shown; a reversal takes its entry back out.
// Old Retail Plus rows that were never carried into these books are left out.
function stmtTotals(L) {
  const rows = L.history && !L.history.chained ? L.rows.filter((r) => !r.old) : L.rows;
  const sum = (plus, minus) =>
    rows.reduce((a, r) => a + (r.reversal ? -(r[minus] || 0) : r[plus] || 0), 0);
  return { credit: sum("increase", "decrease"), paid: sum("decrease", "increase") };
}
// One line saying where the old part of a statement comes from (L.history, src/db/fullledger.js).
function stmtHistoryNote(L) {
  const h = L.history;
  if (!h || !h.entries) return "";
  return h.chained
    ? `Includes ${h.entries} old entries from Retail Plus (account ${h.account}), up to ${formatDate(h.upTo)}. Its closing balance ${formatNumber(h.closing)} is the opening balance of these books, so the balance runs straight through.`
    : `The first ${h.entries} entries are the old Retail Plus ledger (account ${h.account}), shown for reference. Its balance ${formatNumber(h.closing)} was not brought into these books.`;
}
// The unpaid balance by days (15, 30 … 90+), at the foot of every ledger (src/db/slabs.js).
// Dr = the customer owes us, Cr = we owe them.
function slabTable(L) {
  if (!L.slabs) return "";
  const sup = L.party.type === "supplier";
  const side = (v) =>
    Math.abs(v) < 0.005
      ? "0"
      : `${stNumber(Math.abs(v))} <b class="${v > 0 === !sup ? "dr" : "cr"}">${v > 0 === !sup ? "Dr" : "Cr"}</b>`;
  const cols = [...L.slabs.columns, { label: "Slab Total", amount: L.slabs.total }];
  return `<table class="slabs"><thead><tr>${cols.map((c) => `<th>${escapeHtml(c.label)}</th>`).join("")}</tr></thead><tbody><tr>${cols.map((c) => `<td>${side(c.amount)}</td>`).join("")}</tr></tbody></table>`;
}
// The same slabs for a phone: a small grid, the total across the bottom (shown below 900px only).
function slabGrid(L) {
  if (!L.slabs) return "";
  const sup = L.party.type === "supplier";
  const side = (v) =>
    Math.abs(v) < 0.005
      ? '<span class="muted">0</span>'
      : `${stNumber(Math.abs(v))} <b class="${v > 0 === !sup ? "dr" : "cr"}">${v > 0 === !sup ? "Dr" : "Cr"}</b>`;
  return `<div class="slabboxes phoneonly">${L.slabs.columns.map((c) => `<div><span>${escapeHtml(c.label)}</span>${side(c.amount)}</div>`).join("")}<div class="slabtot"><span>Slab Total</span>${side(L.slabs.total)}</div></div>`;
}
// A statement on a phone: one card per entry (date, entry and balance on top, items, the amount
// in colour). The PC keeps the table; CSS shows one or the other. o.rows / o.up / o.down / o.when /
// o.tag let another list (partyAccount: bill and paid) use the same cards.
function stmtCards(L, itemsOf, inc, dec, o = {}) {
  const upOf = o.up || ((r) => r.increase),
    downOf = o.down || ((r) => r.decrease),
    whenOf = o.when || ((r) => formatDate(r.datetime) + (stmtTime(r) ? " · " + stmtTime(r) : ""));
  const card = (r) => {
    const up = upOf(r) || 0,
      down = downOf(r) || 0;
    return `<div class="scard${r.reversal ? " neg" : ""}">
      <div class="top"><div><b>${escapeHtml(r.ref)}</b>${r.reversal ? ' <span class="chip warn">reversal</span>' : ""}${o.tag ? o.tag(r) : ""}<div class="muted">${escapeHtml(whenOf(r))}</div></div><div class="bal"><span class="muted">Balance</span><b>${stNumber(r.balance)}</b></div></div>
      <div class="its">${itemsOf(r)}</div>
      <div class="amt">${up ? `<span class="up">${escapeHtml(inc)} ${stNumber(up)}</span>` : ""}${down ? `<span class="down">${escapeHtml(dec)} ${stNumber(down)}</span>` : ""}${r.user ? `<span class="muted u-fs11">by ${escapeHtml(r.user)}</span>` : ""}</div>
    </div>`;
  };
  return `<div class="scards phoneonly"><div class="muted u-fs11">Newest first</div>${
    [...(o.rows || L.rows)].reverse().map(card).join("") ||
    '<div class="empty">No entries yet.</div>'
  }<div class="scard bf"><span>Brought forward</span><b>${stNumber(L.broughtForward)}</b></div></div>`;
}
const safeName = (s) => String(s || "").replace(/[^\w .-]/g, "");
// The statement as an Excel table; returns the name the download buttons use.
function statementReport(L, from = "", to = "") {
  const name = "Statement " + safeName(L.party.name);
  const sup = L.party.type === "supplier";
  const T = stmtTotals(L);
  // Excel: one row for each item, the bill's own amounts on its first row
  const rows = L.rows.flatMap((r) => {
    const items = entryLines(r);
    const text = items.length ? "" : r.note;
    return (items.length ? items : [null]).map((l, i) => [
      r.datetime.slice(0, 10),
      stmtTime(r),
      r.ref,
      l ? l.name : text,
      l ? l.code : "",
      l ? l.qty : "",
      l ? l.price : "",
      l ? l.amount : "",
      !i && r.increase ? r.increase : "",
      !i && r.decrease ? r.decrease : "",
      i ? "" : r.balance,
    ]);
  });
  stReport(
    name,
    [
      "Date",
      "Time",
      "Entry",
      "Item",
      "Barcode",
      "Qty",
      "Price",
      "Amount",
      sup ? "We owe more" : "On credit",
      "Paid",
      "Balance",
    ],
    [["", "", "Brought forward", "", "", "", "", "", "", "", L.broughtForward], ...rows],
    `${bizName(L.party.business)}   ${from || "start"} to ${to || today()}   ${sup ? "Total purchases on credit" : "Total credit"} ${stNumber(T.credit)}   Paid ${stNumber(T.paid)}   Balance ${stNumber(L.balance)}${sup ? " (we owe)" : " (owes us)"}   Unpaid by days: ${L.slabs.columns.map((c) => `${c.label} ${stNumber(c.amount)}`).join(", ")}`,
  );
  return name;
}
// Straight to Excel, from any screen that shows an account.
async function statementExcel(id, from, to) {
  const L = await call("partyLedger", +id, { from: from || undefined, to: to || undefined });
  if (L) window.__x(statementReport(L, from, to));
}
async function partyLedgerModal(id, from = "", to = "") {
  if (from && to && from > to) [from, to] = [to, from];
  const L = await call("partyLedger", id, { from: from || undefined, to: to || undefined });
  if (!L) return;
  const sup = L.party.type === "supplier",
    inc = sup ? "We owe more" : "On credit",
    dec = "Paid";
  const T = stmtTotals(L);
  statementReport(L, from, to);
  window.__plDoc = { id, from, to };
  openModal(`<h3>Statement — ${escapeHtml(L.party.name)}</h3>
    <p class="muted u-fs12">${escapeHtml(bizName(L.party.business))} · ${sup ? "supplier: balance = what we owe them" : "customer: balance = what they owe us"} · negative = advance${L.party.phone ? " · " + escapeHtml(L.party.phone) : ""}</p>
    ${stmtHistoryNote(L) ? `<p class="hint u-fs12">${escapeHtml(stmtHistoryNote(L))}</p>` : ""}
    <div class="row">
      <div class="fld sm"><label>From</label><input id="plf" type="date" value="${from}"></div>
      <div class="fld sm"><label>To</label><input id="plt" type="date" value="${to}"></div>
      <div class="fld xs u-self-end">${searchBtn(`partyLedgerModal(${id},document.getElementById('plf').value,document.getElementById('plt').value)`, "plshow")}
      </div>
      <div class="fld" style="align-self:flex-end;flex:0 0 auto"><div class="seg" id="plquick"><button onclick="partyLedgerModal(${id},today().slice(0,8)+'01',today())">This month</button><button onclick="partyLedgerModal(${id},addDays(today(),-89),today())">Last 90 days</button><button onclick="partyLedgerModal(${id},today().slice(0,4)+'-01-01',today())">This year</button><button onclick="partyLedgerModal(${id})">All</button></div></div>
      <div class="fld u-self-end"><div class="exp"><button class="btn sm sec" onclick='window.__x("Statement ${escapeHtml(safeName(L.party.name))}")'>${icon("download")} Excel</button><button class="btn sm sec" onclick="statementPdf()" title="The ledger as an A4 page">${icon("filetype-pdf")} PDF</button></div></div>
    </div>
    <div class="kpi-row u-mt6" id="plfigs">
      <div class="kpi"><div class="l">${sup ? "Total on credit" : "Total credit given"}</div><div class="v s">${stMoney(T.credit)}</div></div>
      <div class="kpi"><div class="l">Total paid</div><div class="v s">${stMoney(T.paid)}</div></div>
      <div class="kpi ${L.balance > 0 ? "d" : ""}"><div class="l">${L.balance < 0 ? "Paid ahead" : sup ? "We owe now" : "Owes us now"}</div><div class="v s">${stMoney(Math.abs(L.balance))}</div></div>
    </div>
    ${stmtCards(L, (r) => (mode === "office" ? accountItems(r) : entryItems(r)), inc, dec)}
    <div class="tablewrap patable pconly u-mt6">
      <table id="pltable" class="stmt">
        <thead>
          <tr><th>Date &amp; time</th><th>Entry</th><th>Items</th><th class="n">${inc}</th><th class="n">${dec}</th><th class="n">Balance</th>
          </tr>
        </thead>
        <tbody>
          <tr class="muted"><td></td><td>Brought forward</td><td></td><td></td><td></td><td class="n">${stNumber(L.broughtForward)}</td>
          </tr>${L.rows
            .map(
              (
                r,
              ) => `<tr${r.reversal ? ' class="neg"' : ""}><td class="u-nowrap">${formatDate(r.datetime)}<div class="muted">${stmtTime(r)}</div></td><td>${escapeHtml(r.ref)}${r.reversal ? "<div>reversal</div>" : ""}</td><td>${mode === "office" ? accountItems(r) : entryItems(r)}${r.user ? `<div class="muted u-fs11">by ${escapeHtml(r.user)}</div>` : ""}</td><td class="n">${r.increase ? stNumber(r.increase) : ""}</td><td class="n">${r.decrease ? stNumber(r.decrease) : ""}</td><td class="n b">${stNumber(r.balance)}</td>
      </tr>`,
            )
            .join("")}
        </tbody>
      </table>
    </div>
    <div class="tablewrap pconly u-mt10" id="plslabs">${slabTable(L)}</div>
    ${slabGrid(L)}
    <div class="sb u-mt10"><span class="b">Balance: ${money(L.balance)}</span>
      <div class="flex">${mode === "office" && !sup ? `<button class="btn sec" title="Everything this customer bought, by product and by month" onclick="purchaseHistoryFor(${id})">${icon("bag-check")} Purchase history</button>` : ""}${mode === "office" && appData.meta.history ? `<button class="btn sec" title="This account in the old Retail Plus books" onclick="rpAccountFor(${id})">${icon("clock-history")} Retail Plus</button>` : ""}<button class="btn sec" onclick="printStatement(${id},'${escapeHtml(from)}','${escapeHtml(to)}')">${icon("printer")} Print statement</button><button class="btn sec" onclick="closeModal()">Close</button>
      </div>
    </div>`);
  document.getElementById("modal").classList.add("wide");
}
// The ledger page (owner's template, both businesses; src/main/rpformat.js): the same page is
// printed, saved as PDF or saved as a picture.
async function printStatement(id, from, to) {
  if (await call("printStatement", +id, { from: from || undefined, to: to || undefined }))
    toast("🖨 Sent to printer");
}
async function saveLedger(action, id, from, to) {
  const p = party(+id);
  const name = `${p?.type === "supplier" ? "Supplier" : "Customer"} Ledger ${p?.name || ""} ${formatDate(today()).replace(/\//g, "-")}`;
  const opts = { from: from || undefined, to: to || undefined, name };
  const file = await call(action, +id, opts);
  if (file && file !== true)
    toast(`✓ ${action === "ledgerPdf" ? "PDF" : "Picture"} saved: ${file}`, 4000);
}
async function statementPdf(
  id = window.__plDoc?.id,
  from = window.__plDoc?.from,
  to = window.__plDoc?.to,
) {
  await saveLedger("ledgerPdf", id, from, to);
}
async function statementPicture(id, from, to) {
  await saveLedger("ledgerPicture", id, from, to);
}

/* ===== MODE ===== */
let mode = "counter",
  cSub = "sale";
// Which business the counter is working for. Everything on the counter (products, customers,
// suppliers, expenses, vouchers, today's figures) follows it.
// counterBusiness() = the business this PC's counter works for (Settings → This PC; the counter
//   cannot change it).
// shownBusiness() = the business on screen: the counter's at the counter (for a web admin, the one
//   picked in the dashboard: posBiz), Admin's chosen view in Admin.
const counterBusiness = () => appData.meta.counterBusiness || "pets_medic";
const shownBusiness = () =>
  mode === "office" ? bizF || viewBiz || counterBusiness() : posBiz() || counterBusiness();
// The same in words; a report about all businesses says so.
const shownName = () => (mode === "office" && !bizF ? ALL_NAME : bizName(shownBusiness()));
const isKT = () => shownBusiness() === "khosa_traders";
// Khosa Traders is one company with no branches (owner, 2026-12-19): its admin pages offer no
// branch choice, no "Send to branch" and no Branches & group page.
// This PC's name on the pages of the business shown: The Pets Medic never says Khosa Traders.
const placeName = (business = shownBusiness()) =>
  appData.meta.places?.[business] || appData.meta.branch;
const hasBranches = () => bizF !== "khosa_traders";
// The owner sets it in Settings → Branches; the counter cannot change it.
// Counter menus per business. Khosa Traders is a distributor: no OPD, orders come first.
// [screen, label, colour class, daily?] — daily screens sit on the bar, the rest under "More".
const COUNTER_ACTS = {
  pets_medic: [
    ["sale", "Sale", "", 1],
    ["opd", "OPD", "opd", 1],
    ["expense", "Expense", "exp", 1],
    ["recovery", "Recovery", "", 1],
    ["summary", "Today", "", 1],
    ["stock", "Stock", "", 1],
    ["accounts", "Accounts", ""],
    ["reminders", "Reminders", ""],
    ["transfers", "Transfers", ""],
  ],
  khosa_traders: [
    ["sale", "Orders", "", 1],
    ["expense", "Expense", "exp", 1],
    ["summary", "Today", "", 1],
    ["accounts", "Accounts", "", 1],
    ["stock", "Stock", "", 1],
    ["reminders", "Reminders", "", 1], // with the alerts bell
  ],
};
// Screens with no menu entry of their own, reached from another screen (owner, 2026-12-07:
// "Accounts is enough" — Supplier payment opens from Accounts → Suppliers → Pay).
// Khosa Traders (owner, 2026-12-08): Recovery is merged into Accounts too. Its bar has no Recovery
// tab; the Accounts tab (and F6) opens on "Receive payment", with Customers and Suppliers beside it.
// The Pets Medic counter keeps its own Recovery tab.
// Orders (owner, 2026-12-08, third and final shape): the tab is called Orders and IS the invoice
// screen (cSub "sale"): pick the customer, add the items, then "Save as order" (noted, nothing
// posted) or "Save invoice" (goods go out, posts the sale). Open customer orders are listed on it.
// Orders to suppliers open from the Stock tab (the alerts are there). F1 and F4 both open Orders.
// Accounts is Customers | Suppliers; a row opens that account's page (cSub "recovery" / "suppay"
// with acOpen = the party), where the payment is recorded beside the statement. F6 = Accounts.
const COUNTER_SUB_OF = { suppay: "accounts", recovery: "accounts", orders: "stock" };
const counterHas = (id) => COUNTER_ACTS[shownBusiness()].some((a) => a[0] === id);
// the menu entry a screen belongs to (its own, or the screen it is opened from)
const counterMenuOf = (id) => (counterHas(id) ? id : COUNTER_SUB_OF[id] || id);
// What the signed-in account may do (web version: src/access/permissions.json). The back end checks
// the same permissions; here they only decide what is shown. Null = a PIN login: everything.
const can = (...any) => !authInfo?.permissions || any.some((p) => authInfo.permissions.includes(p));
const COUNTER_NEEDS = {
  sale: ["counter.sale"],
  opd: ["counter.opd"],
  expense: ["counter.expense"],
  recovery: ["counter.recovery", "counter.accounts"],
  summary: ["counter.today"],
  stock: ["counter.stock"],
  accounts: ["counter.accounts"],
  suppay: ["counter.accounts"],
  orders: ["counter.stock", "counter.accounts"],
  reminders: ["counter.reminders"],
  transfers: ["counter.transfers"],
};
// The owner's look-only login: every figure, nothing to change. The server refuses the rest
// (src/main/access.js LOOK); styles/viewonly.css hides the buttons.
const viewOnly = () => !!authInfo?.viewOnly;
const canScreen = (id) =>
  can(...(COUNTER_NEEDS[id] || [])) ||
  // Khosa Traders has no Recovery tab: payments are received inside Accounts
  (id === "accounts" && recoveryInAccounts() && can("counter.recovery"));
const counterActs = () => COUNTER_ACTS[shownBusiness()].filter((a) => canScreen(a[0]));
const ordersOnSale = () => shownBusiness() === "khosa_traders";
const recoveryInAccounts = () => !counterHas("recovery");
// what a tab opens: where Recovery is merged, Accounts starts on Receive payment
const counterOpens = (id) => id;
const fkeyOf = (id) =>
  FKEYS[id] || (id === "accounts" && recoveryInAccounts() ? FKEYS.recovery : "");
function openCounter(id) {
  if (id === "accounts" && recoveryInAccounts()) acKind = "customer"; // Accounts opens on Customers
  cSub = counterOpens(id);
  render();
  refreshQuietly();
}
// Several people can work on the same books (web version, or the owner and the counter): when a
// tab is opened, fetch the books again and redraw if someone else saved something meanwhile.
// Nothing typed since the tab opened is thrown away: then the screen is left as it is.
let quietRefreshSeq = 0;
async function refreshQuietly() {
  const seq = ++quietRefreshSeq,
    screen = cSub,
    before = appData?.meta?.booksVersion;
  let typed = false;
  const mark = () => (typed = true);
  document.addEventListener("input", mark, true);
  try {
    await refresh();
  } finally {
    document.removeEventListener("input", mark, true);
  }
  if (seq !== quietRefreshSeq || typed || screen !== cSub || mode !== "counter") return;
  if (before === undefined || appData?.meta?.booksVersion === before) return;
  if (document.getElementById("modalbg")?.classList.contains("show")) return;
  render();
}
// One key per daily counter screen (F2 = product search, F9 = save).
const FKEYS = {
  sale: "F1",
  opd: "F3",
  orders: "F4",
  expense: "F5",
  recovery: "F6",
  summary: "F7",
};
// Owner side: one sidebar in three groups. [label, office tab, report group (Reports pages only)]
// The admin menu (owner, 2026-12-08, "too much tabs, too much data"): six pages about the ONE
// business being shown, under its switch. Directly above Day book (owner, 2026-12-12): user
// management, then the branch list and group comparison.
// Pages that used to have their own menu line now live inside these:
// day-end, vouchers and exceptions in Day book; money owed, bank receipts and account alerts in
// Sales & insights. Customers, suppliers, staff and salaries are under User management.
const ONAV = [
  [
    "",
    [
      // order chosen by the owner (2026-12-15)
      ["Owner report", "OwnerReport"],
      ["Day book", "DayBook"],
      ["Sales & insights", "Reports", "sales"],
      ["Stock management", "Stock"],
      ["Financial statements", "Reports", "profit"],
    ],
    "biz",
  ],
  [
    "",
    [
      // the last word: the dropdown this line sits in (owner, 2026-12-12)
      ["Users & roles", "Users", "", "User management"],
      ["Customers & suppliers", "Parties", "", "User management"],
      ["Staff & salaries", "Staff", "", "User management"],
    ],
    "all",
  ],
  // then all branches together, and Settings at the very bottom (owner, 2026-12-15)
  [
    "",
    [
      ["Branches & group", "Group"],
      ["Settings", "Settings"],
    ],
    "allEnd",
  ],
];
// The long explanations on the admin pages (class "help") stay hidden until ? in the header is
// pressed: the owner wants simple screens (2026-12-19). Warnings and figures never get that class.
function toggleHelp() {
  const on = document.body.classList.toggle("showhelp");
  document.getElementById("helpBtn").setAttribute("aria-pressed", on);
}
const USER_PERMISSIONS = [
  "users.view",
  "users.create",
  "users.update",
  "users.delete",
  "roles.manage",
];
// The online head office (owner, 2026-12-16) has no books of its own, only what the branches
// send: just the pages that read every branch are offered there.
const HEAD_OFFICE_PAGES = ["OwnerReport", "DayBook", "Group", "Users", "Settings"];
const headOffice = () => !!appData?.meta?.headOffice;
// May this account see that branch's figures? (null = all; the server leaves the others out)
const seesBranch = (code) =>
  !appData?.meta?.seesBranches || appData.meta.seesBranches.includes(code);
// May this account open the admin page (and, for Reports, the group of reports)?
function canPage(tab, grp) {
  if (headOffice() && !HEAD_OFFICE_PAGES.includes(tab)) return false;
  if (tab === "Users") return !!authInfo?.permissions && can(...USER_PERMISSIONS);
  if (
    tab === "Group" &&
    !hasBranches() &&
    (headOffice() ||
      can("admin.daybook", "admin.ownerreport", "admin.stock", "admin.sales", "admin.settings"))
  )
    return false;
  if (tab === "Reports") return can(grp === "profit" ? "admin.statements" : "admin.sales");
  if (tab === "Staff") return can("admin.settings", "admin.staff");
  const needs = {
    DayBook: "admin.daybook",
    OwnerReport: "admin.ownerreport",
    Products: "admin.stock",
    Stock: "admin.stock",
    Group: "admin.group",
    Parties: "admin.settings",
    Settings: "admin.settings",
  }[tab];
  return needs ? can(needs) : can();
}
const navItems = (zone) =>
  ONAV.filter((g) => g[2] === zone)
    .map(([label, items, z]) => [label, items.filter((it) => canPage(it[1], it[2])), z])
    .filter((g) => g[1].length);
// Old page names still used by links and buttons: where each one lives now.
const OMOVED = {
  Dashboard: () => (oTab = "DayBook"),
  Products: () => ((oTab = "Stock"), (skTab = "products")),
  Alerts: () => ((oTab = "Reports"), (rTab = "alerts")),
  // the branches are the clinics': a link from Khosa Traders moves the view to The Pets Medic
  Branches: () => (
    (bizF = onlyBusiness() || "pets_medic"),
    (oTab = "Group"),
    (grpTab = "branches")
  ),
  Combined: () => ((bizF = onlyBusiness() || "pets_medic"), (oTab = "Group"), (grpTab = "all")),
};
const reportGroup = () => (REPORT_GROUPS.find((g) => g[2].some((t) => t[0] === rTab)) || [])[0];
const navOn = (it) => it[1] === oTab && (!it[2] || reportGroup() === it[2]);
// The User management dropdown: open while one of its pages is shown, else as the person left it.
let navMenuOpen = null;
const navMenuShown = (items) => navMenuOpen ?? items.some(navOn);
function toggleNavMenu(btn) {
  navMenuOpen = btn.getAttribute("aria-expanded") !== "true";
  btn.setAttribute("aria-expanded", navMenuOpen);
  btn.nextElementSibling.hidden = !navMenuOpen;
}
function openOwnerPage(tab, grp) {
  oTab = tab;
  if (OMOVED[tab]) OMOVED[tab]();
  else if (tab === "Reports" && grp === "daily") {
    oTab = "DayBook";
    dbView = "dayend";
  } else if (tab === "Reports" && grp === "owed") {
    rTab = "custhist"; // the customers' balances
  } else if (grp) {
    const g = REPORT_GROUPS.find((x) => x[0] === grp);
    if (g && !g[2].some((t) => t[0] === rTab)) rTab = g[2][0][0];
  }
  if (ONAV.some((g) => g[1].some((it) => it[1] === oTab && it[3]))) navMenuOpen = true;
  render();
}
function moreMenu(btn) {
  const m = document.getElementById("moremenu");
  if (m) {
    m.remove();
    return;
  }
  const r = btn.getBoundingClientRect();
  const menu = makeElement(
    `<div id="moremenu" class="moremenu" style="top:${r.bottom + 4}px;left:${Math.min(r.left, innerWidth - 230)}px">${counterActs()
      .filter((a) => !a[3])
      .map(
        (a) =>
          `<button class="${counterMenuOf(cSub) === a[0] ? "on" : ""}" onclick="document.getElementById('moremenu')?.remove();openCounter('${a[0]}')">${a[1]}</button>`,
      )
      .join("")}</div>`,
  );
  document.body.appendChild(menu);
  setTimeout(
    () =>
      document.addEventListener("click", function off(e) {
        if (!menu.contains(e.target)) {
          menu.remove();
          document.removeEventListener("click", off);
        }
      }),
    0,
  );
}
async function toggleMode() {
  if (authInfo?.required) return mode === "office" ? openPos() : openDashboard();
  if (mode === "office") {
    await call("lock");
    mode = "counter";
    cSub = "sale";
    await refresh();
    render();
    return;
  }
  openModal(`<h3>Admin login</h3><input id="pin" type="password" inputmode="numeric" placeholder="PIN" style="font-size:18px;text-align:center;letter-spacing:4px" onkeydown="if(event.key==='Enter')tryPin()">
    <div class="sb u-mt12"><span></span>
      <div class="flex"><button class="btn sec" onclick="closeModal()">Cancel</button><button class="btn" onclick="tryPin()">Open</button>
      </div>
    </div>`);
  setTimeout(() => document.getElementById("pin")?.focus(), 50);
}
async function tryPin() {
  const ok = await call("unlock", document.getElementById("pin").value);
  if (ok === true) {
    mode = "office";
    oTab = "OwnerReport";
    bizF = counterBusiness(); // the owner starts on this PC's business and may switch the view
    closeModal();
    await refresh();
    render();
  } else toast("Wrong PIN");
}
// The online head office has no counter: someone who may see the dashboard goes there, anyone
// else is told that entries are made on the branch PCs.
function headOfficeDoor(bar, v) {
  if (authInfo?.canManage) {
    openDashboard();
    return;
  }
  bar.appendChild(
    makeElement(
      `<header class="chead"><div class="cbrand"><div><div class="bn">Online dashboard</div><div class="brn">All branches</div></div></div><span class="sp"></span>${authInfo?.required ? `<button type="button" class="obtn" onclick="signOutOfApp()">Sign out</button>` : ""}</header>`,
    ),
  );
  v.appendChild(
    makeElement(
      `<div class="card u-mt12"><h3>${icon("cloud-check")} This is the online dashboard</h3><p>It shows what the branches send. Sales, OPD and expenses are entered on the branch PCs, which keep working without internet.</p><p class="muted">Your account has no dashboard pages. Ask an Admin to give your role the dashboard pages you need.</p></div>`,
    ),
  );
}
// Bumped on every render, so a screen that is still loading can tell it has been replaced.
let renderSeq = 0;
// Phones and tablets (below 900px, responsive.css): the admin menu is a drawer opened by ☰.
function toggleSide(open) {
  const on = open === undefined ? !document.body.classList.contains("side-open") : !!open;
  document.body.classList.toggle("side-open", on);
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && document.body.classList.contains("side-open")) toggleSide(false);
});
// A tab row that scrolls sideways (phones, scrollbars hidden) keeps its selected tab in sight.
// Phones and tablets: no table is cut off or slides sideways (owner, 2026-12-20). A table first
// gets tighter cells; when its columns still do not fit, every row becomes a small card: the
// column's name in grey, its value under it (table.ascards in responsive.css).
function fitPhoneTables() {
  const small = window.innerWidth < 900;
  document.querySelectorAll("#view table, #modal table").forEach((t) => {
    const last = t.rows[t.rows.length - 1],
      key = [window.innerWidth, t.parentElement.clientWidth, t.rows.length].join(":");
    if (t.dataset.fit === key && (!last || last.dataset.fit)) return;
    t.dataset.fit = key;
    t.classList.remove("tight", "ascards");
    if (!small || !t.clientWidth) return;
    for (const r of t.rows) r.dataset.fit = "1";
    markColumns(t);
    if (fitsBox(t)) return;
    t.classList.add("tight");
    if (fitsBox(t) || !labelCells(t)) return;
    t.classList.remove("tight");
    t.classList.add("ascards");
  });
}
// the table, or the box around it that would have to slide sideways
function fitsBox(t) {
  if (t.scrollWidth > t.clientWidth + 2) return false;
  const room = t.parentElement,
    pad = getComputedStyle(room);
  return (
    t.offsetWidth <=
    room.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight) + 2
  );
}
// long text keeps a readable width (.fitw), short text stays on one line (.fitn)
function markColumns(t) {
  const longest = [];
  for (const r of t.rows)
    [...r.cells].forEach((c, i) => {
      if (c.colSpan === 1) longest[i] = Math.max(longest[i] || 0, c.textContent.trim().length);
    });
  for (const r of t.rows)
    [...r.cells].forEach((c, i) => {
      if (c.colSpan > 1 || c.querySelector("input, select, textarea")) return;
      c.classList.toggle("fitw", longest[i] > 22);
      c.classList.toggle("fitn", longest[i] <= 16);
    });
}
// gives each cell its column's name; false = a table that cannot be drawn as cards
function labelCells(t) {
  const first = t.rows[0];
  if (!t.tHead && t.rows.length > 1 && [...first.cells].every((c) => c.tagName === "TH"))
    t.createTHead().append(first); // a heading row that was written without its <thead>
  const head = t.tHead ? t.tHead.rows : [];
  if (head.length > 1 || t.querySelector("table, [rowspan]")) return false;
  const names = [];
  for (const h of head[0]?.cells || [])
    for (let n = 0; n < h.colSpan; n++)
      names.push(n || h.textContent.trim() === "Rs" ? "" : h.textContent.trim());
  for (const r of t.rows) {
    if (r.parentElement === t.tHead) continue;
    let at = 0;
    for (const c of r.cells) {
      c.dataset.l = c.colSpan > 1 ? "" : names[at] || "";
      c.classList.toggle("nothing", !c.children.length && !c.textContent.trim());
      at += c.colSpan;
    }
  }
  return true;
}

// No scroll bar at the side (owner, 2026-12-20): one arrow up and one arrow down in the corner
// instead. They move the pop-up when one is open, otherwise the page, and each shows only while
// there is something more in its direction.
function scrollBox() {
  const cover = document.getElementById("modalbg");
  if (!cover.classList.contains("show")) return document.scrollingElement;
  const win = document.getElementById("modal");
  return win.scrollHeight - win.clientHeight > 4 && getComputedStyle(win).overflowY !== "visible"
    ? win
    : cover;
}
function scrollArrows() {
  const box = scrollBox(),
    left = box.scrollHeight - box.clientHeight;
  document.getElementById("goup").hidden = left < 40 || box.scrollTop < 8;
  document.getElementById("godown").hidden = left < 40 || box.scrollTop > left - 8;
}
/** Puts the cursor in a box so a person at a PC can type at once. Not on a phone or tablet: there it
    opens the keyboard over the page. */
const touchScreen = () => matchMedia("(pointer: coarse) and (max-width: 899px)").matches;
function focusBox(box) {
  if (!touchScreen()) box?.focus();
}
function scrollStep(dir) {
  const box = scrollBox();
  box.scrollBy({ top: dir * box.clientHeight * 0.8, behavior: "smooth" });
}
document.addEventListener("scroll", scrollArrows, true);

let fitTimer = 0;
function fitScreen() {
  clearTimeout(fitTimer);
  fitTimer = setTimeout(() => {
    fitPhoneTables();
    scrollHints();
    scrollArrows();
  }, 60);
}
new MutationObserver(fitScreen).observe(document.getElementById("shell"), {
  childList: true,
  subtree: true,
});
new MutationObserver(fitScreen).observe(document.getElementById("modalbg"), {
  childList: true,
  subtree: true,
  attributes: true,
  attributeFilter: ["class"],
});
window.addEventListener("resize", fitScreen);

// Tab rows that slide sideways (phones): an arrow at an edge that has more tabs past it.
const HINT_ROWS = ".seg.groups, .ctabs";
function scrollHints() {
  document.querySelectorAll(HINT_ROWS).forEach((row) => {
    const more = row.scrollWidth - row.clientWidth > 2;
    row.classList.toggle("more-l", more && row.scrollLeft > 2);
    row.classList.toggle("more-r", more && row.scrollLeft + row.clientWidth < row.scrollWidth - 2);
    if (more && !row.style.getPropertyValue("--hintbg")) {
      // the arrow's fade uses the colour behind the row
      let p = row.parentElement,
        bg = "";
      while (p && (!bg || bg === "rgba(0, 0, 0, 0)" || bg === "transparent")) {
        bg = getComputedStyle(p).backgroundColor;
        p = p.parentElement;
      }
      row.style.setProperty("--hintbg", bg || "#fff");
    }
  });
}
document.addEventListener(
  "scroll",
  (e) => {
    if (e.target.matches?.(HINT_ROWS)) scrollHints();
  },
  true,
);
// tapping the arrow slides the row about two thirds of its width
document.addEventListener(
  "click",
  (e) => {
    const row = e.target.closest?.(HINT_ROWS);
    if (!row) return;
    const r = row.getBoundingClientRect();
    let dir = 0;
    if (row.classList.contains("more-r") && e.clientX > r.right - 34) dir = 1;
    else if (row.classList.contains("more-l") && e.clientX < r.left + 34) dir = -1;
    if (!dir) return;
    e.preventDefault();
    e.stopPropagation();
    row.scrollBy({ left: dir * row.clientWidth * 0.66, behavior: "smooth" });
  },
  true,
);
window.addEventListener("resize", () => setTimeout(scrollHints, 80));

function revealActiveTabs() {
  document.querySelectorAll(".seg.groups, .pills, .ctabs").forEach((row) => {
    const on = row.querySelector("button.on");
    if (!on || row.scrollWidth <= row.clientWidth) return;
    const left =
      on.getBoundingClientRect().left - row.getBoundingClientRect().left + row.scrollLeft;
    if (left < row.scrollLeft || left + on.offsetWidth > row.scrollLeft + row.clientWidth)
      row.scrollLeft = Math.max(0, left - 12);
  });
  scrollHints();
}
function render() {
  if (!appData) return;
  scopePrepare();
  setTimeout(revealActiveTabs, 60);
  setTimeout(revealActiveTabs, 500); // owner pages draw after reading the books
  renderSeq++;
  const side = document.getElementById("side"),
    bar = document.getElementById("bar"),
    v = document.getElementById("view");
  document.body.classList.toggle("office", mode === "office");
  document.body.classList.toggle("kt", isKT());
  document.body.classList.toggle("viewonly", viewOnly());
  document.body.classList.remove("auth-page");
  toggleSide(false); // picking a page (or anything that redraws) closes the phone menu drawer
  side.innerHTML = "";
  bar.innerHTML = "";
  v.innerHTML = "";
  const clockNow = () =>
    new Date().toLocaleString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      day: "2-digit",
      month: "short",
    });
  if (mode === "counter" && headOffice()) return headOfficeDoor(bar, v);
  if (mode === "counter") {
    const acts = counterActs();
    // a screen opened from inside another one (Supplier payment, from Accounts) counts as its parent
    if (!canScreen(cSub) || !acts.some((a) => a[0] === counterMenuOf(cSub)))
      cSub = acts[0]?.[0] || "";
    const menuSub = counterMenuOf(cSub);
    const extra = acts.find((a) => a[0] === menuSub && !a[3]);
    // a cashier has the tabs only: POS and Dashboard would open two of those same tabs (owner, 2026-12-12)
    const sessionButtons = authInfo?.required
      ? `${authInfo.canManage ? '<button type="button" id="modeBtn" class="obtn" onclick="openDashboard()">Dashboard</button>' : ""}${accountButton()}<button type="button" class="obtn" onclick="signOutOfApp()">Sign out</button>`
      : `${personChip()}<button id="modeBtn" class="obtn" onclick="toggleMode()">Admin</button>`;
    bar.appendChild(
      makeElement(`<header class="chead">
        <div class="cbrand"><img class="lg" src="${LETTERHEAD.brand(shownBusiness()).logo}" alt="">
          <div>
            <div class="bn" id="bizName">${escapeHtml(bizName(shownBusiness()))}</div>
            <div class="brn" id="branchLabel">${lockMark()}${escapeHtml(placeName())}</div>
          </div>
        </div>
      <nav class="ctabs" aria-label="Counter screens">${acts
        .filter((a) => a[3])
        .map(
          (a, i) =>
            `<button class="${menuSub === a[0] ? "on" : ""}" title="${fkeyOf(a[0]) ? fkeyOf(a[0]) + " or " : ""}Alt+${i + 1}" onclick="openCounter('${a[0]}')">${a[0] === "reminders" ? icon("bell") + " " : ""}${a[1]}${a[0] === "reminders" ? '<span class="belln" id="bellN" hidden></span>' : ""}${fkeyOf(a[0]) ? `<span class="fk">${fkeyOf(a[0])}</span>` : ""}</button>`,
        )
        .join("")}
        ${acts.some((a) => !a[3]) ? `<button class="${extra ? "on" : ""}" onclick="event.stopPropagation();moreMenu(this)">${extra ? extra[1] : "More"} ▾</button>` : ""}</nav>
      <span class="sp"></span><button type="button" class="obtn findbtn" id="findBtn" title="Find an invoice, order or payment by its number (Ctrl+K)" aria-label="Find by number" onclick="findDocModal()">${icon("search")}</button><span id="clock" class="clock">${clockNow()}</span>${sessionButtons}</header>`),
    );
    // staff logins on and nobody chosen yet: ask who is working first (staff.js)
    if (needLogin()) {
      loginScreen(v);
      return;
    }
    if (!cSub) {
      v.appendChild(
        makeElement(
          '<div class="scr"><div class="empty">Your role has no screens for this business. Ask an Admin.</div></div>',
        ),
      );
      return;
    }
    counter(v);
    // the Reminders bell (Khosa Traders): worked out in the background, again after a posting
    if (acts.some((a) => a[0] === "reminders" && a[3])) {
      drawBell();
      if (!alertsReady()) setTimeout(loadAlerts, 300);
    }
  } else {
    // a link or button can point at a page this account may not open: show its first page instead
    if (!canPage(oTab, reportGroup())) {
      const first = [...navItems("biz"), ...navItems("all"), ...navItems("allEnd")].flatMap(
        (g) => g[1],
      )[0];
      if (!first) return showSignIn("This account has no pages. Ask an Admin to check its role.");
      oTab = first[1];
      if (first[2]) rTab = REPORT_GROUPS.find((g) => g[0] === first[2])[2][0][0];
      scopePrepare();
    }
    const ready = scopeReady();
    const stockP = (ownData || appData).products.filter(
        (p) => !p.isService && p.active && inBiz(p),
      ),
      lowN = stockP.filter((p) => p.qty <= lowOf(p)).length;
    // stock the cashier added, whose purchase price is still to be entered
    const newN = ((ownData || appData).stockReceipts || []).filter(
      (r) => r.status === "pending" && inBiz(r),
    ).length;
    const badge = (it) =>
      it[1] !== "Stock"
        ? ""
        : (newN ? `<span class="nb new" title="stock added by the cashier">+${newN}</span>` : "") +
          (lowN ? `<span class="nb" title="low or out of stock">${lowN}</span>` : "");
    const comparing = oTab === "Group" && grpTab === "all";
    const line = (it) =>
      `<button class="${navOn(it) ? "on" : ""}" onclick="openOwnerPage('${it[1]}','${it[2] || ""}')"><span>${it[0]}</span>${badge(it)}</button>`;
    // lines with the same dropdown name sit together under one button that opens and closes them
    const lines = (items) =>
      items
        .map((it, i) => {
          if (!it[3]) return line(it);
          if (items[i - 1]?.[3] === it[3]) return "";
          const sub = items.filter((x) => x[3] === it[3]);
          const open = navMenuShown(sub);
          return `<button type="button" class="navmenu${sub.some(navOn) ? " has" : ""}" aria-expanded="${open}" onclick="toggleNavMenu(this)"><span>${it[3]}</span>${icon("chevron-down")}</button><div class="navsub"${open ? "" : " hidden"}>${sub.map(line).join("")}</div>`;
        })
        .join("");
    const group = ([g, items]) => `<div class="sgrp">
          ${g ? `<div class="sgt">${g}</div>` : ""}${lines(items)}
        </div>`;
    side.innerHTML = `<div class="sbrand"><img class="lg" src="${LETTERHEAD.brand(shownBusiness()).logo}" alt="">
        <div>
          <div class="bn">${escapeHtml(shownName())}</div>
          <div class="brn">${headOffice() ? "Online dashboard · all branches" : `Admin · ${lockMark()}${escapeHtml(placeName())}`}${appData.meta.person && appData.meta.logins ? " · " + escapeHtml(appData.meta.person.name) : ""}</div>
        </div>
      </div>
      <div class="szone biz${comparing ? " dim" : ""}" id="zoneBiz">
        <div id="zoneAll">${navItems("all").map(group).join("")}</div>
        ${navItems("biz").map(group).join("")}
        <div id="zoneAllEnd">${navItems("allEnd").map(group).join("")}</div>
      </div>
      ${authInfo?.required ? "" : '<span class="sp"></span><button id="modeBtn" class="sback" onclick="toggleMode()">Back to counter</button>'}`;
    const cur = ONAV.flatMap((g) => g[1]).find(navOn);
    const pick = scopeSelect();
    bar.appendChild(
      makeElement(`<header class="ohead">
        <button type="button" class="hamb" aria-label="Menu" title="Menu" onclick="toggleSide()">${icon("list")}</button>
        <h1>${escapeHtml(cur ? cur[0] : oTab)}</h1><span class="obiz ${comparing ? "all" : ""}" id="obiz"${oTab === "Users" || pick ? " hidden" : ""}>${comparing ? "Both businesses" : escapeHtml(shownName())}</span>${pick}<span class="sp"></span><label class="gsbox"${appData.meta.office ? "" : " hidden"} title="Find a customer, supplier, product, invoice, order or payment number (Ctrl+K)">${icon("search")}<input id="gsearch" type="search" autocomplete="off" placeholder="Search name, product or number…" value="${escapeHtml(adminSearchText)}" oninput="gsDraw()" onfocus="gsDraw()" onkeydown="gsKey(event)"></label><button type="button" class="helpbtn" id="helpBtn" title="Show or hide the help texts" aria-label="Help" aria-pressed="${document.body.classList.contains("showhelp")}" onclick="toggleHelp()">?</button><span id="clock" class="clock">${clockNow()}</span>${authInfo?.required ? `<span class="oacts">${authInfo.canCounter && !headOffice() ? `<button type="button" id="modeBtn" class="btn pos-shortcut" onclick="openPos()">${icon("cart3")} POS</button>` : ""}${accountButton()}<button type="button" class="obtn" onclick="signOutOfApp()">Sign out</button></span>` : ""}</header>`),
    );
    if (ready) return office(v);
    // the chosen books are being put together: the page is drawn as soon as they are here
    v.innerHTML = '<div class="scr"><div class="card muted waiting">Reading the books…</div></div>';
    const seq = renderSeq;
    scopeLoad().then((ok) => {
      if (seq !== renderSeq) return;
      if (ok) return render();
      v.innerHTML =
        '<div class="scr"><div class="card">Could not read these books. <button class="btn sec sm" onclick="render()">Try again</button></div></div>';
    });
  }
}

window.addEventListener("DOMContentLoaded", () => startApp());
// At start: a PC clock earlier than the last saved entry would date new entries wrongly.
async function clockWarning() {
  const r = await window.db.clockCheck?.();
  if (!r || !r.ok || !r.data.behind) return;
  const c = r.data;
  await askConfirm(
    `The PC clock says ${formatDate(c.now.slice(0, 10))} ${c.now.slice(11)}, but the last entry was saved at ${formatDate(c.last.slice(0, 10))} ${c.last.slice(11)}.\n\nSet the correct date and time in Windows before saving anything. Entries saved now would carry the wrong date, and the owner's report will show this.`,
    { title: "The PC date and time look wrong", ok: "I understand", cancel: "Close" },
  );
}

/* ---- Reorder planning (no cost figures, so the counter may use it too) ----
   For each stocked product of a business: how much went out in the last `days` days (sales,
   OPD medicines, net of returns), how many days the stock on hand will last at that rate,
   and how much to order to cover `cover` days. Low-alert products are always topped up to
   twice their alert level. The supplier is whoever we last bought it from. */
function stockPlan(business, { days = 30, cover = 30 } = {}) {
  const since = addDays(today(), -days);
  const out = new Map(),
    lastOut = new Map(),
    lastSup = new Map();
  const count = (date, productId, quantity) => {
    if (date >= since) out.set(productId, (out.get(productId) || 0) + quantity);
    if (quantity > 0 && (lastOut.get(productId) || "") < date) lastOut.set(productId, date);
  };
  for (const s of appData.sales)
    if (s.business === business) for (const l of s.lines) count(s.date, l.productId, l.qtyBase);
  for (const o of appData.opd)
    if (o.business === business) for (const l of o.products) count(o.date, l.productId, l.qtyBase);
  for (const p of appData.purchases)
    if (p.business === business && !p.isReturn && !p.isReversal && p.supplierId)
      for (const l of p.lines) lastSup.set(l.productId, p.supplierId);
  return appData.products
    .filter((p) => p.business === business && p.active && !p.isService)
    .map((p) => {
      const sold = Math.max(0, out.get(p.id) || 0),
        perDay = sold / days;
      const daysLeft = perDay > 0 ? Math.max(0, p.qty) / perDay : null;
      const target = Math.max(
        Math.ceil(perDay * cover),
        p.qty <= lowOf(p) && lowOf(p) > 0 ? lowOf(p) * 2 : 0,
      );
      return {
        p,
        sold,
        perDay,
        daysLeft,
        suggest: Math.max(0, target - Math.max(0, p.qty)),
        lastSale: lastOut.get(p.id) || null,
        supplierId: lastSup.get(p.id) || null,
      };
    });
}
function addDays(d, n) {
  const x = new Date(d + "T00:00:00Z");
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
}
