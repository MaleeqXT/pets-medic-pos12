"use strict";
/* WhatsApp autobot (owner, 2026-12-23): a button on Customers & suppliers. The owner sets the day,
   the time and the message. Free way (the start): on that day the dashboard says so and the messages
   go one after the other from the shop's own WhatsApp, one click each. Meta's paid way: every credit
   customer who owes, has a mobile number and agreed gets it by themselves. Settings, sending and history live in Laravel (app/Services/WhatsApp);
   this is only the panel. Always one business: the one on the screen. */

let waData = null; // the panel's data as last read
let waTab = "customers"; // customers | message | connection
let waShow = "owing"; // all | owing | sent | failed | pending
let waFind = "";
const WA_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const WA_FIELDS = {
  name: ["Customer name", "Ahmed Ali"],
  store: ["Store name", ""],
  previous: ["Previous balance", "10,000"],
  new: ["New credit purchases", "5,000"],
  paid: ["Payments received", "3,000"],
  balance: ["Remaining balance", "12,000"],
};
const WA_STATUS = {
  pending: ["warn", "Waiting"],
  sending: ["warn", "Sending"],
  sent: ["ok", "Sent"],
  delivered: ["ok", "Delivered"],
  read: ["ok", "Read"],
  failed: ["danger", "Failed"],
  skipped: ["", "Not needed"],
};
const WA_SHOW = {
  owing: ["With a balance", (r) => r.balance >= 1],
  all: ["All credit customers", () => true],
  sent: ["Reminder sent", (r) => r.month && ["sent", "delivered", "read"].includes(r.last.status)],
  failed: ["Reminder failed", (r) => r.month && r.last.status === "failed"],
  pending: [
    "Reminder pending",
    (r) => r.balance >= 1 && !(r.month && !["pending", "sending"].includes(r.last.status)),
  ],
};
const waCall = (action, body) => call("whatsapp", action, { business: bizF }, body);
const waFree = () => waData.settings.mode !== "api";
const waWhen = (at) => (at ? `${formatDate(at.slice(0, 10))} ${at.slice(11)}` : "");
const waBadge = (log) => {
  const [cls, words] = WA_STATUS[log.status] || ["", log.status];
  return `<span class="chip ${cls}">${words}</span>`;
};

async function whatsappAutobot(tab = "customers", find = "") {
  waTab = tab;
  waFind = find;
  waShow = "owing";
  waData = null;
  openModal(
    `<h3>${icon("whatsapp")} WhatsApp autobot</h3><div class="empty waiting">Reading the balances…</div>`,
  );
  document.getElementById("modal").classList.add("full");
  await waLoad();
}
async function waLoad() {
  const d = await waCall("show");
  if (!d || d === true) return waData || closeModal();
  d.customers.forEach((r) => (r.month = r.last?.billing_period === d.month));
  waData = d;
  waDraw();
}
function waDraw() {
  const s = waData.settings;
  const free = waFree();
  if (free && waTab === "connection") waTab = "customers";
  const auto = s.enabled
    ? `<span class="chip ok" id="waon">${free ? "Reminds you on the day" : "Automatic: on"}</span> ${waData.next ? `next ${escapeHtml(waWhen(waData.next))}` : "no date left"}`
    : '<span class="chip" id="waon">No day set</span>';
  const warn = [
    waData.not_ready,
    !free && s.enabled && !waData.sender_on
      ? "The sender is not running on this PC. Start the app with Start Pets Medic.cmd."
      : "",
    ...waData.books
      .filter((b) => b.stale)
      .map(
        (b) =>
          `${b.name}'s books are from ${waWhen(b.as_of)}: ${free ? "a payment since then is not in these balances" : "its customers get no automatic message until newer books come"}.`,
      ),
  ].filter(Boolean);
  openModal(`<h3>${icon("whatsapp")} WhatsApp autobot · ${escapeHtml(bizName(bizF))}</h3>
    <p class="u-m-0-0-6" id="waauto">${auto}</p>
    ${waData.due && waData.customers.some((r) => r.due) ? `<div class="wawarn" id="wadue">${icon("bell")} <b>Today is the day.</b> ${waData.customers.filter((r) => r.due).length} customers are waiting. <button class="btn sm" onclick="waQueue(waData.customers.filter((r) => r.due))">${icon("whatsapp")} Start</button></div>` : ""}
    ${warn.map((w) => `<div class="wawarn">${icon("exclamation-triangle")} ${escapeHtml(w)}</div>`).join("")}
    <div class="seg groups u-mb10" id="watabs">${[
      ["customers", "Customers"],
      ["message", "Dates and message"],
      ["connection", "Connection"],
    ]
      .filter(([k]) => !free || k !== "connection")
      .map(
        ([k, l]) =>
          `<button class="${waTab === k ? "on" : ""}" data-k="${k}" onclick="waTab='${k}';waDraw()">${l}</button>`,
      )
      .join("")}</div>
    <div id="wabody"></div>`);
  document.getElementById("modal").classList.add("full");
  ({ customers: waCustomers, message: waMessage, connection: waConnection })[waTab](
    document.getElementById("wabody"),
  );
}

