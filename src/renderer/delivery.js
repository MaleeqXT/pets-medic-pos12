"use strict";
/* Khosa Traders deliveries (owner, 2026-12-23), web version only because the delivery boys sign in
   with web accounts:
     askDelivery        the pop-up on Save invoice: who delivers it, where to, a message
     phoneNews          notifications on this phone, also while the app is closed (src/web/push.js)
     deliveryNews…      the admin is told when an order is packed and when it is delivered;
                        a cashier is told of the orders they sent
     deliveryCard       Owner report → Deliveries: every delivery of
                        the days chosen, its status and how long each step took
   The delivery boy's own page is rider.js. The books' side is src/db/deliveries.js. */

const deliveriesOn = () =>
  !!authInfo?.permissions && !headOffice() && (isKT() || (mode === "office" && !bizF));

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
  else if (answer === "granted") await phoneNews();
  after?.();
}
const deliveryWorker = async () => {
  const worker = await navigator.serviceWorker?.register("delivery-worker.js");
  if (worker) await navigator.serviceWorker.ready;
  return worker;
};
/** Who is told about deliveries: a delivery boy, and whoever sells for Khosa Traders. */
const hearsDeliveries = () =>
  !!authInfo?.permissions &&
  !authInfo.viewOnly &&
  (authInfo.rider ||
    (onlyBusiness() !== "pets_medic" && (can("counter.sale") || can("admin.ownerreport"))));
/** Gives the shop this phone's push address, each time the app opens. false = this browser cannot. */
async function phoneNews() {
  if (!hearsDeliveries() || !canNotify() || Notification.permission !== "granted") return false;
  try {
    const key = await window.db.pushKey();
    const worker = key.ok && key.data && "PushManager" in window && (await deliveryWorker());
    if (!worker) return false;
    let phone = await worker.pushManager.getSubscription();
    const sameKey =
      phone &&
      btoa(String.fromCharCode(...new Uint8Array(phone.options.applicationServerKey)))
        .replaceAll("+", "-")
        .replaceAll("/", "_")
        .replaceAll("=", "") === key.data;
    if (phone && !sameKey) {
      await phone.unsubscribe();
      phone = null;
    }
    phone ||= await worker.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: key.data,
    });
    return (await window.db.pushSave(phone.toJSON())).ok;
  } catch {
    return false; // no internet, or a browser without push: the page still shows the news
  }
}
/** Signing out: this phone may be used by somebody else next. */
async function stopPhoneNews() {
  try {
    const worker = canNotify() && (await navigator.serviceWorker?.getRegistration());
    const phone = await worker?.pushManager?.getSubscription();
    if (phone) await window.db.pushRemove(phone.endpoint);
  } catch {
    /* nothing to stop */
  }
}
const bellButton = (text, after = "") =>
  `<button type="button" class="btn sec sm" onclick="allowNotifications(${after})">${icon("bell")} ${text}</button>`;
