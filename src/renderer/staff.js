"use strict";
/* ===================== Staff, named logins and salaries (owner 2026-12-10) =====================
   src/db/staff.js. Counter: when the owner has switched staff logins on, the counter asks
   "Who is working?" (name, then PIN) before anything is entered, and the header shows the person
   with a Switch button. Off: the counter works as before ("Counter").
   Admin → User management → Staff & salaries: People (owner adds and edits; a manager sees the list
   without salaries and may hand out an advance), Salary sheet and Activity (owner only).
   Owner's money rules: salary is an expense when paid; an advance is cut from the next salary. */

const isOwner = () => mode === "office" && (appData.meta.role || "owner") === "owner";
const needLogin = () => mode === "counter" && appData.meta.logins && !appData.meta.person;
const ROLE_TXT = {
  owner: "Owner",
  manager: "Manager",
  cashier: "Cashier",
  staff: "Staff (no login)",
};

/* ---- counter: who is working ---- */
let loginPick = null;
function loginScreen(v) {
  const people = appData.meta.people || [];
  const p = people.find((x) => x.id === loginPick);
  v.appendChild(
    makeElement(`<div class="scr" id="loginscr" style="max-width:560px;margin:40px auto;text-align:center">
        <h2 style="justify-content:center">${icon("person-badge")} Who is working?</h2>
        <p class="muted">Choose your name, then type your PIN. Everything you enter is saved under your name.</p>
        ${
          p
            ? `<div style="margin-top:14px"><div class="b" style="font-size:18px">${escapeHtml(p.name)}</div>
                <input id="cpin" type="password" inputmode="numeric" placeholder="PIN" style="font-size:20px;text-align:center;letter-spacing:6px;max-width:200px;margin:10px auto;display:block" onkeydown="if(event.key==='Enter')doCounterLogin()">
                <div class="flex" style="justify-content:center"><button class="btn sec" onclick="loginPick=null;render()">Back</button><button class="btn" onclick="doCounterLogin()">Start</button></div></div>`
            : `<div class="flex" style="flex-wrap:wrap;justify-content:center;gap:10px;margin-top:14px">${people
                .map(
                  (x) =>
                    `<button class="btn sec" style="min-width:150px;padding:14px" data-p="${x.id}" onclick="loginPick=${x.id};render()">${icon("person")} ${escapeHtml(x.name)}<div class="muted u-fs11">${escapeHtml(ROLE_TXT[x.role] || "")}</div></button>`,
                )
                .join("")}</div>`
        }
      </div>`),
  );
  if (p) setTimeout(() => document.getElementById("cpin")?.focus(), 50);
}
async function doCounterLogin() {
  const pin = document.getElementById("cpin")?.value || "";
  const r = await window.db.counterLogin(loginPick, pin);
  if (!r.ok || !r.data) {
    toast(r.ok ? "Wrong PIN" : r.error, 2000);
    const b = document.getElementById("cpin");
    if (b) b.value = "";
    return;
  }
  loginPick = null;
  toast(`✓ ${r.data.name}`);
  cSub = "sale";
  await refresh();
  render();
}
async function switchPerson() {
  await call("counterLogout");
  loginPick = null;
  bill = null;
  await refresh();
  render();
}
const personChip = () =>
  appData.meta.logins && appData.meta.person && mode === "counter"
    ? `<button class="obtn" id="personBtn" title="Switch person" onclick="switchPerson()">${icon("person")} ${escapeHtml(appData.meta.person.name)}</button>`
    : "";

/* ---- admin: User management → Staff & salaries ---- */
let stView = "people",
  stMonth = "",
  actFrom = "",
  actTo = "",
  actUser = "";
ownerPages.Staff = (v) => {
  const owner = isOwner();
  if (!owner) stView = "people";
  const views = [
    ["people", "People"],
    ...(owner
      ? [
          ["sheet", "Salary sheet"],
          ["activity", "Activity"],
        ]
      : []),
  ];
  v.appendChild(
    makeElement(
      `<div><div class="pills" id="stseg">${views.map(([k, l]) => `<button class="${stView === k ? "on" : ""}" onclick="stView='${k}';render()">${l}</button>`).join("")}</div><div id="stbox"></div></div>`,
    ),
  );
  const box = document.getElementById("stbox");
  if (stView === "sheet") return salarySheetView(box);
  if (stView === "activity") return activityView(box);
  peopleView(box, owner);
};