/* ---- customers ---- */
function waCustomers(box) {
  const t = waData.totals;
  const tile = (l, v, cls = "") =>
    `<div class="kpi ${cls}"><div class="l">${l}</div><div class="v s">${v}</div></div>`;
  const waiting = waData.customers.filter(WA_SHOW.pending[1]).length;
  box.innerHTML = `<div class="kpi-row" id="watiles">${tile("Credit customers", t.customers)}${tile("Total outstanding", stMoney(t.outstanding), "d")}${tile("Reminders sent this month", t.sent)}${tile(waData.receipts ? "Delivered" : waFree() ? "Sent by you" : "Accepted by WhatsApp", waData.receipts ? t.delivered : t.sent)}${tile("Failed", t.failed, t.failed ? "d" : "")}${tile("Customers pending", waiting, "w")}</div>
    <div class="row u-mb8">
      <div class="fld"><label for="waq">Find a customer</label><input id="waq" type="search" placeholder="Name or phone" value="${escapeHtml(waFind)}" oninput="waFind=this.value;waRows()"></div>
      <div class="fld"><label for="waw">Show</label><select id="waw" onchange="waShow=this.value;waRows()">${Object.entries(
        WA_SHOW,
      )
        .map(([k, [l]]) => `<option value="${k}"${k === waShow ? " selected" : ""}>${l}</option>`)
        .join("")}</select></div>
    </div>
    <div class="ldbar" id="waacts"></div>
    <div id="walist"></div>`;
  waRows();
}
function waShown() {
  const words = waFind.trim().toLowerCase();
  const digits = words.replace(/\D/g, "").replace(/^0/, "");
  return waData.customers
    .filter(WA_SHOW[waShow][1])
    .filter(
      (r) =>
        !words ||
        r.name.toLowerCase().includes(words) ||
        (digits.length > 2 && `${r.phone || ""} ${r.phone_raw}`.includes(digits)),
    );
}
/** This PC's own account of the customer, where the number can be typed. */
function waOwn(r) {
  const mine = r.accounts.find((a) => a.startsWith(xpSelf() + ":"));
  return mine ? +mine.split(":")[1] : null;
}
function waRows() {
  const rows = waShown();
  const ready = rows.filter((r) => !r.stops),
    ask = rows.filter((r) => r.phone && !r.consent && r.balance >= 1),
    failed = waData.totals.failed;
  const noNumber = rows.filter((r) => r.balance >= 1 && !r.phone).length;
  const free = waFree();
  document.getElementById("waacts").innerHTML =
    `${free ? `<button class="btn sm" id="wafreeall"${ready.length ? "" : " disabled"} onclick="waQueue(waShown().filter((r) => !r.stops))">${icon("whatsapp")} Start sending, free (${ready.length})</button>` : `<button class="btn sm" id="wasendall"${ready.length && !waData.not_ready ? "" : " disabled"} onclick="waSend()">${icon("send")} Send to all shown (${ready.length})</button>`}
    ${ask.length && !free ? `<button class="btn sm sec" id="waagreeall" onclick="waAgreeAll()">${icon("check2-all")} All shown with a number agreed (${ask.length})</button>` : ""}
    ${failed && !free ? `<button class="btn sm sec" id="waretry" onclick="waRetry()">${icon("arrow-repeat")} Try the failed ones again (${failed})</button>` : ""}
    ${noNumber ? `<span class="chip danger" id="wanonum">${noNumber} without a WhatsApp number</span>` : ""}`;
  const line = (r) => {
    const i = waData.customers.indexOf(r),
      own = waOwn(r);
    const number = r.phone
      ? `+${escapeHtml(r.phone)}${own ? ` <button type="button" class="link" onclick="profileModal(${own})">Change</button>` : ""}`
      : own
        ? `<button type="button" class="btn sm sec" onclick="profileModal(${own})">${icon("telephone-plus")} Add number</button>`
        : `<span class="muted">Add it at ${escapeHtml(r.branch_name)}</span>`;
    const last = r.last
      ? `${waBadge(r.last)}${r.last.error_message ? `<div class="muted u-fs11">${escapeHtml(r.last.error_message)}</div>` : ""}`
      : '<span class="muted">–</span>';
    return `<tr data-name="${escapeHtml(r.name)}">
        <td class="b">${escapeHtml(r.name)}${waData.books.length > 1 ? `<div class="muted u-fs11">${escapeHtml(r.branch_name)}</div>` : ""}</td>
        <td data-l="Phone">${number}</td>
        <td data-l="Outstanding" class="n b">${stNumber(r.balance)}</td>
        ${free ? "" : `<td data-l="Agreed"><input type="checkbox" class="u-w-auto" aria-label="${escapeHtml(r.name)} agreed to messages"${r.consent ? " checked" : ""} onchange="waAgree(${i},this.checked)"></td>`}
        <td data-l="Last reminder">${r.last_sent ? escapeHtml(waWhen(r.last_sent)) : '<span class="muted">never</span>'}</td>
        <td data-l="Status">${last}</td>
        <td><div class="umacts"><button type="button" class="btn sm" title="${escapeHtml(r.stops || waData.not_ready || "Send WhatsApp reminder")}"${r.stops || waData.not_ready ? " disabled" : ""} onclick="${free ? `waQueue([waData.customers[${i}]])` : `waSend(${i})`}">${icon("send")} Send reminder</button>
          <button type="button" class="btn sm sec" onclick="waHistory(${i})">${icon("clock-history")} History</button></div></td>
      </tr>`;
  };
  document.getElementById("walist").innerHTML = rows.length
    ? `<div class="tablewrap"><table class="umtable" id="watable">
        <thead><tr><th>Customer</th><th>Phone</th><th class="n">Outstanding</th>${free ? "" : "<th>Agreed</th>"}<th>Last reminder</th><th>Status</th><th></th></tr></thead>
        <tbody>${rows.map(line).join("")}</tbody></table></div>`
    : '<div class="empty">No customer for this choice.</div>';
}
const waIds = (rows) => rows.map((r) => ({ branch: r.branch, party_id: r.party_id }));
async function waAgree(i, consent) {
  await waCall("consent", { consent, customers: waIds([waData.customers[i]]) });
  await waLoad();
}
async function waAgreeAll() {
  const rows = waShown().filter((r) => r.phone && !r.consent && r.balance >= 1);
  const sure = await askConfirm(
    `Have these ${rows.length} customers agreed to get WhatsApp messages from ${bizName(bizF)}?\n\nWhatsApp can block the shop's number when people who did not agree report the messages.`,
    { title: "Customers agreed", ok: "Yes, they agreed" },
  );
  if (sure && (await waCall("consent", { consent: true, customers: waIds(rows) })))
    toast(`✓ ${rows.length} marked as agreed`);
  await waLoad();
}
async function waSend(i) {
  const rows = i === undefined ? waShown().filter((r) => !r.stops) : [waData.customers[i]];
  const sure = await askConfirm(
    rows.length === 1
      ? `Send a WhatsApp reminder to ${rows[0].name}?\n\nNumber: +${rows[0].phone}\nOutstanding: Rs ${stNumber(rows[0].balance)}${rows[0].last_sent ? `\nLast reminder: ${waWhen(rows[0].last_sent)}` : ""}`
      : `Send a WhatsApp reminder to ${rows.length} customers now?\n\nMeta charges for each message.`,
    { title: "WhatsApp reminder", ok: "Send" },
  );
  const done = sure && (await waCall("send", { customers: waIds(rows) }));
  if (done)
    toast(
      `✓ ${done.queued} going out${done.left.length ? `, ${done.left.length} left out` : ""}`,
      4000,
    );
  await waLoad();
}
async function waRetry() {
  const sure = await askConfirm(
    `Send this month's failed reminders again?\n\nWhere it says "not known if this one went", ask the customer first.`,
    { title: "Try again", ok: "Send again" },
  );
  const done = sure && (await waCall("retry", {}));
  if (done) toast(`✓ ${done.queued} going out again`, 3000);
  await waLoad();
}
async function waHistory(i) {
  const r = waData.customers[i];
  const d = await waCall("history", { branch: r.branch, party_id: r.party_id });
  if (!d) return;
  openModal(`<h3>${icon("clock-history")} ${escapeHtml(r.name)}: reminders</h3>
    <p class="muted">Bought on credit ${stMoney(r.total_credit)} · paid ${stMoney(r.total_paid)} · owes <b>${stMoney(r.balance)}</b></p>
    ${
      d.logs.length
        ? `<div class="tablewrap"><table id="wahist"><thead><tr><th>Date</th><th>Number</th><th class="n">Balance told</th><th>Kind</th><th>Status</th></tr></thead><tbody>${d.logs
            .map(
              (l) =>
                `<tr><td>${escapeHtml(waWhen(l.at))}</td><td>${l.phone_number ? "+" + escapeHtml(l.phone_number) : ""}</td><td class="n">${stNumber(l.outstanding_balance)}</td><td>${
                  l.message_type === "free"
                    ? "Own WhatsApp, " + escapeHtml(l.by || "")
                    : l.message_type === "automatic"
                      ? "Automatic"
                      : "By " + escapeHtml(l.by || "hand")
                }</td><td>${waBadge(l)}${l.error_message ? `<div class="muted u-fs11">${escapeHtml(l.error_message)}</div>` : ""}</td></tr>`,
            )
            .join("")}</tbody></table></div>`
        : '<div class="empty">No reminder yet.</div>'
    }
    <div class="sb u-mt10"><span></span><button class="btn sec" onclick="waDraw()">${icon("arrow-left")} Back</button></div>`);
  document.getElementById("modal").classList.add("wide");
}

