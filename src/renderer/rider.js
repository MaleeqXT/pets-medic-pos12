"use strict";
/* The delivery boy's own page (owner, 2026-12-23), made for a phone: the invoices sent to him with
   customer, address, goods and message, and the buttons Packed, Delivered and Cancel. His account opens
   nothing else (src/main/access.js: profile().rider), and the server gives him only his own. */

let riderRows = null,
  riderOffset = 0, // the server's clock minus the phone's, in ms
  riderTimer = null,
  riderBusy = false;
const riderNow = () => {
  const d = new Date(Date.now() + riderOffset);
  return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace("T", " ");
};
const riderSeenKey = () => `riderSeen:${location.port}:${authInfo.account?.username || ""}`;

function riderPage() {
  appData = ownData = null;
  riderRows = null;
  riderTab = "";
  mode = "counter";
  closeModal();
  document.body.classList.remove("auth-page", "office");
  document.body.classList.add("kt", "rider");
  document.getElementById("side").replaceChildren();
  document.getElementById("bar").innerHTML = `<header class="riderhead">
      <img src="${LETTERHEAD.brand("khosa_traders").logo}" alt="">
      <div><b>My deliveries</b><span>${escapeHtml(authInfo.account?.name || "")}</span></div>
      <button type="button" class="obtn" onclick="myAccount()" title="My account" aria-label="My account">${icon("person-circle")} <span class="rhword">My account</span></button>
      <button type="button" class="obtn" onclick="signOutOfApp()">${icon("box-arrow-right")} Sign out</button></header>`;
  document.getElementById("view").innerHTML =
    `<div class="riderpage"><p class="rideroff" id="rideroff" role="alert" hidden>${icon("wifi-off")} <span>No connection to the shop. New deliveries will show when it is back.</span></p>
      <div id="riderask"></div><div id="riderlist"><p class="muted waiting">Loading…</p></div></div>`;
  drawRiderAsk();
  phoneNews();
  clearInterval(riderTimer);
  riderTimer = setInterval(loadRider, 5000);
  loadRider();
}
function drawRiderAsk() {
  const box = document.getElementById("riderask");
  if (!box) return;
  box.innerHTML =
    canNotify() && Notification.permission === "default"
      ? `<button type="button" class="btn sec riderbell" onclick="allowNotifications(drawRiderAsk)">${icon("bell")} Turn on notifications</button>`
      : "";
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && authInfo?.rider) loadRider();
});

async function loadRider() {
  if (riderBusy) return;
  if (!authInfo?.rider || !document.getElementById("riderlist")) return clearInterval(riderTimer);
  riderBusy = true;
  try {
    const r = await window.db.myDeliveries();
    if (r.code === "AUTH_REQUIRED" || r.code === "FORBIDDEN") {
      clearInterval(riderTimer);
      return startApp();
    }
    const off = document.getElementById("rideroff");
    if (off) off.hidden = r.ok;
    if (!r.ok) return;
    riderOffset = new Date(r.data.now.replace(" ", "T")) - Date.now();
    riderNews(r.data.rows);
    riderRows = r.data.rows;
    drawRider();
  } finally {
    riderBusy = false;
  }
}
// Sound, vibration and a notification for what is new since he last looked.
function riderNews(rows) {
  const seen = Number(localStorage.getItem(riderSeenKey()) || 0);
  const fresh = rows.filter((d) => d.id > seen && d.status === "sent");
  const stopped = (riderRows || []).filter(
    (d) =>
      ["sent", "packed"].includes(d.status) &&
      rows.find((x) => x.id === d.id)?.status === "cancelled",
  );
  if (rows.length) localStorage.setItem(riderSeenKey(), Math.max(seen, ...rows.map((d) => d.id)));
  for (const d of fresh)
    notify(
      `New delivery: ${d.customer}`,
      `${d.address ? `${d.address}\n` : ""}${d.items.map((x) => `${x.name}: ${UNITS.say(x.qty, x.unit)}`).join(", ")}${d.message ? `\n${d.message}` : ""}`,
      `r${d.id}`,
    );
  for (const d of stopped)
    notify(`Cancelled: ${d.no}`, `${d.customer}. ${d.reason || ""}`, `r${d.id}`);
  if (!fresh.length && !stopped.length) return;
  deliveryBeep(3);
  navigator.vibrate?.([300, 150, 300, 150, 300]);
  toast(
    fresh.length
      ? `✓ ${fresh.length === 1 ? `New delivery: ${fresh[0].customer}` : `${fresh.length} new deliveries`}`
      : `⚠ Cancelled: ${stopped[0].no}, ${stopped[0].customer}`,
    5000,
  );
}
/* Three lists: New (to pack), On the way (to deliver), Finished today. A PC shows them side by side;
   a phone shows one, and the three boxes on top choose it. */