// This month's salary once the advance is cut: what is still to be handed over.
function salaryAfter(s) {
  const d = s.due;
  if (!d || !s.active) return "—";
  if (d.left <= 0)
    return `<span class="chip ok">${escapeHtml(monthName(d.month))} paid</span>${d.advance > 0 ? `<div class="muted u-fs11">${formatNumber(d.advance)} cut next month</div>` : ""}`;
  const later = d.advance - d.suggestedCut;
  const parts = [
    d.paidSoFar ? `${formatNumber(d.paidSoFar)} already paid` : "",
    d.suggestedCut ? `${formatNumber(d.suggestedCut)} advance cut` : "",
    later > 0 ? `${formatNumber(later)} cut later` : "",
  ].filter(Boolean);
  return `<b>${formatNumber(d.toPay)}</b>${parts.length ? `<div class="muted u-fs11">${parts.join(" · ")}</div>` : ""}`;
}
const monthName = (m) =>
  new Date(`${m}-01T00:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
const clockTime = (datetime) =>
  new Date(datetime.replace(" ", "T")).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });

function peopleView(box, owner) {
  const list = appData.staff || [];
  const logins = !!appData.meta.logins;
  box.innerHTML = `${
    owner
      ? `<div class="card" id="logincard"><div class="sb"><div><h3 class="u-m0">Staff logins: <span class="chip ${logins ? "ok" : ""}">${logins ? "ON" : "OFF"}</span></h3>
          <div class="hint u-mt4 help">${
            logins
              ? "The counter asks who is working (name and PIN), and every entry is saved under that person. Managers can open admin with their own PIN."
              : "Off: the counter works without names or PINs (entries are saved as “Counter”) and only the owner’s PIN opens admin. The staff list, salaries and advances work either way."
          } The owner’s admin PIN always stays: without it anyone at the counter could open the profit and cost pages.</div></div>
          <button class="btn ${logins ? "sec" : ""}" id="loginsBtn" onclick="setLogins(${!logins})">${logins ? "Switch off" : "Switch on"}</button></div></div>`
      : ""
  }
    <div class="card"><div class="sb"><h3>Staff</h3>${owner ? `<button class="btn sm" onclick="editStaff()">+ Add person</button>` : ""}</div>
      <div class="hint help">Roles: <b>Owner</b> everything · <b>Manager</b> counter, admin pages and staff advances (not salaries or staff setup) · <b>Cashier</b> the counter · <b>Staff</b> no login (e.g. delivery). Salary is booked as an expense when it is paid; an advance is cut from the next salary.</div>
      ${
        list.length
          ? `<div class="tablewrap u-mt6"><table id="sttable" class="umtable sttable"><thead><tr><th>Name</th><th>Role</th><th>Job</th><th>Business</th>${owner ? "<th class='n'>Salary / month</th>" : ""}<th class="n">Advance owed</th>${owner ? "<th class='n'>Salary after advance</th>" : ""}<th>Login</th><th></th></tr></thead><tbody>${list
              .map(
                (s) =>
                  `<tr${s.active ? "" : ' class="muted"'}><td class="b">${escapeHtml(s.name)}${s.active ? "" : ` <span class="chip">left ${escapeHtml(formatDate(s.left_on))}</span>`}${s.phone ? `<div class="muted" style="font-size:11px;font-weight:400">${escapeHtml(s.phone)}</div>` : ""}</td><td data-l="Role">${escapeHtml(ROLE_TXT[s.role])}</td><td data-l="Job">${escapeHtml(s.job)}</td><td data-l="Business">${s.business ? escapeHtml(bizName(s.business)) : '<span class="muted">—</span>'}</td>${owner ? `<td data-l="Salary / month" class="n">${s.salary ? formatNumber(s.salary) : "—"}</td>` : ""}<td data-l="Advance owed" class="n">${s.advance ? `<b>${formatNumber(s.advance)}</b>` : "—"}</td>${owner ? `<td data-l="Salary after advance" class="n">${salaryAfter(s)}</td>` : ""}<td data-l="Login">${s.login ? (s.hasPin ? '<span class="chip ok">PIN set</span>' : '<span class="chip warn">no PIN yet</span>') : '<span class="muted">—</span>'}</td>
                  <td><div class="umacts">${owner ? `<button type="button" class="btn sm sec" onclick="staffLedgerModal(${s.id})">${icon("card-list")} Statement</button>${s.business || s.advance ? `<button type="button" class="btn sm sec" onclick="advanceDetailsModal(${s.id})">${icon("clock-history")} Advance details</button>` : ""}` : ""}${s.active && s.business ? `<button type="button" class="btn sm sec" onclick="advanceModal(${s.id})">${icon("cash")} Advance</button>` : ""}${owner ? `<button type="button" class="btn sm sec umedit" onclick="editStaff(${s.id})">${icon("pencil")} Edit</button>` : ""}</div></td></tr>`,
              )
              .join("")}</tbody></table></div>`
          : '<div class="empty">Nobody yet.</div>'
      }</div>`;
}

async function setLogins(on) {
  if (
    !on &&
    !(await askConfirm(
      "Switch staff logins off? The counter will work without names and PINs again.",
      {
        ok: "Switch off",
      },
    ))
  )
    return;
  if ((await call("setLogins", on)) === undefined) return;
  toast(on ? "✓ Staff logins on" : "✓ Staff logins off");
  await refresh();
  render();
}

function editStaff(id) {
  const s = id
    ? (appData.staff || []).find((x) => x.id === id)
    : { role: "cashier", business: bizF, active: true };
  if (!s) return;
  const opt = (v, l, cur) =>
    `<option value="${v}" ${v === (cur ?? "") ? "selected" : ""}>${l}</option>`;
  openModal(`<h3>${id ? "Edit — " + escapeHtml(s.name) : "Add a person"}</h3>
    <div class="row">
      <div class="fld"><label>Name *</label><input id="sf_name" value="${escapeHtml(s.name || "")}"></div>
      <div class="fld sm"><label>Phone</label><input id="sf_phone" value="${escapeHtml(s.phone || "")}" placeholder="03xx xxxxxxx"></div>
    </div>
    <div class="row u-mt6">
      <div class="fld sm"><label>Role</label><select id="sf_role" onchange="sfRole()">${Object.entries(
        ROLE_TXT,
      )
        .map(([k, l]) => opt(k, l, s.role))
        .join("")}</select></div>
      <div class="fld sm"><label>Job (optional)</label><input id="sf_job" value="${escapeHtml(s.job || "")}" placeholder="e.g. delivery, salesman"></div>
      <div class="fld sm"><label>Paid by</label><select id="sf_biz">${opt("", "— no salary —", s.business || "")}${Object.entries(
        appData.meta.businessNames,
      )
        .map(([k, n]) => opt(k, escapeHtml(n), s.business || ""))
        .join("")}</select></div>
    </div>
    <div class="row u-mt6">
      <div class="fld sm"><label>Salary per month</label><input id="sf_salary" type="number" min="0" step="500" value="${s.salary || ""}"></div>
      <div class="fld sm"><label>Joined</label><input id="sf_joined" type="date" value="${escapeHtml(s.joined || "")}"></div>
      <div class="fld sm"><label>Left on (blank = working)</label><input id="sf_left" type="date" value="${escapeHtml(s.left_on || "")}"></div>
    </div>
    <div class="row u-mt6">
      <div class="fld sm" id="sf_pinf"><label>${s.hasPin ? "New PIN (blank = keep)" : "PIN (4–8 digits)"}</label><input id="sf_pin" type="password" inputmode="numeric" autocomplete="new-password"></div>
      <div class="fld"><label>Notes</label><input id="sf_notes" value="${escapeHtml(s.notes || "")}"></div>
    </div>
    <p class="muted u-fs11 help">Changes to the role, salary and PIN are kept in the activity record. Nobody is deleted: set “Left on” when someone leaves.</p>
    <div class="sb u-mt10"><span></span><div class="flex"><button class="btn sec" onclick="closeModal()">Cancel</button><button class="btn" onclick="saveStaffForm(${id || 0})">Save</button></div></div>`);
  sfRole();
  setTimeout(() => document.getElementById("sf_name")?.focus(), 50);
}
function sfRole() {
  const r = document.getElementById("sf_role")?.value;
  const f = document.getElementById("sf_pinf");
  if (f) f.hidden = r === "staff";
}
async function saveStaffForm(id) {
  const g = (x) => (document.getElementById(x)?.value || "").trim();
  const role = g("sf_role");
  const r = await call("saveStaff", {
    id: id || undefined,
    name: g("sf_name"),
    phone: g("sf_phone"),
    role,
    job: g("sf_job"),
    business: g("sf_biz"),
    salary: g("sf_salary") || 0,
    joined: g("sf_joined"),
    left_on: g("sf_left"),
    notes: g("sf_notes"),
    pin: role === "staff" ? "" : g("sf_pin"),
  });
  if (!r) return;
  closeModal();
  toast("✓ Saved");
  await refresh();
  render();
}

function advanceModal(id) {
  const s = (appData.staff || []).find((x) => x.id === id);
  if (!s) return;
  openModal(`<h3>${icon("cash-coin")} Salary advance — ${escapeHtml(s.name)}</h3>
    <p class="muted u-fs12">Money handed over before salary day. ${escapeHtml(s.name)} owes it (not an expense); it is cut from the next salary.${s.advance ? ` Already owes <b>${formatNumber(s.advance)}</b>.` : ""}</p>
    <div class="row">
      <div class="fld sm"><label>Amount</label><input id="adv_amt" type="number" min="1" step="500"></div>
      <div class="fld sm"><label>Paid from</label>${modeSelect("adv_m")}</div>
      <div class="fld"><label>Note</label><input id="adv_note" placeholder="optional"></div>
    </div>
    <div class="sb u-mt10"><span class="muted u-fs11">${escapeHtml(bizName(s.business))}</span><div class="flex"><button class="btn sec" onclick="closeModal()">Cancel</button><button class="btn" onclick="saveAdvance(${id})">Give advance</button></div></div>`);
  setTimeout(() => document.getElementById("adv_amt")?.focus(), 50);
}
async function saveAdvance(id) {
  const g = (x) => (document.getElementById(x)?.value || "").trim();
  const r = await call("recordAdvance", {
    staff_id: id,
    amount: g("adv_amt"),
    payment_method: g("adv_m"),
    note: g("adv_note"),
  });
  if (!r) return;
  closeModal();
  toast("✓ Advance recorded");
  await refresh();
  render();
}

// When each advance was taken (date and time), how it was paid, who entered it, and what was cut.
async function advanceDetailsModal(id) {
  const s = (appData.staff || []).find((x) => x.id === id);
  const L = await call("staffLedger", id);
  if (!L || !s) return;
  const rows = L.rows.filter((r) => r.kind === "advance" || r.cut);
  const what = (r) =>
    (r.reversed_of ? "REVERSAL · " : "") +
    (r.kind === "advance" ? "Advance taken" : `Cut from salary ${monthName(r.month)}`);
  const box = (label, value) =>
    `<div class="fld sm"><label>${label}</label><div class="b">${value}</div></div>`;
  openModal(`<h3>${icon("clock-history")} Advance details — ${escapeHtml(s.name)}</h3>
    <div class="row" id="advsum">${box("Salary / month", s.salary ? formatNumber(s.salary) : "—")}${box("Advance owed", formatNumber(L.advance))}${box(`Salary after advance${s.due ? ` (${escapeHtml(monthName(s.due.month))})` : ""}`, salaryAfter(s))}</div>
    ${
      rows.length
        ? `<div class="tablewrap u-mt6" style="max-height:50vh"><table id="advtable"><thead><tr><th>Date</th><th>Time</th><th>What</th><th class="n">Amount</th><th>Paid from</th><th>Entered by</th><th class="n">Advance owed after</th></tr></thead><tbody>${rows
            .map(
              (r) =>
                `<tr${r.reversed_of || r.reversed ? ' class="muted"' : ""}><td class="u-nowrap">${escapeHtml(formatDate(r.datetime.slice(0, 10)))}</td><td class="u-nowrap">${escapeHtml(clockTime(r.datetime))}</td><td>${escapeHtml(what(r))}${r.reversed ? ' <span class="chip">reversed</span>' : ""}${r.note ? ` <span class="muted">· ${escapeHtml(r.note)}</span>` : ""}</td><td class="n">${formatNumber(r.kind === "advance" ? r.amount : -r.cut)}</td><td>${r.kind === "advance" ? escapeHtml(r.payment_method) : "—"}</td><td>${escapeHtml(r.by_name || "—")}</td><td class="n b">${formatNumber(r.advanceAfter)}</td></tr>`,
            )
            .join("")}</tbody></table></div>`
        : '<div class="empty">No advance taken yet.</div>'
    }
    <div class="sb u-mt10"><span class="muted u-fs11">A wrong advance is reversed from Statement.</span><button class="btn sec" onclick="closeModal()">Close</button></div>`);
}

async function staffLedgerModal(id) {
  const L = await call("staffLedger", id);
  if (!L) return;
  openModal(`<h3>${escapeHtml(L.staff.name)} — advances and salary</h3>
    ${
      L.rows.length
        ? `<div class="tablewrap" style="max-height:55vh"><table><thead><tr><th>Date</th><th>What</th><th class="n">Paid out</th><th class="n">Advance cut</th><th class="n">Advance owed</th><th></th></tr></thead><tbody>${L.rows
            .map(
              (r) =>
                `<tr${r.reversed_of ? ' class="muted"' : ""}><td>${escapeHtml(formatDate(r.datetime.slice(0, 10)))}</td><td>${r.reversed_of ? "REVERSAL · " : ""}${r.kind === "advance" ? "Advance" : `Salary ${escapeHtml(r.month)}`}${r.note ? ` <span class="muted">· ${escapeHtml(r.note)}</span>` : ""}</td><td class="n">${formatNumber(r.amount)}</td><td class="n">${r.cut ? formatNumber(r.cut) : ""}</td><td class="n b">${formatNumber(r.advanceAfter)}</td><td>${r.reversed_of ? "" : `<button class="link del" onclick="reverseModal('${r.kind === "advance" ? "staff_advances" : "salary_payments"}',${r.id},'${r.kind === "advance" ? "advance" : "salary payment"}')">reverse</button>`}</td></tr>`,
            )
            .join("")}</tbody></table></div>`
        : '<div class="empty">No advance or salary yet.</div>'
    }
    <div class="sb u-mt10"><b>Advance still owed: ${formatNumber(L.advance)}</b><button class="btn sec" onclick="closeModal()">Close</button></div>`);
}

/* ---- salary sheet (owner) ---- */
async function salarySheetView(box) {
  if (!stMonth) stMonth = today().slice(0, 7);
  waitText(box, '<div class="empty waiting">Working out the sheet…</div>');
  const seq = renderSeq;
  const sh = await call("salarySheet", { business: bizF, month: stMonth });
  if (seq !== renderSeq || !sh) return;
  window.__sheet = sh;
  box.innerHTML = `<div class="card">
      <div class="sb"><h3 class="u-m0">Salary sheet — ${escapeHtml(bizName(bizF))}</h3>
        <label class="flex" style="gap:6px">Month <input id="stm" type="month" value="${escapeHtml(stMonth)}" class="u-w-auto">${searchBtn("stMonth=document.getElementById('stm').value||stMonth;salarySheetView(this.closest('.card').parentElement)")}</label></div>
      <div class="hint help">For each person: the salary, minus any deduction, plus any bonus, is what they earn this month. An advance they owe is cut first (you can change the cut), and the rest is paid. The amount is booked as the month’s salary expense on the day it is paid. You can pay in parts.</div>
      ${
        sh.rows.length
          ? `<div class="tablewrap u-mt6"><table id="shtable"><thead><tr><th>Name</th><th class="n">Salary</th><th class="n">Paid so far</th><th class="n">Advance owed</th><th class="n">Deduction</th><th>Reason</th><th class="n">Bonus</th><th class="n">Cut from advance</th><th class="n">Pay now</th><th>From</th><th></th></tr></thead><tbody>${sh.rows
              .map(
                (r, i) =>
                  `<tr data-i="${i}"${r.active ? "" : ' class="muted"'}><td class="b">${escapeHtml(r.name)}${r.job ? `<div class="muted" style="font-size:11px;font-weight:400">${escapeHtml(r.job)}</div>` : ""}</td><td class="n">${formatNumber(r.salary)}</td><td class="n">${r.paidSoFar ? formatNumber(r.paidSoFar) : "—"}</td><td class="n">${r.advance ? formatNumber(r.advance) : "—"}</td>
                  <td class="n"><input class="shin" data-k="deduction" type="number" min="0" value="" style="width:80px" oninput="shCalc(${i})"></td><td><input data-k="reason" style="width:110px" placeholder="if cut"></td>
                  <td class="n"><input class="shin" data-k="bonus" type="number" min="0" value="" style="width:80px" oninput="shCalc(${i})"></td>
                  <td class="n"><input class="shin" data-k="cut" type="number" min="0" value="${r.suggestedCut || ""}" style="width:90px" oninput="shCalc(${i})"></td>
                  <td class="n"><input class="shin" data-k="pay" type="number" min="0" value="${r.toPay || ""}" style="width:100px"></td>
                  <td>${modeSelect("shm" + i)}</td>
                  <td>${r.left > 0 || r.advance > 0 ? `<button class="btn sm" onclick="paySalaryRow(${i})">Pay</button>` : '<span class="chip ok">paid</span>'}</td></tr>`,
              )
              .join(
                "",
              )}</tbody><tfoot><tr class="b"><td>Total</td><td class="n">${formatNumber(sh.totals.salary)}</td><td class="n">${formatNumber(sh.totals.paidSoFar)}</td><td class="n">${formatNumber(sh.totals.advance)}</td><td colspan="4"></td><td class="n">${formatNumber(sh.totals.toPay)}</td><td colspan="2"></td></tr></tfoot></table></div>`
          : `<div class="empty">Nobody in ${escapeHtml(bizName(bizF))} has a salary yet. Add people and their salary under People.</div>`
      }
    </div>
    ${
      sh.payments.length
        ? `<div class="card"><h3>Paid for ${escapeHtml(stMonth)}</h3><div class="tablewrap"><table><thead><tr><th>Date</th><th>Name</th><th class="n">Paid</th><th class="n">Advance cut</th><th class="n">Expense</th><th>From</th><th>By</th><th></th></tr></thead><tbody>${sh.payments
            .map(
              (p) =>
                `<tr${p.reversed_of || p.reversed ? ' class="muted"' : ""}><td>${escapeHtml(formatDate(p.datetime.slice(0, 10)))}</td><td>${p.reversed_of ? "REVERSAL · " : ""}${escapeHtml(p.name)}${p.deduction ? ` <span class="muted">(cut ${formatNumber(p.deduction)}: ${escapeHtml(p.deduction_reason || "")})</span>` : ""}${p.bonus ? ` <span class="muted">(bonus ${formatNumber(p.bonus)})</span>` : ""}</td><td class="n">${formatNumber(p.paid)}</td><td class="n">${p.advance_cut ? formatNumber(p.advance_cut) : ""}</td><td class="n b">${formatNumber(p.gross)}</td><td>${escapeHtml(p.payment_method)}</td><td class="muted">${escapeHtml(p.by_name || "")}</td><td>${p.reversed_of || p.reversed ? "" : `<button class="link del" onclick="reverseModal('salary_payments',${p.id},'salary payment')">reverse</button>`}</td></tr>`,
            )
            .join("")}</tbody></table></div></div>`
        : ""
    }`;
}
// keep "Pay now" = what is left after deduction, bonus and the advance cut
function shCalc(i) {
  const r = window.__sheet.rows[i];
  const tr = document.querySelector(`#shtable tr[data-i="${i}"]`);
  const val = (k) => +(tr.querySelector(`[data-k="${k}"]`).value || 0);
  const left = Math.max(0, r.left + val("bonus") - val("deduction"));
  const cut = Math.min(val("cut"), left);
  tr.querySelector('[data-k="pay"]').value =
    Math.max(0, Math.round((left - cut) * 100) / 100) || "";
}
async function paySalaryRow(i) {
  const r = window.__sheet.rows[i];
  const tr = document.querySelector(`#shtable tr[data-i="${i}"]`);
  const v = (k) => tr.querySelector(`[data-k="${k}"]`).value.trim();
  const paid = +v("pay") || 0,
    cut = +v("cut") || 0;
  const method = document.getElementById("shm" + i).value;
  if (
    !(await askConfirm(
      `Pay ${r.name} for ${stMonth}:\n${paid ? `${money(paid)} from ${method}` : "nothing in hand"}${cut ? `\n${money(cut)} cut from the advance` : ""}\n\nExpense booked today: ${money(paid + cut)}.`,
      { title: "Pay salary", ok: "Pay" },
    ))
  )
    return;
  const id = await call("paySalary", {
    staff_id: r.staff_id,
    month: stMonth,
    deduction: v("deduction"),
    deduction_reason: v("reason"),
    bonus: v("bonus"),
    advance_cut: cut,
    paid,
    payment_method: method,
  });
  if (!id) return;
  toast("✓ Salary paid");
  await refresh();
  render();
}