/* ---- the free way: the shop's own WhatsApp, one customer after the other ---- */
let waLine = null; // { rows, at, opened, sent }
const waVia = () => localStorage.getItem("waVia") || "web"; // web = WhatsApp Web, app = WhatsApp on this PC
function waText(r) {
  const s = waData.settings;
  const words = {
    name: r.name,
    store: s.store_name,
    previous: stNumber(r.previous),
    new: stNumber(r.new_credit),
    paid: stNumber(r.paid),
    balance: stNumber(r.balance),
  };
  return s.message.replace(/\{(\w+)\}/g, (all, k) => words[k] ?? all);
}
function waQueue(rows) {
  waLine = { rows, at: 0, opened: false, sent: 0 };
  waStep();
}
function waStep() {
  const { rows, at, opened, sent } = waLine;
  const r = rows[at];
  if (!r) return waLeave();
  const last = at === rows.length - 1;
  openModal(`<h3>${icon("whatsapp")} ${escapeHtml(r.name)}${rows.length > 1 ? ` <span class="chip" id="wapos">${at + 1} of ${rows.length}</span>` : ""}</h3>
    <p class="u-m-0-0-6">+${escapeHtml(r.phone)} · owes <b>${stMoney(r.balance)}</b>${sent ? ` · ${sent} sent` : ""}</p>
    <textarea id="waltext" rows="9" aria-label="Message">${escapeHtml(waText(r))}</textarea>
    <p class="u-mt6" id="walsay">${opened ? "WhatsApp is open with this message: press its send button there, then come back." : "WhatsApp opens with this message written. You only press send."}</p>
    <div class="flex wrap u-mt8">${
      opened
        ? `<button class="btn" id="walsent" onclick="waNext(true)">${icon("check2")} ${last ? "Sent, finish" : "Sent, open the next"}</button>
      <button class="btn sec" id="walnot" onclick="waNext(false)">Not sent${last ? "" : ", open the next"}</button>
      <button class="btn sec" onclick="waOpen()">Open again</button>`
        : `<button class="btn" id="walopen" onclick="waOpen();waStep()">${icon("whatsapp")} Open WhatsApp</button>`
    }<span class="sp"></span><button class="btn sec" id="walstop" onclick="waLeave()">Stop</button></div>
    <div class="fld u-mt10"><label for="walvia">Open in</label><select id="walvia" onchange="localStorage.setItem('waVia',this.value)"><option value="web">WhatsApp Web (browser)</option><option value="app"${waVia() === "app" ? " selected" : ""}>WhatsApp app on this PC or phone</option></select></div>`);
  document.getElementById("modal").classList.add("wide");
  document.getElementById(opened ? "walsent" : "walopen").focus();
}
/** Straight from the click, so the browser allows it. */
function waOpen(r = waLine.rows[waLine.at], text = document.getElementById("waltext").value) {
  const q = `send?phone=${r.phone}&text=${encodeURIComponent(text)}`;
  if (waVia() === "app") location.href = "whatsapp://" + q;
  else if (!window.open("https://web.whatsapp.com/" + q, "pm-whatsapp"))
    return toast("⚠ Allow pop-ups for this page, then try again", 4000);
  waLine.opened = true;
}
async function waNext(sent) {
  const line = waLine,
    r = line.rows[line.at++];
  line.opened = false;
  if (sent) line.sent++;
  const next = line.rows[line.at];
  if (next) waOpen(next, waText(next));
  // written down behind the click; a failure is shown by call()
  const saved = sent ? waCall("byHand", { customers: waIds([r]) }) : null;
  if (next) waStep();
  if (sent && !(await saved)) line.sent--;
  if (!next) waLeave();
}
async function waLeave() {
  if (waLine?.sent) toast(`✓ ${waLine.sent} sent, free`, 3000);
  waLine = null;
  await waLoad();
  waDueBar();
}

