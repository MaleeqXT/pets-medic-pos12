"use strict";
/* Khosa Traders deliveries (owner, 2026-12-23), web version only because the delivery boys sign in
   with web accounts:
     askDelivery        the pop-up on Save invoice: who delivers it, where to, a message
     deliveryNews…      the admin is told when an order is packed and when it is delivered
     deliveryCard       Owner report → Deliveries, also Settings → Delivery status: every delivery of
                        the days chosen, its status and how long each step took
   The delivery boy's own page is rider.js. The books' side is src/db/deliveries.js. */

const deliveriesOn = () => !!authInfo?.permissions && !headOffice() && isKT();

/** 45 → "45 sec", 750 → "13 min", 3900 → "1 h 05 min". */
function tookText(seconds) {
  if (seconds == null) return "";
  if (seconds < 60) return `${seconds} sec`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 1440)
    return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
  return `${Math.floor(minutes / 1440)} d ${Math.floor((minutes % 1440) / 60)} h`;
}
const secondsBetween = (from, to) =>
  Math.max(
    0,
    Math.round((new Date(to.replace(" ", "T")) - new Date(from.replace(" ", "T"))) / 1000),
  );
/** "2026-12-23 19:05:10" → "7:05 pm" */
function clockText(stamp) {
  if (!stamp) return "";
  const [h, m] = stamp.slice(11, 16).split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}

/* ---- a sound and a notification of the browser ---- */
let deliverySound = null;
// Browsers allow sound only after the first tap on the page.
document.addEventListener("pointerdown", () => {
  if (deliverySound || !window.AudioContext || !authInfo?.permissions) return;
  deliverySound = new AudioContext();
});
function deliveryBeep(times = 1) {
  if (!deliverySound) return;
  deliverySound.resume?.();
  for (let i = 0; i < times; i++) {
    const at = deliverySound.currentTime + i * 0.45,
      tone = deliverySound.createOscillator(),
      volume = deliverySound.createGain();
    tone.frequency.setValueAtTime(880, at);
    tone.frequency.setValueAtTime(1175, at + 0.14);
    volume.gain.setValueAtTime(0.0001, at);
    volume.gain.exponentialRampToValueAtTime(0.35, at + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, at + 0.36);
    tone.connect(volume).connect(deliverySound.destination);
    tone.start(at);
    tone.stop(at + 0.4);
  }
}
// Browsers offer notifications only on this computer or on an https address.
const canNotify = () => window.isSecureContext && "Notification" in window;
async function allowNotifications(after) {
  if (!canNotify()) return;
  const answer = await Notification.requestPermission();
  if (answer === "denied")
    toast(
      "Notifications are blocked for this page. Allow them in the browser's site settings.",
      5000,
    );
  after?.();
}
async function notify(title, body, tag) {
  if (!canNotify() || Notification.permission !== "granted") return;
  const options = { body, tag, icon: "../assets/brand/kt-logo.png", vibrate: [300, 150, 300] };
  try {
    // phones show notifications only through a service worker
    const worker = await navigator.serviceWorker?.register("delivery-worker.js");
    if (worker) await navigator.serviceWorker.ready;
    if (worker) await worker.showNotification(title, options);
    else new Notification(title, options);
  } catch {
    /* the message on the page itself is shown anyway */
  }
}

/* ---- the pop-up on Save invoice ---- */
const riderChoice = (r, chosen) => `<label class="riderpick">
    <input type="radio" name="dlrider" value="${escapeHtml(r.key)}" ${chosen ? "checked" : ""}>
    <span class="rp">${icon("person-badge")}<span><b>${escapeHtml(r.name)}</b><small>ID: ${escapeHtml(r.username)}</small></span>
    <em>${r.open ? `${r.open} to deliver` : "Free"}</em></span></label>`;

/**
 * Asks who delivers an invoice, with a note for him. The address and phone are the customer's own
 * and only shown; what is missing is written in the note. Resolves { rider, message },
 * { none: true } (the customer takes the goods himself) or null (go back).
 */