/* ---- activity (owner) ---- */
async function activityView(box) {
  if (!actFrom) actFrom = addDays(today(), -6);
  if (!actTo) actTo = today();
  const people = (appData.staff || []).filter((s) => s.user_id);
  box.innerHTML = `<div class="card"><div class="sb"><h3 class="u-m0">Who did what</h3>
      <div class="flex" style="gap:6px"><input id="acf" type="date" value="${actFrom}" class="u-w-auto"><input id="act" type="date" value="${actTo}" class="u-w-auto">
        <select id="acu" class="u-w-auto"><option value="">Everyone</option><option value="1" ${actUser === "1" ? "selected" : ""}>Counter (no login)</option>${people
          .map(
            (s) =>
              `<option value="${s.user_id}" ${String(s.user_id) === actUser ? "selected" : ""}>${escapeHtml(s.name)}</option>`,
          )
          .join("")}</select>
        ${searchBtn("actFrom=document.getElementById('acf').value;actTo=document.getElementById('act').value;actUser=document.getElementById('acu').value;actRun()")}</div></div>
      <div class="hint help">Logins and wrong PINs, every entry (sales, payments, expenses, reversals, salaries), price and staff changes and collection notes. Kept as a record; nothing here can be changed.</div>
      <div id="actlist"><div class="empty waiting">Loading…</div></div></div>`;
  return actRun();
}
async function actRun() {
  const seq = renderSeq;
  const list = await call("activity", { from: actFrom, to: actTo, user_id: actUser || undefined });
  if (seq !== renderSeq || !list) return;
  document.getElementById("actlist").innerHTML = list.length
    ? `<div class="tablewrap" style="margin-top:6px;max-height:calc(100vh - 300px)"><table id="acttable"><thead><tr><th>When</th><th>Who</th><th>What</th><th>Detail</th></tr></thead><tbody>${list
        .map(
          (a) =>
            `<tr><td class="u-nowrap">${escapeHtml(formatDate(String(a.at).slice(0, 10)))} ${escapeHtml(String(a.at).slice(11, 16))}</td><td>${escapeHtml(a.who || "—")}</td><td class="${/^REVERSAL|Wrong/.test(a.action) ? "neg" : ""}">${a.ref_table ? `<button class="link" onclick="explain(xpEntryView({src: xpSelf(), table: '${a.ref_table}', id: ${a.ref_id}}))">${escapeHtml(a.action)}</button>` : escapeHtml(a.action)}</td><td class="muted">${escapeHtml(a.detail || "")}</td></tr>`,
        )
        .join("")}</tbody></table></div>`
    : '<div class="empty">Nothing in these dates.</div>';
}