/* On the set day a bar at the foot of the dashboard says so, for the business on the screen. */
async function waDueBar() {
  const old = document.getElementById("waduebar");
  if (!window.PM_WEB || mode !== "office" || !can("admin.whatsapp") || !bizF || headOffice())
    return old?.remove();
  const biz = bizF,
    later = "waLater:" + biz + today();
  const r = await window.db.whatsapp("due", { business: biz });
  document.getElementById("waduebar")?.remove();
  if (!r.ok || !r.data.left || biz !== bizF || sessionStorage.getItem(later)) return;
  document.body.appendChild(
    makeElement(`<div id="waduebar" role="status">${icon("whatsapp")} <span><b>${escapeHtml(bizName(biz))}: WhatsApp reminder day.</b> ${r.data.left} customers are waiting.</span>
      <button class="btn sm" onclick="this.parentElement.remove();whatsappAutobot()">Open</button>
      <button class="link" onclick="sessionStorage.setItem('${later}','1');this.parentElement.remove()">Later</button></div>`),
  );
}
setInterval(() => typeof appData !== "undefined" && appData && waDueBar(), 5 * 60 * 1000);
setTimeout(() => typeof appData !== "undefined" && appData && waDueBar(), 6000);

/* ---- dates and message ---- */
function waMessage(box) {
  const s = waData.settings;
  const opt = (v, l, on) => `<option value="${v}"${on ? " selected" : ""}>${l}</option>`;
  box.innerHTML = `<div class="fld u-mb10"><label for="wamode">How to send</label><select id="wamode" onchange="waMode()">${opt("free", "Free: from my own WhatsApp, one click per customer", waFree())}${opt("api", "Paid: fully automatic through Meta (needs keys and approval)", !waFree())}</select></div>
    <div class="wacols"><div>
      <label class="waswitch"><input type="checkbox" class="u-w-auto" id="waen"${s.enabled ? " checked" : ""}> <b id="waenl"></b></label>
      <p class="muted u-fs11 u-m0" data-m="api">Switch this on in one place only (this PC or the website), or customers get the message twice.</p>
      <div class="row u-mt8">
        <div class="fld"><label for="wafq">When</label><select id="wafq" onchange="waFreq()">${opt("monthly", "Every month", s.frequency === "monthly")}${opt("weekly", "Every week", s.frequency === "weekly")}${opt("dates", "On the dates I choose", s.frequency === "dates")}</select></div>
        <div class="fld" data-f="monthly"><label for="waday">Day of the month</label><select id="waday">${opt(31, "Last day", s.send_day === 31)}${Array.from({ length: 30 }, (_, i) => opt(i + 1, i + 1, s.send_day === i + 1)).join("")}</select></div>
        <div class="fld" data-f="weekly"><label for="wawd">Day</label><select id="wawd">${WA_DAYS.map((d, i) => opt(i + 1, d, s.weekday === i + 1)).join("")}</select></div>
        <div class="fld sm" data-f="monthly weekly"><label for="watime">Time</label><input id="watime" type="time" value="${escapeHtml(s.send_time)}"></div>
      </div>
      <div data-f="dates"><div class="row u-mt8"><div class="fld"><label for="wadate">Add a date</label><input id="wadate" type="date" min="${today()}"></div><div class="fld sm"><label for="wadtime">Time</label><input id="wadtime" type="time" value="${escapeHtml(s.send_time)}"></div><div class="fld xs u-self-end"><button type="button" class="btn sm sec" onclick="waAddDate()">${icon("plus-lg")} Add</button></div></div><div id="wadates" class="flex wrap u-mt8"></div></div>
      <div class="row u-mt8">
        <div class="fld"><label for="wastore">Store name</label><input id="wastore" maxlength="60" value="${escapeHtml(s.store_name)}" oninput="waPreview()"></div>
        <div class="fld sm"><label for="wacc">Country code</label><input id="wacc" inputmode="numeric" maxlength="4" value="${escapeHtml(s.country_code)}"></div>
        <div class="fld" data-m="api"><label for="walang">Message language</label><select id="walang">${[
          ["en", "English / Roman Urdu"],
          ["en_US", "English (US)"],
          ["en_GB", "English (UK)"],
          ["ur", "Urdu"],
        ]
          .map(([k, l]) => opt(k, l, s.language === k))
          .join("")}</select></div>
      </div>
      <div class="fld u-mt8"><label for="wamsg">Message</label><textarea id="wamsg" rows="14" maxlength="1000" oninput="waPreview()"></textarea></div>
      <div class="flex wrap u-mt6">${Object.entries(WA_FIELDS)
        .map(
          ([k, [l]]) =>
            `<button type="button" class="btn sm sec" onclick="waField('${k}')">${icon("plus-lg")} ${l}</button>`,
        )
        .join("")}</div>
    </div>
    <div><b>How the customer sees it</b><div class="wabubble" id="wapv"></div>
      <div id="waappr" data-m="api"></div></div></div>
    <div class="flex wrap u-mt10"><button class="btn" id="wasave" onclick="waSave()">${icon("check2")} Save</button>
      <button class="btn sec" id="wasubmit" data-m="api" onclick="waSubmit()">${icon("patch-check")} Save and send to Meta for approval</button></div>`;
  document.getElementById("wamsg").value = s.message;
  waDates = [...(s.dates || [])];
  waFreq();
  waMode();
  waDrawDates();
  waPreview();
}
let waDates = [];
function waMode() {
  const api = document.getElementById("wamode").value === "api";
  document
    .querySelectorAll("#wabody [data-m]")
    .forEach((x) => (x.style.display = api ? "" : "none"));
  document.getElementById("waenl").textContent = api
    ? "Send by itself on the day below"
    : "Remind me on the day below, with the messages ready";
}
function waFreq() {
  const now = document.getElementById("wafq").value;
  document
    .querySelectorAll("#wabody [data-f]")
    .forEach((x) => (x.style.display = x.dataset.f.split(" ").includes(now) ? "" : "none"));
}
function waAddDate() {
  const box = document.getElementById("wadate"),
    time = document.getElementById("wadtime").value;
  if (!box.value || !time) return toast("⚠ Choose a date and a time");
  const at = `${box.value} ${time}`;
  if (!waDates.includes(at)) waDates = [...waDates, at].sort();
  box.value = "";
  waDrawDates();
}
function waDrawDates() {
  document.getElementById("wadates").innerHTML =
    waDates
      .map(
        (d, i) =>
          `<span class="chip ok">${escapeHtml(waWhen(d))} <button type="button" class="link" aria-label="Remove ${escapeHtml(waWhen(d))}" onclick="waDates.splice(${i},1);waDrawDates()">${icon("x-lg")}</button></span>`,
      )
      .join("") || '<span class="muted">No date yet</span>';
}
function waField(k) {
  const box = document.getElementById("wamsg");
  box.setRangeText(`{${k}}`, box.selectionStart, box.selectionEnd, "end");
  box.focus();
  waPreview();
}
function waPreview() {
  const s = waData.settings,
    text = document.getElementById("wamsg").value,
    store = document.getElementById("wastore").value;
  document.getElementById("wapv").textContent = text.replace(/\{(\w+)\}/g, (all, k) =>
    k === "store" ? store : WA_FIELDS[k]?.[1] || all,
  );
  const same = s.template_message && s.template_message.trim() === text.trim();
  document.getElementById("waappr").innerHTML = !s.template_name
    ? '<span class="chip warn">Not sent to Meta for approval yet</span>'
    : same
      ? waApproval(s)
      : `<span class="chip warn">Changed: customers still get the ${s.template_status === "APPROVED" ? "approved" : "earlier"} message until Meta approves this one</span>`;
}
const waApproval = (s) =>
  `<span class="chip ${s.template_status === "APPROVED" ? "ok" : ["PENDING", "IN_APPEAL", null].includes(s.template_status) ? "warn" : "danger"}" id="wast">${escapeHtml({ APPROVED: "Approved by Meta", PENDING: "Waiting for Meta's approval", REJECTED: "Refused by Meta", PAUSED: "Paused by Meta", NOT_FOUND: "Not found at Meta", UNUSABLE: "Cannot be used" }[s.template_status] || "Not checked yet")}</span>${s.template_note ? ` <span class="muted">${escapeHtml(s.template_note)}</span>` : ""}`;