async function askDelivery(party, { title, ok, none, summary = "", note = "" }) {
  const found = await window.db.deliveryRiders();
  if (!found.ok && found.code === "AUTH_REQUIRED") {
    await startApp();
    return null;
  }
  const list = found.ok ? found.data.riders : [];
  const problem = !found.ok
    ? found.error
    : list.length
      ? ""
      : `No delivery boy has an account yet. ${authInfo.canManage ? "Dashboard → User management → Users & roles → Add user, role “Delivery boy”." : "Ask an Admin to add one (role “Delivery boy”)."}`;
  const address = (party.address || "").trim(),
    // numbers of only zeros were typed in to fill the box
    phone = [party.whatsapp, party.phone].find((n) => n && !/0{7}/.test(n)) || "",
    missing = [!address && "address", !phone && "phone number"].filter(Boolean).join(" and ");
  return new Promise((resolve) => {
    if (askDone) askDone(null);
    openModal(`<h3>${icon("truck")} ${escapeHtml(title)}</h3>
      <p class="muted u-m0">${escapeHtml(party.name)}${summary ? ` &middot; ${summary}` : ""}</p>
      <form id="dlform" novalidate>
        ${
          problem
            ? `<p class="dlproblem">${icon("exclamation-triangle-fill")} ${escapeHtml(problem)}</p>`
            : `<div class="fld u-mt10"><label>Delivery boy</label><div class="riderlist">${list.map((r) => riderChoice(r, list.length === 1)).join("")}</div></div>
        ${address || phone ? `<p class="dlto" id="dlto">${address ? `<span>${icon("geo-alt-fill")} ${escapeHtml(address)}</span>` : ""}${phone ? `<span>${icon("telephone-fill")} ${escapeHtml(phone)}</span>` : ""}</p>` : ""}
        <div class="fld u-mt10"><label for="dlmsg">Note (${missing || "optional"})</label><textarea id="dlmsg" rows="3" maxlength="500">${escapeHtml(note)}</textarea></div>`
        }
        <div class="dlbtns u-mt12">
          <button type="button" class="btn sec" id="dlback">Go back</button>
          ${none ? `<button type="button" class="btn sec" id="dlnone">${escapeHtml(none)}</button>` : ""}
          ${problem ? "" : `<button type="submit" class="btn" id="dlsend">${icon("send-fill")} ${escapeHtml(ok)}</button>`}
        </div>
      </form>`);
    const get = (id) => document.getElementById(id);
    const finish = (answer) => {
      if (askDone !== finish) return;
      askDone = null;
      closeModal();
      resolve(answer);
    };
    askDone = finish; // × , Esc or a click outside = go back
    get("dlback").onclick = () => finish(null);
    if (none) get("dlnone").onclick = () => finish({ none: true });
    get("dlform").onsubmit = (event) => {
      event.preventDefault();
      const rider = document.querySelector("input[name=dlrider]:checked")?.value;
      if (!rider) return toast("Click the delivery boy first", 2500);
      finish({ rider, message: get("dlmsg").value.trim() });
    };
    setTimeout(
      () => (problem ? get("dlnone") : document.querySelector("input[name=dlrider]"))?.focus(),
      40,
    );
  });
}

/* ---- the admin is told: packed, delivered ---- */
const DELIVERY_WORDS = {
  sent: ["Sent", "warn"],
  packed: ["Packed", "info"],
  delivered: ["Delivered", "ok"],
  cancelled: ["Cancelled", "danger"],
};
const newsKey = () => `deliveryNews:${location.port}:${authInfo.account?.username || ""}`;
let newsTimer = null,
  newsBusy = false;