/** My account: are notifications on for this phone? */
function phoneNewsBox() {
  if (!window.PM_WEB || !hearsDeliveries()) return "";
  const iphone = /iPhone|iPad|iPod/.test(navigator.userAgent) && !onItsOwn();
  const state = !canNotify()
    ? `<span class="muted u-fs12">${iphone ? "Add the app icon first, then open the app from it" : "Needs the app's online (https) address"}</span>`
    : Notification.permission === "granted"
      ? `<span class="chip ok">${icon("bell-fill")} On</span>`
      : Notification.permission === "denied"
        ? `<span class="muted u-fs12">Blocked: allow them in the browser's site settings</span>`
        : bellButton("Turn on", "myAccount");
  return `<div class="sb u-mt10" id="bellBox"><span><b>Delivery notifications</b><br><span class="muted u-fs12">${authInfo.rider ? "When an order is sent to you" : "When your order is packed or delivered"}</span></span>${state}</div>`;
}
async function notify(title, body, tag) {
  if (!canNotify() || Notification.permission !== "granted") return;
  const options = { body, tag, icon: "../assets/brand/kt-logo.png", vibrate: [300, 150, 300] };
  try {
    // phones show notifications only through a service worker
    const worker = await deliveryWorker();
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
        <div class="fld u-mt10"><label for="dlmsg">Note (${missing || "optional"})</label><textarea id="dlmsg" rows="3" maxlength="500">${escapeHtml(note)}</textarea></div>
        ${canNotify() && Notification.permission === "default" ? `<div class="u-mt10" id="dlbell">${bellButton("Tell me when it is delivered", "()=>document.getElementById('dlbell')?.remove()")}</div>` : ""}`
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

/* ---- the admin is told: packed, delivered, cancelled by the delivery boy ---- */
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
  if (!hearsDeliveries() && !(authInfo?.viewOnly && can("admin.ownerreport"))) return;
  if (headOffice()) return;
  phoneNews();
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
  const [what, sign] = {
    packed: ["is packed", "box-seam-fill"],
    delivered: ["is delivered", "check-circle-fill"],
    cancelled: ["was cancelled", "x-circle-fill"],
  }[e.status];
  const about = `${e.customer} · ${e.status === "cancelled" ? e.note : e.rider} · ${clockText(e.datetime)}`;
  const card = makeElement(`<div class="dlnew ${e.status}">
      ${icon(sign)}
      <button type="button" class="dlopen"><b>${escapeHtml(e.no)} ${what}</b><span>${escapeHtml(about)}</span></button>
      <button type="button" class="dlx" aria-label="Close">${icon("x-lg")}</button></div>`);
  card.querySelector(".dlx").onclick = () => card.remove();
  card.querySelector(".dlopen").onclick = () => {
    box.remove();
    if (can("admin.ownerreport")) openDeliveryStatus(); // a cashier has no such page
  };
  box.appendChild(card);
  // at the counter it would stay in front of the payment buttons
  if (mode === "counter") setTimeout(() => card.remove(), 15000);
  notify(`${e.no} ${what}`, about, `d${e.id}`);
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
  orPage = "deliveries";
  openOwnerPage("OwnerReport");
}

/* ---- Owner report → Deliveries ---- */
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
        <div class="flex">
          <button type="button" class="btn sm" onclick="deliveryLedger()">${icon("journal-text")} Ledger</button>
          <button type="button" class="btn sm sec" onclick="saveDeliveries('print')">${icon("printer")} Print</button>
          <button type="button" class="btn sm sec" onclick="saveDeliveries('pdf')">${icon("filetype-pdf")} PDF</button>
          <button type="button" class="btn sm sec" onclick="saveDeliveries('excel')">${icon("file-earmark-excel")} Excel</button>
        </div>
      </div>
      <div class="flex u-mt10 dlbar">
        <label>From <input type="date" id="dlf" value="${d.from}"></label>
        <label>To <input type="date" id="dlt" value="${d.to}"></label>
        ${searchBtn("searchDeliveries()")}
        <div class="pquick" id="dlquick" role="group" aria-label="Quick periods">${DELIVERY_DAYS.map(([k, l]) => `<button type="button" data-q="${k}" onclick="showDeliveryDays(pbDates('${k}'))">${l}</button>`).join("")}</div>
      </div>
      <p class="muted u-fs12 u-m-6-0-0 help">Packing is measured from the moment the invoice is sent to the delivery boy until he presses Packed; delivering from Packed until he presses Delivered. Today's list also shows older deliveries that are still open.</p>
      <div class="flex u-mt8 dlbar">
        <label>Delivery boy <select id="dlboy" onchange="dlBoy=this.value;drawDeliveries()"><option value="">All</option></select></label>
        <label class="u-flex1">Find <input id="dlfind" type="search" placeholder="Customer, invoice number, address or product" value="${escapeHtml(dlFind)}" oninput="dlFind=this.value;drawDeliveries()"></label>
      </div>
      ${canNotify() && Notification.permission === "default" ? `<p class="dlask u-mt8">${icon("bell")} <span>Get a notification when an order is packed or delivered, also when this page is not in front.</span> <button type="button" class="btn sm" onclick="allowNotifications(()=>this.closest('.dlask').remove())">Turn on</button></p>` : ""}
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
      `${r.no} ${r.customer} ${r.address} ${r.message || ""} ${r.phone || ""} ${r.items.map((x) => `${x.name} ${x.code}`).join(" ")}`.toLowerCase();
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
    // change the boy, cancel, send again: only drawn when a row needs it
    acts =
      can("admin.settings") &&
      rows.some((r) => r.status === "sent" || r.status === "packed" || canResend(r));
  const pick = (status, label, value) =>
    `<button type="button" class="kpi dlpick" aria-pressed="${dlStatus === status}" onclick="pickDeliveryStatus('${status}')"><span class="l">${label}</span><span class="v s">${value}</span></button>`;
  const boys = [...new Map(live.map((r) => [r.rider_key, r.rider])).entries()];
  // a step that is not done yet shows how long it has been waiting
  const step = (at, took, since, open) =>
    at
      ? `${clockText(at)}<small class="muted">${tookText(took)}</small>`
      : open
        ? `<span class="chip warn">waiting ${tookText(secondsBetween(since, now))}</span>`
        : "–";
  return `<div class="kpi-row">${pick("", "All", found.length)}${pick("sent", "Sent, to pack", count("sent"))}${pick("packed", "Packed, on the way", count("packed"))}${pick("delivered", "Delivered", count("delivered"))}${pick("cancelled", "Cancelled", count("cancelled"))}</div>
    <div class="u-ox u-mt10"><table class="dltable">
      <thead><tr><th>Invoice</th><th>Customer</th><th>Goods</th><th>Delivery boy</th><th>Sent</th><th>Packed</th><th>Delivered</th><th>Total time</th><th>Status</th>${acts ? "<th></th>" : ""}</tr></thead>
      <tbody>${
        rows
          .map((r) => {
            const [word, cls] = DELIVERY_WORDS[r.status],
              open = r.status === "sent" || r.status === "packed";
            return `<tr>
            <td><a href="#" onclick="deliveryDetails(${r.id});return false">${escapeHtml(r.no)}</a></td>
            <td><button type="button" class="link agname" title="The customer's ledger for these dates" onclick="deliveryCustomer(${r.id})">${escapeHtml(r.customer)}</button><small class="muted">${escapeHtml(r.address || r.message || "")}</small></td>
            <td class="dlgoods">${r.items.map((x) => `<div>${escapeHtml(x.name)} <b>${escapeHtml(UNITS.say(x.qty, x.unit))}</b></div>`).join("")}<small class="muted">${money(r.total)}</small></td>
            <td>${escapeHtml(r.rider)}</td>
            <td>${clockText(r.sent)}<small class="muted">${formatDate(r.sent)}</small></td>
            <td>${step(r.packed, r.packSeconds, r.sent, r.status === "sent")}</td>
            <td>${step(r.delivered, r.deliverSeconds, r.packed, r.status === "packed")}</td>
            <td>${tookText(r.totalSeconds) || "–"}</td>
            <td><span class="chip ${cls}">${word}</span>${r.reason ? `<small class="muted">${escapeHtml(r.reason)}</small>` : ""}</td>
            ${!acts ? "" : `<td class="u-nowrap">${open ? `<button type="button" class="btn sm sec" onclick="moveDelivery(${r.id})">Change boy</button> <button type="button" class="btn sm sec" onclick="cancelDeliveryAsk(${r.id})">Cancel</button>` : canResend(r) ? `<button type="button" class="btn sm sec" onclick="moveDelivery(${r.id})">Send again</button>` : ""}</td>`}
          </tr>`;
          })
          .join("") || '<tr><td colspan="10" class="empty">None with this status or name.</td></tr>'
      }</tbody></table></div>
    ${
      boys.length
        ? `<h3 class="u-mt12">Each delivery boy</h3>
    <div class="u-ox"><table class="dlboys"><thead><tr><th>Delivery boy</th><th class="n">Orders</th><th class="n">Delivered</th><th class="n">Average packing</th><th class="n">Average delivery</th><th class="n">Total time</th></tr></thead>
      <tbody>${boys
        .map(([key, name]) => {
          const his = live.filter((r) => r.rider_key === key);
          return `<tr><td><b>${escapeHtml(name)}</b></td><td class="n">${his.length}</td><td class="n">${his.filter((r) => r.delivered).length}</td><td class="n">${averageTook(his, "packSeconds")}</td><td class="n">${averageTook(his, "deliverSeconds")}</td><td class="n">${averageTook(his, "totalSeconds")}</td></tr>`;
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
/** The customer's own ledger for the dates on the page; it prints and saves from there. */
function deliveryCustomer(id) {
  const d = dlRows.find((r) => r.id === id),
    { from, to } = deliveryDays();
  const customer = appData.sales.find((s) => s.id === d.sale_id)?.customerId;
  if (customer) partyLedgerModal(customer, from, to);
}
/* Delivery ledger (owner, 2026-12-23): the deliveries shown on the page, from date to date, on the
   ledger template: look at it, print it, save it. */
function deliveryLedgerDoc(rows) {
  const { from, to } = deliveryDays();
  const live = rows.filter((r) => r.status !== "cancelled");
  const boys = [...new Map(rows.map((r) => [r.rider_key, r.rider])).entries()];
  const time = (at, took) =>
    at ? `${clockText(at)}${took == null ? "" : `<div class="tm">${tookText(took)}</div>`}` : "–";
  const line = (his, name, cls = "") =>
    `<tr${cls}><td>${name}</td><td class="n">${his.length}</td><td class="n">${his.filter((r) => r.delivered).length}</td><td class="n">${averageTook(his, "packSeconds")}</td><td class="n">${averageTook(his, "deliverSeconds")}</td><td class="n">${averageTook(his, "totalSeconds")}</td><td class="n">${formatNumber(his.reduce((a, r) => a + r.total, 0))}</td></tr>`;
  return `${docHeader("Delivery ledger", from === to ? formatDate(from) : `${formatDate(from)} to ${formatDate(to)}`)}
    <table><thead><tr><th>Sent</th><th>Invoice</th><th>Customer</th><th>Goods</th><th>Delivery boy</th><th>Packed</th><th>Delivered</th><th>Status</th><th class="n">Amount</th></tr></thead>
    <tbody>${[...rows]
      .reverse()
      .map(
        (r) =>
          `<tr><td class="u-nowrap">${formatDate(r.sent)}<div class="tm">${clockText(r.sent)}</div></td><td class="u-nowrap">${escapeHtml(r.no)}</td><td>${escapeHtml(r.customer)}${r.address || r.message ? `<div class="tm">${escapeHtml(r.address || r.message)}</div>` : ""}</td><td>${r.items.map((x) => `<div>${escapeHtml(x.name)}: ${escapeHtml(UNITS.say(x.qty, x.unit))}</div>`).join("")}</td><td>${escapeHtml(r.rider)}</td><td class="u-nowrap">${time(r.packed, r.packSeconds)}</td><td class="u-nowrap">${time(r.delivered, r.deliverSeconds)}</td><td>${DELIVERY_WORDS[r.status][0]}</td><td class="n">${formatNumber(r.total)}</td></tr>`,
      )
      .join("")}
    <tr class="tot"><td colspan="8">Total, ${live.length} ${live.length === 1 ? "delivery" : "deliveries"}${live.length < rows.length ? " (cancelled ones not counted)" : ""}</td><td class="n">${formatNumber(live.reduce((a, r) => a + r.total, 0))}</td></tr></tbody></table>
    ${
      live.length
        ? `<h4>Each delivery boy</h4>
    <table><thead><tr><th>Delivery boy</th><th class="n">Orders</th><th class="n">Delivered</th><th class="n">Average packing</th><th class="n">Average delivery</th><th class="n">Total time</th><th class="n">Amount</th></tr></thead>
    <tbody>${boys
      .map(([key, name]) => [live.filter((r) => r.rider_key === key), name])
      .filter(([his]) => his.length)
      .map(([his, name]) => line(his, escapeHtml(name)))
      .join("")}</tbody></table>`
        : ""
    }${docFooter()}`;
}
function deliveryLedger() {
  const rows = deliveriesShown();
  if (!rows.length) return toast("No deliveries on these dates");
  openModal(
    `<h3>${icon("journal-text")} Delivery ledger</h3><div id="dldoc"></div>
    <div class="dlbtns u-mt12">
      <button type="button" class="btn sec" onclick="saveDeliveries('excel')">${icon("file-earmark-excel")} Excel</button>
      <button type="button" class="btn sec" onclick="saveDeliveries('pdf')">${icon("filetype-pdf")} PDF</button>
      <button type="button" class="btn" onclick="saveDeliveries('print')">${icon("printer")} Print</button>
    </div>`,
  );
  document.getElementById("modal").classList.add("wide");
  showDoc(document.getElementById("dldoc"), deliveryLedgerDoc(rows));
}
/** how = print | pdf | excel: the deliveries shown (dates, delivery boy, status, Find). */
async function saveDeliveries(how) {
  const rows = deliveriesShown(),
    { from, to } = deliveryDays();
  if (!rows.length) return toast("No deliveries on these dates");
  if (how === "excel") return deliveriesExcel();
  const name = `Delivery ledger ${from}${from === to ? "" : ` to ${to}`}`,
    body = deliveryLedgerDoc(rows);
  if (how === "pdf") return saveDocPdf(body, name, "khosa_traders");
  if (await call("printDoc", docPrintPage(body, name, "khosa_traders"))) toast("🖨 Sent to printer");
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