const RIDER_LISTS = [
  ["sent", "New", "box-seam", "No new orders. They show here by themselves."],
  ["packed", "On the way", "truck", "Nothing on the way. Press Packed on a new order first."],
  ["done", "Finished today", "check-circle", "Nothing finished yet today."],
];
let riderTab = "",
  riderDrawn = "";
const riderOpen = new Set(); // finished orders whose details are open
function riderShow(tab) {
  riderTab = tab;
  drawRider();
}
function drawRider() {
  const box = document.getElementById("riderlist");
  if (!box || !riderRows) return;
  const lists = {
    sent: riderRows.filter((d) => d.status === "sent").reverse(), // the oldest first
    packed: riderRows.filter((d) => d.status === "packed").reverse(),
    done: riderRows.filter((d) => ["delivered", "cancelled"].includes(d.status)),
  };
  // where there is work: never an empty list while another one has an order waiting
  if (!riderTab || (!lists[riderTab].length && riderTab !== "done"))
    riderTab = lists.sent.length ? "sent" : lists.packed.length ? "packed" : riderTab || "sent";
  const html = `<div class="ridertabs" role="group" aria-label="Orders">${RIDER_LISTS.map(
    ([key, label, sign]) =>
      `<button type="button" class="ridertab ${key}" aria-pressed="${riderTab === key}" onclick="riderShow('${key}')">${icon(sign)}<b>${lists[key].length}</b><span>${label}</span></button>`,
  ).join("")}</div>
    <div class="ridercols">${RIDER_LISTS.map(
      ([
        key,
        label,
        sign,
        empty,
      ]) => `<section class="ridercol ${key}${riderTab === key ? " on" : ""}">
        <h2>${icon(sign)} ${label} <em>${lists[key].length}</em></h2>
        ${lists[key].map(key === "done" ? riderDone : riderCard).join("") || `<div class="riderempty">${icon(sign)}<p>${empty}</p></div>`}
      </section>`,
    ).join("")}</div>`;
  if (html === riderDrawn && box.dataset.drawn) return;
  riderDrawn = html;
  box.dataset.drawn = "1";
  box.innerHTML = html;
}
/** Sent, packed, delivered, each with its time. */
function riderSteps(d) {
  const steps = [
    ["Received", d.sent, null],
    ["Packed", d.packed, d.packSeconds],
    ["Delivered", d.delivered, d.deliverSeconds],
  ];
  return `<ol class="ridersteps">${steps
    .map(
      ([label, at, took]) =>
        `<li class="${at ? "ok" : ""}"><b>${label}</b><span>${at ? clockText(at) : "–"}${took == null ? "" : `<br>${tookText(took)}`}</span></li>`,
    )
    .join("")}</ol>`;
}
const riderPhone = (d) => String(d.phone || "").replace(/[^\d+]/g, "");
const riderAddress = (d) =>
  d.address
    ? `<p class="rcaddr">${icon("geo-alt-fill")} <span>${escapeHtml(d.address)}</span></p>`
    : "";
const riderMoney = (d) =>
  `<p class="rctotal"><span>Invoice total</span><b>Rs ${formatNumber(d.total)}</b></p>
      <p class="muted u-m0">${d.due > 0.5 ? `On the customer's account: Rs ${formatNumber(d.due)}` : `Paid (${escapeHtml(d.payment_method)})`}</p>`;
const riderMessage = (d) =>
  d.message
    ? `<p class="dlmsg">${icon("chat-left-text-fill")} <span>${escapeHtml(d.message)}</span></p>`
    : "";