/** Called when the screens open. Asks every 6 seconds; what happened meanwhile is shown at once. */
function startDeliveryNews() {
  clearInterval(newsTimer);
  if (
    !authInfo?.permissions ||
    !can("admin.settings", "admin.ownerreport") ||
    onlyBusiness() === "pets_medic"
  )
    return;
  if (headOffice()) return;
  newsTimer = setInterval(checkDeliveryNews, 6000);
  checkDeliveryNews();
}
async function checkDeliveryNews() {
  if (newsBusy || !authInfo?.signedIn || !appData) return;
  newsBusy = true;
  try {
    const known = localStorage.getItem(newsKey());
    const r = await window.db.deliveryNews(known === null ? null : Number(known));
    if (!r.ok) return;
    localStorage.setItem(newsKey(), r.data.last);
    if (!r.data.rows.length) return;
    r.data.rows.reverse().forEach(showDeliveryNews);
    deliveryBeep(1);
    if (document.getElementById("dlstatus")) loadDeliveries();
  } finally {
    newsBusy = false;
  }
}
function showDeliveryNews(e) {
  let box = document.getElementById("dlnews");
  if (!box) {
    box = makeElement('<div id="dlnews" role="status" aria-live="polite"></div>');
    document.body.appendChild(box);
  }
  while (box.children.length > 3) box.firstChild.remove();
  const what = e.status === "packed" ? "is packed" : "is delivered";
  const card = makeElement(`<div class="dlnew ${e.status}">
      ${icon(e.status === "packed" ? "box-seam-fill" : "check-circle-fill")}
      <button type="button" class="dlopen"><b>${escapeHtml(e.no)} ${what}</b><span>${escapeHtml(e.customer)} &middot; ${escapeHtml(e.rider)} &middot; ${clockText(e.datetime)}</span></button>
      <button type="button" class="dlx" aria-label="Close">${icon("x-lg")}</button></div>`);
  card.querySelector(".dlx").onclick = () => card.remove();
  card.querySelector(".dlopen").onclick = () => {
    box.remove();
    openDeliveryStatus();
  };
  box.appendChild(card);
  notify(`${e.no} ${what}`, `${e.customer} · ${e.rider} · ${clockText(e.datetime)}`, `d${e.id}`);
}
async function openDeliveryStatus() {
  if (mode === "counter") {
    if (
      bill?.lines.length &&
      !(await askConfirm("The bill on this screen is not saved yet. Open the dashboard?", {
        title: "Delivery status",
        ok: "Open",
      }))
    )
      return;
    await openDashboard();
  }
  if (mode !== "office") return;
  if (!onlyBusiness()) bizF = "khosa_traders";
  dlFrom = dlTo = null; // today, and whatever is still open
  dlStatus = dlBoy = dlFind = "";
  if (can("admin.ownerreport")) {
    orPage = "deliveries";
    return openOwnerPage("OwnerReport");
  }
  sTab = "delivery";
  openOwnerPage("Settings");
}

/* ---- Owner report → Deliveries (also Settings → Delivery status) ---- */
let dlFrom = null,
  dlTo = null,
  dlStatus = "", // "" = every status
  dlBoy = "", // "" = every delivery boy
  dlFind = "",
  dlNow = "",
  dlRows = [],
  dlTimer = null;