function waForm(more = {}) {
  const v = (id) => document.getElementById(id).value;
  return {
    mode: v("wamode"),
    enabled: document.getElementById("waen").checked,
    frequency: v("wafq"),
    send_day: +v("waday"),
    weekday: +v("wawd"),
    dates: waDates,
    send_time: v("watime"),
    store_name: v("wastore").trim(),
    country_code: v("wacc").replace(/\D/g, ""),
    language: v("walang"),
    message: v("wamsg"),
    template_name: waData.settings.template_name,
    ...more,
  };
}
async function waSave() {
  // a date that was picked but not added yet is meant too
  if (document.getElementById("wafq").value === "dates" && document.getElementById("wadate").value)
    waAddDate();
  const done = await waCall("saveSettings", waForm());
  if (!done) return false;
  toast(done.next ? `✓ Saved. Next: ${waWhen(done.next)}` : "✓ Saved", 3000);
  await waLoad();
  return true;
}
async function waSubmit() {
  if (!(await waSave())) return;
  const done = await waCall("submit", {});
  if (!done) return;
  toast(
    done.template_status === "APPROVED"
      ? "✓ Meta approved the message"
      : "✓ Sent to Meta. Press Check in Connection later to see the answer.",
    5000,
  );
  await waLoad();
}

/* ---- connection ---- */
function waConnection(box) {
  const s = waData.settings,
    miss = waData.missing;
  box.innerHTML = `<div class="watable"><p>${
    miss.length
      ? `<span class="chip danger" id="waconn">Not connected</span> Missing in the .env file: <b>${miss.map(escapeHtml).join(", ")}</b>`
      : '<span class="chip ok" id="waconn">Keys are in place</span> Press Check to ask Meta.'
  }</p>
    <p>Message: ${waApproval(s)}</p>
    <p>Delivery reports: ${waData.receipts ? '<span class="chip ok">set up</span>' : '<span class="chip">off</span> "Sent" means WhatsApp accepted it, not that it reached the phone.'}</p>
    <div id="waanswer"></div>
    <div class="flex wrap u-mt8"><button class="btn sm" id="wacheck" onclick="waCheck(this)"${miss.length ? " disabled" : ""}>${icon("arrow-repeat")} Check</button></div>
    <div class="row u-mt12"><div class="fld"><label for="wato">Send a test message to</label><input id="wato" inputmode="tel" placeholder="03xx xxxxxxx"></div>
      <div class="fld xs u-self-end"><button class="btn sm sec" id="watest" onclick="waTest(this)"${miss.length ? " disabled" : ""}>${icon("send")} Send test</button></div></div>
    <details class="u-mt12"><summary class="muted">Use a message already made at Meta</summary>
      <p class="muted">Its fields must be {{1}} name, {{2}} store, {{3}} previous balance, {{4}} new credit, {{5}} paid, {{6}} balance.</p>
      <div class="row"><div class="fld"><label for="watn">Template name</label><input id="watn" value="${escapeHtml(s.template_name || "")}" placeholder="credit_reminder"></div>
      <div class="fld xs u-self-end"><button class="btn sm sec" onclick="waTemplate()">Save</button></div></div></details></div>`;
}
async function waCheck(button) {
  button.disabled = true;
  const d = await waCall("check", {});
  if (!d) return (button.disabled = false);
  await waLoad();
  document.getElementById("waconn").textContent = "Connected";
  document.getElementById("waanswer").innerHTML =
    `<p><b>${escapeHtml(d.number || "")}</b> ${escapeHtml(d.name || "")}</p>`;
}
async function waTest(button) {
  button.disabled = true;
  const d = await waCall("test", { phone: document.getElementById("wato").value });
  button.disabled = false;
  if (d)
    toast(
      `✓ WhatsApp accepted the test for +${d.to}${d.own ? "" : " (Meta's sample message, yours is not approved yet)"}`,
      5000,
    );
}
async function waTemplate() {
  const s = waData.settings;
  const name = document.getElementById("watn").value.trim() || null;
  if (!(await waCall("saveSettings", { ...s, dates: s.dates || [], template_name: name }))) return;
  toast("✓ Saved. Press Check to read it from Meta.", 3000);
  await waLoad();
}