function riderCard(d) {
  const packed = d.status === "packed",
    phone = riderPhone(d);
  return `<article class="ridercard ${d.status}">
      <div class="rctop"><span class="rcno">${escapeHtml(d.no)}</span><span class="chip ${packed ? "info" : "warn"}">${icon("clock")} ${tookText(minuteSteps(packed ? d.packed : d.sent))}</span></div>
      <h3>${escapeHtml(d.customer)}</h3>
      ${riderAddress(d)}
      <div class="rclinks">
        ${phone ? `<a class="btn sec" href="tel:${escapeHtml(phone)}">${icon("telephone-fill")} Call <span class="rcphone">${escapeHtml(d.phone)}</span></a>` : ""}
        ${d.address ? `<a class="btn sec" target="_blank" rel="noopener noreferrer" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(d.address)}">${icon("map")} Map</a>` : ""}
      </div>
      ${riderMessage(d)}
      ${deliveryItems(d)}
      ${riderMoney(d)}
      ${riderSteps(d)}
      <button type="button" class="riderbtn ${packed ? "deliver" : "pack"}" onclick="riderStep(${d.id},'${packed ? "delivered" : "packed"}',this)">${icon(packed ? "check-circle-fill" : "box-seam-fill")} ${packed ? "Delivered" : "Packed"}</button>
      <button type="button" class="btn sec ridercancel" onclick="riderCancel(${d.id},this)">${icon("x-circle")} Cancel</button>
    </article>`;
}
function riderDone(d) {
  const ok = d.status === "delivered";
  return `<details class="riderdone ${d.status}" ${riderOpen.has(d.id) ? "open" : ""} ontoggle="riderOpen[this.open?'add':'delete'](${d.id})">
      <summary>${icon(ok ? "check-circle-fill" : "x-circle-fill")}<span class="rdname"><b>${escapeHtml(d.customer)}</b><small>${escapeHtml(d.no)}</small></span>
        <span class="rdtime"><b>${ok ? clockText(d.delivered) : "Cancelled"}</b><small>${ok ? `took ${tookText(d.totalSeconds)}` : clockText(d.cancelled)}</small></span>${icon("chevron-down")}</summary>
      <div class="rdmore">
        ${d.reason ? `<p class="dlproblem u-m0">Cancelled: ${escapeHtml(d.reason)}</p>` : ""}
        ${riderAddress(d)}
        ${riderMessage(d)}${deliveryItems(d)}${riderMoney(d)}${riderSteps(d)}
      </div></details>`;
}
// whole minutes, so the page is not redrawn every five seconds under his finger
const minuteSteps = (since) => Math.max(1, Math.floor(secondsBetween(since, riderNow()) / 60)) * 60;

async function riderStep(id, status, button) {
  const d = riderRows.find((x) => x.id === id);
  if (!d || button.disabled) return;
  if (
    status === "delivered" &&
    !(await askConfirm(`${d.customer} has the goods?\nThis cannot be changed afterwards.`, {
      title: "Delivered?",
      ok: "Yes, delivered",
      cancel: "Not yet",
    }))
  )
    return;
  button.disabled = true;
  const done = await call("deliveryStep", id, status);
  button.disabled = false;
  if (!done) return loadRider();
  toast(
    status === "packed" ? "✓ Packed. The shop was told." : "✓ Delivered. The shop was told.",
    3000,
  );
  riderRows = riderRows.map((x) => (x.id === id ? done : x));
  riderTab = status === "packed" ? "packed" : ""; // follow the order, then on to the next one
  drawRider();
}
/** He cannot deliver it: the reason goes to the admin, who can send it again. The invoice stays. */
async function riderCancel(id, button) {
  const d = riderRows.find((x) => x.id === id);
  if (!d || button.disabled) return;
  const reason = await askReason(`${d.no}, ${d.customer}. Why can it not be delivered?`, {
    title: "Cancel this delivery?",
    ok: "Cancel the delivery",
    cancel: "Go back",
    placeholder: "e.g. the shop is closed",
  });
  if (!reason) return;
  button.disabled = true;
  const done = await call("deliveryStep", id, "cancelled", reason);
  button.disabled = false;
  if (!done) return loadRider();
  toast("✓ Cancelled. The shop was told.", 3000);
  riderRows = riderRows.map((x) => (x.id === id ? done : x));
  riderTab = "";
  drawRider();
}