const DELIVERY_DAYS = [
  ["today", "Today"],
  ["yest", "Yesterday"],
  ["7", "Last 7 days"],
  ["month", "This month"],
];
const deliveryDays = () => ({ from: dlFrom || today(), to: dlTo || today() });
function deliveryCard() {
  const d = deliveryDays();
  const card = makeElement(`<div class="card" id="dlstatus">
      <div class="sb">
        <h3 class="u-m0">${icon("truck")} Deliveries</h3>
        <button type="button" class="btn sm sec" onclick="deliveriesExcel()">${icon("file-earmark-excel")} Excel</button>
      </div>
      <div class="flex u-mt10 dlbar">
        <button type="button" class="btn sm sec" onclick="moveDeliveryDay(-1)" aria-label="Day before" title="Day before">${icon("chevron-left")}</button>
        <label>From <input type="date" id="dlf" value="${d.from}"></label>
        <label>To <input type="date" id="dlt" value="${d.to}"></label>
        <button type="button" class="btn sm sec" onclick="moveDeliveryDay(1)" aria-label="Day after" title="Day after">${icon("chevron-right")}</button>
        ${searchBtn("searchDeliveries()")}
        <div class="pquick" id="dlquick" role="group" aria-label="Quick periods">${DELIVERY_DAYS.map(([k, l]) => `<button type="button" data-q="${k}" onclick="showDeliveryDays(pbDates('${k}'))">${l}</button>`).join("")}</div>
      </div>
      <p class="muted u-fs12 u-m-6-0-0 help">Packing is measured from the moment the invoice is sent to the delivery boy until he presses Packed; delivering from Packed until he presses Delivered. Today's list also shows older deliveries that are still open.</p>
      ${canNotify() && Notification.permission === "default" ? `<p class="dlask u-mt8">${icon("bell")} <span>Get a Windows notification when an order is packed or delivered, also when this page is behind another window.</span> <button type="button" class="btn sm" onclick="allowNotifications(()=>this.closest('.dlask').remove())">Turn on</button></p>` : ""}
      <div class="flex u-mt10 dlbar">
        <label>Delivery boy <select id="dlboy" onchange="dlBoy=this.value;drawDeliveries()"><option value="">All</option></select></label>
        <label class="u-flex1">Find <input id="dlfind" type="search" placeholder="Customer, invoice number, address or product" value="${escapeHtml(dlFind)}" oninput="dlFind=this.value;drawDeliveries()"></label>
      </div>
      <div id="dlout" class="u-mt10"></div>
    </div>`);
  setTimeout(loadDeliveries, 0);
  // the list follows the delivery boys by itself
  clearInterval(dlTimer);
  dlTimer = setInterval(() => {
    if (!card.isConnected) return clearInterval(dlTimer);
    if (!document.hidden) loadDeliveries(true);
  }, 8000);
  return card;
}
function searchDeliveries() {
  showDeliveryDays({
    from: document.getElementById("dlf").value,
    to: document.getElementById("dlt").value,
  });
}
function showDeliveryDays({ from, to }) {
  if (!from || !to) return toast("Choose the dates", 2500);
  if (from > to) [from, to] = [to, from];
  dlFrom = from;
  dlTo = to;
  document.getElementById("dlf").value = from;
  document.getElementById("dlt").value = to;
  document.querySelector("#dlstatus .searchbtn")?.classList.remove("due");
  loadDeliveries();
}
/** ‹ › : one day at a time, from the day (or the end of the period) now shown. */
function moveDeliveryDay(by) {
  const d = deliveryDays(),
    day = addDays(by < 0 ? d.from : d.to, by);
  if (day > today()) return toast("That is the latest day", 2000);
  showDeliveryDays({ from: day, to: day });
}
/** quiet = the refresh by itself: no message when the shop's server does not answer once. */
async function loadDeliveries(quiet = false) {
  const out = document.getElementById("dlout");
  if (!out) return;
  waitText(out, '<p class="muted waiting">Loading…</p>');
  const days = deliveryDays();
  let data;
  if (quiet === true) {
    const r = await window.db.deliveries(days);
    data = r.ok && r.data;
  } else data = await call("deliveries", days);
  const now = deliveryDays();
  if (!data || !out.isConnected || now.from !== days.from || now.to !== days.to) return;
  dlRows = data.rows;
  dlNow = data.now;
  drawDeliveries();
}
/** The rows after the delivery boy and Find; the status boxes count these. */
function deliveriesFound() {
  const words = dlFind.toLowerCase().split(/\s+/).filter(Boolean);
  return dlRows.filter((r) => {
    if (dlBoy && r.rider_key !== dlBoy) return false;
    const all =
      `${r.no} ${r.customer} ${r.address} ${r.phone || ""} ${r.items.map((x) => `${x.name} ${x.code}`).join(" ")}`.toLowerCase();
    return words.every((w) => all.includes(w));
  });
}
const deliveriesShown = () => deliveriesFound().filter((r) => !dlStatus || r.status === dlStatus);
function drawDeliveries() {
  const out = document.getElementById("dlout");
  if (!out) return;
  const d = deliveryDays();
  for (const b of document.querySelectorAll("#dlquick button")) {
    const q = pbDates(b.dataset.q);
    b.classList.toggle("on", q.from === d.from && q.to === d.to);
  }
  const boys = new Map(dlRows.map((r) => [r.rider_key, r.rider]));
  if (!boys.has(dlBoy)) dlBoy = "";
  const options = `<option value="">All</option>${[...boys].map(([key, name]) => `<option value="${escapeHtml(key)}" ${key === dlBoy ? "selected" : ""}>${escapeHtml(name)}</option>`).join("")}`;
  const select = document.getElementById("dlboy");
  if (select.dataset.drawn !== options) {
    select.dataset.drawn = options;
    select.innerHTML = options;
  }
  const html = deliveriesHtml(deliveriesFound(), dlNow);
  if (out.dataset.drawn === html) return;
  out.dataset.drawn = html;
  out.innerHTML = html;
}
function pickDeliveryStatus(status) {
  dlStatus = dlStatus === status ? "" : status;
  drawDeliveries();
}
// cancelled, the invoice still stands, and nobody else has it
const canResend = (r) =>
  r.status === "cancelled" &&
  !r.reversed &&
  !dlRows.some((x) => x.sale_id === r.sale_id && x.id > r.id);
const averageTook = (rows, key) => {
  const times = rows.map((r) => r[key]).filter((x) => x != null);
  return times.length ? tookText(Math.round(times.reduce((a, x) => a + x, 0) / times.length)) : "–";
};
function deliveriesHtml(found, now) {
  if (!dlRows.length)
    return `<div class="empty">${icon("truck")}<br>No deliveries ${deliveryDays().from === deliveryDays().to ? "on this day" : "on these days"}.</div>`;
  const count = (status) => found.filter((r) => r.status === status).length;
  const live = found.filter((r) => r.status !== "cancelled"),
    rows = found.filter((r) => !dlStatus || r.status === dlStatus),
    manage = can("admin.settings"); // change the boy, cancel
  const pick = (status, label, value) =>
    `<button type="button" class="kpi dlpick" aria-pressed="${dlStatus === status}" onclick="pickDeliveryStatus('${status}')"><span class="l">${label}</span><span class="v s">${value}</span></button>`;
  const box = (label, value) =>
    `<div class="kpi"><div class="l">${label}</div><div class="v s">${value}</div></div>`;
  const boys = [...new Map(live.map((r) => [r.rider_key, r.rider])).entries()];
  // a step that is not done yet shows how long it has been waiting
  const step = (at, took, since, open) =>
    at
      ? `${clockText(at)}<small class="muted">${tookText(took)}</small>`
      : open
        ? `<span class="chip warn">waiting ${tookText(secondsBetween(since, now))}</span>`
        : "–";
  return `<div class="kpi-row">${pick("", "All", found.length)}${pick("sent", "Sent, to pack", count("sent"))}${pick("packed", "Packed, on the way", count("packed"))}${pick("delivered", "Delivered", count("delivered"))}${pick("cancelled", "Cancelled", count("cancelled"))}</div>
    <div class="kpi-row u-mt8">${box("Average packing", averageTook(live, "packSeconds"))}${box("Average delivery", averageTook(live, "deliverSeconds"))}${box("Average, whole order", averageTook(live, "totalSeconds"))}</div>
    <div class="u-ox u-mt10"><table class="dltable">
      <thead><tr><th>Invoice</th><th>Customer</th><th>Goods</th><th>Delivery boy</th><th>Sent</th><th>Packed</th><th>Delivered</th><th>Whole order</th><th>Status</th><th></th></tr></thead>
      <tbody>${
        rows
          .map((r) => {
            const [word, cls] = DELIVERY_WORDS[r.status],
              open = r.status === "sent" || r.status === "packed";
            return `<tr>
            <td><a href="#" onclick="deliveryDetails(${r.id});return false">${escapeHtml(r.no)}</a></td>
            <td>${escapeHtml(r.customer)}<small class="muted">${escapeHtml(r.address || r.message || "")}</small></td>
            <td class="dlgoods">${r.items.map((x) => `<div>${escapeHtml(x.name)} <b>${escapeHtml(UNITS.say(x.qty, x.unit))}</b></div>`).join("")}<small class="muted">${money(r.total)}</small></td>
            <td>${escapeHtml(r.rider)}</td>
            <td>${clockText(r.sent)}<small class="muted">${formatDate(r.sent)}</small></td>
            <td>${step(r.packed, r.packSeconds, r.sent, r.status === "sent")}</td>
            <td>${step(r.delivered, r.deliverSeconds, r.packed, r.status === "packed")}</td>
            <td>${tookText(r.totalSeconds) || "–"}</td>
            <td><span class="chip ${cls}">${word}</span>${r.reason ? `<small class="muted">${escapeHtml(r.reason)}</small>` : ""}</td>
            <td class="u-nowrap">${!manage ? "" : open ? `<button type="button" class="btn sm sec" onclick="moveDelivery(${r.id})">Change boy</button> <button type="button" class="btn sm sec" onclick="cancelDeliveryAsk(${r.id})">Cancel</button>` : canResend(r) ? `<button type="button" class="btn sm sec" onclick="moveDelivery(${r.id})">Send again</button>` : ""}</td>
          </tr>`;
          })
          .join("") || '<tr><td colspan="10" class="empty">None with this status or name.</td></tr>'
      }</tbody></table></div>
    ${
      boys.length
        ? `<h3 class="u-mt12">Each delivery boy</h3>
    <div class="u-ox"><table><thead><tr><th>Delivery boy</th><th class="r">Orders</th><th class="r">Delivered</th><th class="r">Average packing</th><th class="r">Average delivery</th><th class="r">Whole order</th></tr></thead>
      <tbody>${boys
        .map(([key, name]) => {
          const his = live.filter((r) => r.rider_key === key);
          return `<tr><td><b>${escapeHtml(name)}</b></td><td class="r">${his.length}</td><td class="r">${his.filter((r) => r.delivered).length}</td><td class="r">${averageTook(his, "packSeconds")}</td><td class="r">${averageTook(his, "deliverSeconds")}</td><td class="r">${averageTook(his, "totalSeconds")}</td></tr>`;
        })
        .join("")}</tbody></table></div>`
        : ""
    }`;
}
const deliveryItems = (d) =>
  `<ul class="dlitems">${d.items.map((x) => `<li><span>${escapeHtml(x.name)}</span><b>${escapeHtml(UNITS.say(x.qty, x.unit))}</b></li>`).join("")}</ul>`;
function deliveryDetails(id) {
  const d = dlRows.find((r) => r.id === id);
  openModal(`<h3>${escapeHtml(d.no)}</h3>
    <p class="u-m0"><b>${escapeHtml(d.customer)}</b>${d.phone ? ` &middot; ${escapeHtml(d.phone)}` : ""}${d.address ? `<br>${escapeHtml(d.address)}` : ""}</p>
    ${d.message ? `<p class="dlmsg">${icon("chat-left-text")} ${escapeHtml(d.message)}</p>` : ""}
    ${deliveryItems(d)}
    <p class="sb u-m0"><span>Invoice total</span><b>${money(d.total)}</b></p>
    <p class="muted u-mt8">${escapeHtml(d.rider)} &middot; sent ${clockText(d.sent)}${d.packed ? `, packed ${clockText(d.packed)} (${tookText(d.packSeconds)})` : ""}${d.delivered ? `, delivered ${clockText(d.delivered)} (${tookText(d.deliverSeconds)})` : ""}${d.reason ? `<br>Cancelled: ${escapeHtml(d.reason)}` : ""}</p>`);
}
async function moveDelivery(id) {
  const d = dlRows.find((r) => r.id === id);
  const customer = appData.sales.find((s) => s.id === d.sale_id)?.customerId,
    p = appData.parties.find((x) => x.id === customer);
  const answer = await askDelivery(
    {
      name: d.customer,
      address: p?.address || d.address,
      whatsapp: p?.whatsapp,
      phone: p?.phone || d.phone,
    },
    {
      title: `Send ${d.no} again`,
      ok: "Send",
      note: d.message || "",
      summary: `${d.status === "cancelled" ? "was with" : "now with"} ${escapeHtml(d.rider)}`,
    },
  );
  if (!answer || !(await call("sendDelivery", d.sale_id, answer))) return;
  toast("✓ Sent to the delivery boy", 2500);
  loadDeliveries();
}
async function cancelDeliveryAsk(id) {
  const d = dlRows.find((r) => r.id === id);
  const reason = await askReason(
    `${d.no}, ${d.customer}. Only the delivery is cancelled; the invoice stays.`,
    {
      title: "Cancel this delivery?",
      ok: "Cancel the delivery",
      cancel: "Keep it",
      placeholder: "why?",
    },
  );
  if (!reason || !(await call("cancelDelivery", id, reason))) return;
  toast("✓ Delivery cancelled", 2500);
  loadDeliveries();
}
function deliveriesExcel() {
  const rows = deliveriesShown(),
    d = deliveryDays();
  if (!rows.length) return toast("No deliveries to save");
  const minutes = (s) => (s == null ? "" : Math.round(s / 6) / 10);
  xlsxDownload(`Deliveries_${d.from}${d.to === d.from ? "" : `_to_${d.to}`}`, [
    [
      "Invoice",
      "Customer",
      "Address",
      "Goods",
      "Amount",
      "Delivery boy",
      "Date",
      "Sent",
      "Packed",
      "Delivered",
      "Packing (minutes)",
      "Delivery (minutes)",
      "Whole order (minutes)",
      "Status",
      "Note",
    ],
    ...rows.map((r) => [
      r.no,
      r.customer,
      r.address,
      r.items.map((x) => `${x.name} (${UNITS.say(x.qty, x.unit)})`).join(", "),
      r.total,
      r.rider,
      r.sent.slice(0, 10),
      clockText(r.sent),
      clockText(r.packed),
      clockText(r.delivered),
      minutes(r.packSeconds),
      minutes(r.deliverSeconds),
      minutes(r.totalSeconds),
      DELIVERY_WORDS[r.status][0],
      r.reason || r.message || "",
    ]),
  ]);
}
