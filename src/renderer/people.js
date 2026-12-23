"use strict";
/* ===================== Customer profiles, pet records, ready reminder messages =====================
   Shared by the counter (Accounts, "+ New" on a bill or visit, Reminders) and the office (Parties,
   Ageing). Khosa Traders customers must have name, address, farm name and WhatsApp. Pets are optional.
   Messages are never sent by the app: WhatsApp opens with the text typed in and the person presses Send. */

const KT_REQUIRED = [
  ["address", "Address"],
  ["farmName", "Farm name"],
  ["whatsapp", "WhatsApp"],
];
const needsFullProfile = (p) => p.business === "khosa_traders" && p.type !== "supplier";
function profileGaps(p) {
  return needsFullProfile(p)
    ? KT_REQUIRED.filter(([k]) => !String(p[k] || "").trim()).map(([, l]) => l)
    : [];
}
const phoneOk = (s) => !s || s.replace(/\D/g, "").length >= 10;
const SPECIES = ["Dog", "Cat", "Bird", "Rabbit", "Other"];

/* ---- the same customer in another branch's books (owner, 2026-12-23) ----
   Satellite Town's customers and suppliers have an account on this PC too, but what they owed before stays in that
   branch's books: it is shown beside the name, never added to the balance here. */
let awayRows = [],
  awayFor = "";
const sameName = (n) =>
  String(n)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
async function loadAway(then) {
  const biz = shownBusiness();
  const r = await window.db.branchAccounts(biz);
  awayRows = r.ok && Array.isArray(r.data) ? r.data : [];
  awayFor = biz;
  then?.();
}
const awayOf = (p) =>
  p && awayFor === p.business
    ? awayRows.filter(
        (r) =>
          sameName(r.name) === sameName(p.name) && (r.side === "ap") === (p.type === "supplier"),
      )
    : [];
const awayText = (p) =>
  awayOf(p)
    .filter((r) => Math.abs(r.balance) >= 0.5)
    .map(
      (r) =>
        `${r.side === "ap" ? (r.balance > 0 ? "we owe" : "we paid ahead") : r.balance > 0 ? "owes" : "has an advance of"} ${stMoney(Math.abs(r.balance))} in ${r.srcName}'s books`,
    )
    .join(", ");
const awayChip = (p) => {
  const t = awayText(p);
  return t ? ` <span class="chip warn" data-away>${escapeHtml(t)}</span>` : "";
};

/* ---- profile form ---- */
let prof = null; // the form being edited: { id, type, business, contacts: [...], onSaved }
function profileModal(id, init = {}) {
  const p = id ? party(id) : null;
  prof = {
    id: id || null,
    type: p ? p.type : init.type || "customer",
    business: p ? p.business : init.business || shownBusiness(),
    contacts: (p?.contacts || []).map((c) => ({ ...c })),
    onSaved: init.onSaved,
  };
  const full = needsFullProfile(prof),
    star = full ? ' <span class="neg">*</span>' : "";
  const val = (k) => escapeHtml(p ? p[k] || "" : "");
  const pets = id && prof.type !== "supplier" && prof.business === "pets_medic";
  openModal(`<h3>${p ? "Profile — " + escapeHtml(p.name) : "New " + prof.type} <span class="muted u-fs12">${escapeHtml(bizName(prof.business))}</span></h3>
    <div class="row">
      <div class="fld"><label>Name <span class="neg">*</span></label><input id="pf_name" value="${val("name")}"></div>
      ${full ? `<div class="fld"><label>Farm name${star}</label><input id="pf_farm" value="${val("farmName")}"></div>` : ""}
    </div>
    <div class="row u-mt6">
      <div class="fld sm"><label>Phone</label><input id="pf_phone" value="${val("phone")}" placeholder="03xx xxxxxxx"></div>
      <div class="fld sm"><label>WhatsApp${star}</label><input id="pf_wa" value="${val("whatsapp")}" placeholder="same as phone if blank"></div>
    </div>
    <div class="row u-mt6">
      <div class="fld"><label>Address${star}</label><input id="pf_addr" value="${val("address")}"></div>
    </div>
    <div class="u-mt8">
      <div class="sb"><label class="u-fs12">Other contacts (manager, owner's son, accountant…)</label><button class="btn sm sec" onclick="profAddContact()">+ Add contact</button>
      </div>
      <div id="pf_contacts"></div>
    </div>
    <div class="row u-mt6">
      <div class="fld"><label>Notes</label><input id="pf_notes" value="${val("notes")}"></div>
      ${creditLimitField(p)}
    </div>
    ${
      p
        ? ""
        : mode === "office"
          ? `<div class="row u-mt6"><div class="fld"><label for="pf_open">Opening balance (${prof.type === "supplier" ? "what we owe them" : "what they owe us"}; minus = advance)</label><input id="pf_open" type="number" step="any" value="" placeholder="0"></div></div>`
          : `<p class="muted u-fs11">An old balance (from Retail Plus or a notebook) is entered by the owner as an opening balance, not here.</p>`
    }
    ${pets ? `<div id="pf_pets" class="u-mt8"></div>` : prof.type !== "supplier" && prof.business === "pets_medic" ? `<p class="muted u-fs11">Pets can be added after the customer is saved (optional).</p>` : ""}
    <div class="sb u-mt12"><span class="muted u-fs11">${full ? "* needed for every Khosa Traders customer" : ""}</span>
      <div class="flex"><button class="btn sec" onclick="closeModal()">Cancel</button><button class="btn" onclick="saveProfile()">Save</button>
      </div>
    </div>`);
  drawContacts();
  if (pets) drawProfilePets(id);
  setTimeout(() => document.getElementById("pf_name")?.focus(), 50);
}
// Credit limit: the owner sets it; the counter only sees it.
function creditLimitField(p) {
  if (prof.type === "supplier") return "";
  const lim = p && p.creditLimit != null ? p.creditLimit : "";
  if (mode === "office")
    return `<div class="fld sm"><label>Credit limit (blank = none)</label><input id="pf_limit" type="number" min="0" step="1000" value="${escapeHtml(String(lim))}" placeholder="no limit"></div>`;
  return lim === ""
    ? ""
    : `<div class="fld sm"><label>Credit limit</label><div style="padding:7px 0">${money(lim)}</div></div>`;
}
// A credit bill that takes the customer over the limit: the counter is told before saving.
async function creditLimitOk(customerId, credit) {
  const p = party(customerId);
  if (!p || p.creditLimit == null || !(credit > 0)) return true;
  const after = Math.max(0, p.balance) + credit;
  if (after <= p.creditLimit + 0.5) return true;
  return askConfirm(
    `${p.name} already owes ${money(Math.max(0, p.balance))}. With this bill: ${money(after)}.\nCredit limit: ${money(p.creditLimit)} (over by ${money(after - p.creditLimit)}).\n\nThe owner will see this in the alerts.`,
    { title: "Over the credit limit", ok: "Save anyway", cancel: "Go back" },
  );
}
function drawContacts() {
  const b = document.getElementById("pf_contacts");
  if (!b) return;
  b.innerHTML = prof.contacts.length
    ? `<table><tbody>${prof.contacts
        .map(
          (c, i) => `<tr>
    <td><input placeholder="Name" value="${escapeHtml(c.name || "")}" oninput="prof.contacts[${i}].name=this.value"></td>
    <td><input placeholder="Phone / WhatsApp" value="${escapeHtml(c.phone || "")}" oninput="prof.contacts[${i}].phone=this.value"></td>
    <td><input placeholder="Role" value="${escapeHtml(c.role || "")}" oninput="prof.contacts[${i}].role=this.value"></td>
    <td style="width:26px"><button class="link del" onclick="prof.contacts.splice(${i},1);drawContacts()">${icon("x-lg")}</button></td>
            </tr>`,
        )
        .join("")}</tbody></table>`
    : "";
}
function profAddContact() {
  prof.contacts.push({ name: "", phone: "", role: "" });
  drawContacts();
}
async function saveProfile() {
  const g = (x) => (document.getElementById(x)?.value || "").trim();
  const f = {
    name: g("pf_name"),
    phone: g("pf_phone"),
    whatsapp: g("pf_wa") || g("pf_phone"),
    address: g("pf_addr"),
    farmName: g("pf_farm"),
    notes: g("pf_notes"),
  };
  const limitBox = document.getElementById("pf_limit");
  const opening = +g("pf_open") || 0; // read before a question replaces the form
  if (limitBox && limitBox.value.trim() !== "" && !(+limitBox.value.replace(/,/g, "") >= 0)) {
    toast("Credit limit must be an amount, or blank for none");
    return;
  }
  if (!f.name) {
    toast("Name required");
    return;
  }
  const gaps = profileGaps({ ...prof, ...f });
  if (gaps.length) {
    toast("Please fill: " + gaps.join(", "), 2500);
    return;
  }
  if (!phoneOk(f.phone) || !phoneOk(f.whatsapp)) {
    toast("A phone number looks too short", 2500);
    return;
  }
  const contacts = prof.contacts
    .map((c) => ({
      name: (c.name || "").trim(),
      phone: (c.phone || "").trim(),
      role: (c.role || "").trim(),
    }))
    .filter((c) => c.name || c.phone);
  if (contacts.some((c) => !phoneOk(c.phone))) {
    toast("A contact's phone number looks too short", 2500);
    return;
  }
  if (!prof.id) {
    const dup = appData.parties.find(
      (p) => p.business === prof.business && p.name.trim().toLowerCase() === f.name.toLowerCase(),
    );
    // askConfirm takes over the window, so a "no" leaves the form: nothing is saved
    if (
      dup &&
      !(await askConfirm(
        dup.active
          ? `"${dup.name}" already has an account. Open a second one with the same name?`
          : `"${dup.name}" was deleted earlier and can be put back from "Removed", with all its records. Open a new account with the same name instead?`,
      ))
    )
      return;
  }
  const old = prof.id ? party(prof.id) : null;
  const id = await call("saveParty", {
    id: prof.id || undefined,
    type: prof.type,
    business: prof.business,
    active: old ? old.active : true,
    name: f.name,
    phone: f.phone,
    whatsapp: f.whatsapp,
    address: f.address,
    farm_name: f.farmName,
    notes: f.notes,
    contacts,
    ...(prof.id ? {} : { opening }),
    // only the owner's form has the box; the counter leaves the limit as it is
    ...(limitBox ? { credit_limit: limitBox.value.replace(/,/g, "").trim() } : {}),
  });
  if (!id) return;
  const done = prof.onSaved;
  closeModal();
  if (done) done(id);
  toast(prof.id ? "✓ Saved" : "✓ Account opened");
  await refresh();
  render();
}

/* ---- pets (optional) ---- */
const petsOf = (partyId) => (appData.pets || []).filter((x) => x.partyId == partyId && x.active);
function ageText(birth) {
  if (!birth) return "";
  const m = Math.floor((new Date(today()) - new Date(birth)) / (30.44 * 864e5));
  return m < 12 ? `${Math.max(m, 0)} mo` : `${Math.floor(m / 12)} yr`;
}
function drawProfilePets(partyId) {
  const b = document.getElementById("pf_pets");
  if (!b) return;
  const list = petsOf(partyId);
  b.innerHTML = `<div class="sb"><label class="u-fs12">${icon("heart")} Pets (optional)</label><button class="btn sm sec" onclick="petModal(null,${partyId})">+ Add pet</button>
    </div>
    ${
      list.length
        ? `<table><tbody>${list
            .map((x) => {
              const d = petDue(x.id);
              return `<tr><td class="b">${escapeHtml(x.name)}</td><td class="muted">${escapeHtml([x.species, x.breed, x.sex, ageText(x.birthDate)].filter(Boolean).join(" · "))}</td>
      <td class="muted">${d ? "Due " + escapeHtml(d.nextDueFor || "visit") + " " + escapeHtml(formatDate(d.nextDue)) : ""}</td><td class="u-nowrap"><button class="link" onclick="petHistoryModal(${x.id})">history</button> <button class="link" onclick="petModal(${x.id},${partyId})">edit</button></td>
                </tr>`;
            })
            .join("")}</tbody></table>`
        : ""
    }`;
}
function petModal(petId, partyId) {
  const x = petId
    ? appData.pets.find((p) => p.id == petId)
    : {
        name: "",
        species: "",
        breed: "",
        sex: "",
        birthDate: "",
        colour: "",
        notes: "",
        active: true,
      };
  openModal(`<h3>${petId ? "Pet — " + escapeHtml(x.name) : "New pet"} <span class="muted u-fs12">${escapeHtml(party(partyId)?.name || "")}</span></h3>
    <div class="row">
      <div class="fld"><label>Pet's name <span class="neg">*</span></label><input id="pt_name" value="${escapeHtml(x.name)}"></div>
      <div class="fld sm"><label>Species</label><input id="pt_sp" list="pt_spl" value="${escapeHtml(x.species)}"><datalist id="pt_spl">${SPECIES.map((s) => `<option value="${s}">`).join("")}</datalist>
      </div>
      <div class="fld sm"><label>Breed</label><input id="pt_br" value="${escapeHtml(x.breed)}"></div>
    </div>
    <div class="row u-mt6">
      <div class="fld xs"><label>Sex</label><select id="pt_sx">${["", "Male", "Female"].map((s) => `<option ${s === x.sex ? "selected" : ""}>${s}</option>`).join("")}</select>
      </div>
      <div class="fld sm"><label>Birth date (rough is fine)</label><input id="pt_bd" type="date" value="${escapeHtml(x.birthDate)}"></div>
      <div class="fld sm"><label>Colour</label><input id="pt_co" value="${escapeHtml(x.colour)}"></div>
    </div>
    <div class="row u-mt6">
      <div class="fld"><label>Notes (allergies, temperament…)</label><input id="pt_no" value="${escapeHtml(x.notes)}"></div>
    </div>
    ${
      petId
        ? `<div class="row u-mt6"><label class="flex u-fs12"><input type="checkbox" id="pt_ac" ${x.active ? "checked" : ""} class="u-w-auto"> still with this owner</label>
      </div>`
        : ""
    }
    <div class="sb u-mt12"><span></span>
      <div class="flex"><button class="btn sec" onclick="profileModal(${partyId})">Back</button><button class="btn" onclick="savePetForm(${petId || 0},${partyId})">Save</button>
      </div>
    </div>`);
  setTimeout(() => document.getElementById("pt_name")?.focus(), 50);
}
async function savePetForm(petId, partyId) {
  const g = (x) => (document.getElementById(x)?.value || "").trim();
  if (!g("pt_name")) {
    toast("Pet's name required");
    return;
  }
  const id = await call("savePet", {
    id: petId || undefined,
    party_id: partyId,
    name: g("pt_name"),
    species: g("pt_sp"),
    breed: g("pt_br"),
    sex: g("pt_sx"),
    birth_date: g("pt_bd"),
    colour: g("pt_co"),
    notes: g("pt_no"),
    active: petId ? document.getElementById("pt_ac").checked : true,
  });
  if (!id) return;
  toast("✓ Pet saved");
  await refresh();
  profileModal(partyId);
}
/* ---- pet medical history and vaccination card ---- */
const VACCINES = [
  "Rabies",
  "DHPPi",
  "DHPPi + L",
  "Parvo",
  "Lepto",
  "Kennel cough",
  "Tricat",
  "FVRCP",
  "Feline leukaemia",
  "Deworming",
];
// Every visit of the pet, newest first (reversed visits left out).
function petVisits(petId) {
  return appData.opd
    .filter((o) => o.petId == petId && !o.isReversal && !o.reversedBy)
    .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
}
function petHistoryModal(petId) {
  const x = appData.pets.find((p) => p.id == petId);
  if (!x) return;
  const visits = petVisits(petId);
  const owner = party(x.partyId);
  const rows = visits
    .map((o) => {
      const meds = o.products
        .map((l) => `${prod(l.productId)?.name || "?"} × ${formatQty(l.qtyBase)}`)
        .join(", ");
      const svc = o.services.map((s) => s.name).join(", ");
      return `<tr><td class="u-nowrap">${escapeHtml(formatDate(o.date))}</td><td class="n">${o.weight ? escapeHtml(formatQty(o.weight)) + " kg" : ""}</td>
        <td>${escapeHtml(o.vaccines.join(", "))}</td><td>${escapeHtml([svc, o.treatment].filter(Boolean).join(" · "))}${meds ? `<div class="muted" style="font-size:11.5px">${escapeHtml(meds)}</div>` : ""}</td>
        <td class="u-nowrap">${o.nextDue ? escapeHtml(formatDate(o.nextDue)) + (o.nextDueFor ? " " + escapeHtml(o.nextDueFor) : "") : ""}</td><td class="muted">${escapeHtml(o.doctor)}</td></tr>`;
    })
    .join("");
  const w = visits.filter((o) => o.weight);
  openModal(`<div class="sb"><h3 class="u-m0">${icon("heart")} ${escapeHtml(x.name)} <span class="muted u-fs12">${escapeHtml([x.species, x.breed, x.sex, ageText(x.birthDate)].filter(Boolean).join(" · "))}${owner ? " · " + escapeHtml(owner.name) : ""}</span></h3>
      <div class="flex"><button class="btn sm" onclick="vaccinationCard(${petId})">${icon("printer")} Vaccination card</button><button class="btn sm sec" onclick="closeModal()">Close</button></div></div>
    ${x.notes ? `<p class="muted u-fs12 u-m-6-0">${escapeHtml(x.notes)}</p>` : ""}
    ${
      w.length
        ? `<p class="u-fs12 u-m-6-0">Weight: ${w
            .slice(0, 6)
            .reverse()
            .map(
              (o) =>
                `${escapeHtml(formatDate(o.date).slice(0, 5))} <b>${escapeHtml(formatQty(o.weight))}</b>`,
            )
            .join(" → ")} kg</p>`
        : ""
    }
    ${
      visits.length
        ? `<div style="max-height:55vh;overflow:auto"><table class="tbl"><thead><tr><th>Date</th><th>Weight</th><th>Vaccines</th><th>Treatment / services</th><th>Next due</th><th>Doctor</th></tr></thead><tbody>${rows}</tbody></table></div>`
        : `<p class="muted">No visits yet. Pick this pet on the OPD screen to start its history.</p>`
    }`);
  document.getElementById("modal").classList.add("wide");
}
// The card the customer keeps: every vaccine with its date and the next one due.
function vaccinationCardDoc(petId) {
  const x = appData.pets.find((p) => p.id == petId);
  const owner = party(x.partyId);
  const shots = petVisits(petId)
    .filter((o) => o.vaccines.length)
    .reverse();
  const due = petDue(petId);
  const meta = [
    ["Pet", x.name],
    ["Owner", owner ? owner.name : ""],
    ["Species / breed", [x.species, x.breed].filter(Boolean).join(" / ")],
    ["Phone", owner ? owner.phone : ""],
    ["Sex", x.sex],
    ["Born", x.birthDate ? formatDate(x.birthDate) : ""],
  ];
  return `${docHeader("Vaccination card", formatDate(today()))}
    <div class="doc-meta">${meta.map(([k, v]) => `<div><span>${escapeHtml(k)}</span><b>${escapeHtml(v || "—")}</b></div>`).join("")}</div>
    ${due ? `<div class="doc-big due"><span>Next due${due.nextDueFor ? ": " + escapeHtml(due.nextDueFor) : ""}</span><b>${escapeHtml(formatDate(due.nextDue))}</b></div>` : ""}
    <h4>Vaccines given</h4>
    <table><thead><tr><th>Date</th><th>Vaccine</th><th>Weight</th><th>Next due</th><th>Doctor</th></tr></thead><tbody>
    ${
      shots.length
        ? shots
            .map(
              (o) =>
                `<tr><td>${escapeHtml(formatDate(o.date))}</td><td>${escapeHtml(o.vaccines.join(", "))}</td><td>${o.weight ? escapeHtml(formatQty(o.weight)) + " kg" : ""}</td><td>${o.nextDue ? escapeHtml(formatDate(o.nextDue)) : ""}</td><td>${escapeHtml(o.doctor)}</td></tr>`,
            )
            .join("")
        : `<tr class="muted"><td colspan="5">No vaccines recorded yet.</td></tr>`
    }
    </tbody></table>
    <div class="doc-sign"><div>Doctor's signature</div><div>Clinic stamp</div></div>
    ${docFooter()}`;
}
function vaccinationCard(petId) {
  const x = appData.pets.find((p) => p.id == petId);
  const body = vaccinationCardDoc(petId);
  openModal(`<div class="sb u-mb8"><h3 class="u-m0">Vaccination card — ${escapeHtml(x.name)}</h3>
      <div class="flex"><button class="btn" id="vcPrint">${icon("printer")} Print</button><button class="btn sec" id="vcPic">${icon("image")} Save as picture</button><button class="btn sec" onclick="petHistoryModal(${petId})">Back</button></div></div>
    <div class="stmtdoc" id="vcDoc"></div>`);
  document.getElementById("modal").classList.add("wide");
  showDoc(document.getElementById("vcDoc"), body);
  document.getElementById("vcPrint").onclick = () =>
    call("printDoc", docPrintPage(body, `Vaccination card ${x.name}`));
  document.getElementById("vcPic").onclick = () =>
    saveDocPicture(body, `Vaccination card ${x.name}`);
}

// The next due date set at the pet's latest visit (a later visit replaces it).
function petDue(petId) {
  const v = appData.opd
    .filter((o) => o.petId == petId && !o.isReversal && !o.reversedBy)
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))
    .pop();
  return v && v.nextDue
    ? { nextDue: v.nextDue, nextDueFor: v.nextDueFor, visitDate: v.date }
    : null;
}

/* ---- ready reminder messages ---- */
const MSG_DEFAULTS = {
  balance:
    "Assalam o Alaikum {name},\nThis is a reminder from {business}. Your balance with us is {balance} as of {date}.\nPlease arrange the payment. If you have already paid by bank, kindly share the receipt.\nThank you.",
  pet: "Assalam o Alaikum {name},\n{pet}'s {due_for} is due on {due_date}.\nPlease visit {business} ({branch}) or call us to book a time.\nThank you.",
};
const MSG_HELP = {
  balance: "{name} {business} {balance} {date} {branch}",
  pet: "{name} {pet} {due_for} {due_date} {business} {branch}",
};
const msgTemplate = (kind) => (appData.settings.messages || {})[kind] || MSG_DEFAULTS[kind];
const fillMsg = (t, vals) => t.replace(/\{(\w+)\}/g, (m, k) => vals[k] ?? m);
const prettyDate = (d) =>
  d
    ? new Date(d + "T00:00:00").toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "";

let msgDraft = null;
function reminderModal(kind, id) {
  let p,
    pet = null,
    vals;
  if (kind === "pet") {
    pet = appData.pets.find((x) => x.id == id);
    if (!pet) return;
    p = party(pet.partyId);
    const d = petDue(pet.id) || {};
    vals = {
      pet: pet.name,
      due_for: d.nextDueFor || "next check-up",
      due_date: prettyDate(d.nextDue),
    };
  } else {
    p = party(id);
    vals = p && { balance: money(owedAll(p)) }; // with what stands in another branch's books
  }
  if (!p) {
    toast("This pet has no owner account");
    return;
  }
  vals = {
    ...vals,
    name: p.name,
    business: p.business === "khosa_traders" ? "Khosa Traders" : "The Pets Medic",
    branch: placeName(),
    date: prettyDate(today()),
  };
  const phone = p.whatsapp || p.phone || "";
  const others = (p.contacts || []).filter((c) => c.phone);
  msgDraft = { kind, partyId: p.id, petId: pet ? pet.id : null };
  const online = navigator.onLine;
  openModal(`<h3>${icon("chat-dots")} ${kind === "pet" ? "Due-date reminder" : "Payment reminder"} — ${escapeHtml(p.name)}</h3>
    <div class="row">
      <div class="fld"><label>Send to</label><select id="rm_to">${[
        [phone, "Main: " + (phone || "no number")],
        ...others.map((c) => [
          c.phone,
          `${c.name || "Contact"}${c.role ? " (" + c.role + ")" : ""}: ${c.phone}`,
        ]),
      ]
        .map(([v, l]) => `<option value="${escapeHtml(v)}">${escapeHtml(l)}</option>`)
        .join("")}</select>
      </div>
    </div>
    <div class="fld u-mt6"><label>Message (you can change it before sending)</label><textarea id="rm_text" rows="7">${escapeHtml(fillMsg(msgTemplate(kind), vals))}</textarea>
    </div>
    <p class="muted u-fs11 u-m-6-0-0">${online ? "WhatsApp opens with this message typed in — check it and press Send there." : "No internet on this PC right now. Copy the message and send it from a phone."}
      ${p.lastReminder ? `Last reminder: ${escapeHtml(p.lastReminder)}.` : ""}</p>
    <div class="sb u-mt12"><span></span>
      <div class="flex"><button class="btn sec" onclick="closeModal()">Cancel</button><button class="btn sec" onclick="sendReminder('copied')">${icon("clipboard")} Copy</button>
      ${online ? `<button class="btn" onclick="sendReminder('whatsapp')">Send on WhatsApp</button>` : ""}
      </div>
    </div>`);
}
async function sendReminder(channel) {
  const text = document.getElementById("rm_text").value.trim(),
    phone = document.getElementById("rm_to").value;
  if (!text) {
    toast("The message is empty");
    return;
  }
  if (channel === "whatsapp") {
    if (!phoneOk(phone) || !phone) {
      toast("No usable WhatsApp number — add one in the profile", 2500);
      return;
    }
    if (!(await call("openWhatsApp", phone, text))) return;
  } else {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      toast("Could not copy — select the text and press Ctrl+C");
      return;
    }
  }
  await call("logMessage", {
    party_id: msgDraft.partyId,
    pet_id: msgDraft.petId,
    kind: msgDraft.kind,
    phone,
    text,
    channel,
  });
  closeModal();
  toast(
    channel === "whatsapp" ? "✓ WhatsApp opened" : "✓ Copied — paste it in WhatsApp or SMS",
    2500,
  );
  await refresh();
  render();
}

/* ---- counter: who to remind today ---- */
let remTab = "balance",
  remKT = "collect"; // Khosa Traders opens on Collections
function remindersScreen(v) {
  const kt = isKT();
  if (kt) remTab = remKT;
  v.appendChild(
    makeElement(`<div class="scr">
        <div class="scrh">
          <h2>${icon("chat-dots")} Reminders — ${escapeHtml(bizName(shownBusiness()))}</h2>
        </div>
    ${
      kt
        ? `<div class="seg" id="remseg"><button data-k="collect" class="${remTab === "collect" ? "on" : ""}">${icon("telephone")} Collections</button><button data-k="balance" class="${remTab === "balance" ? "on" : ""}">Balances due (send reminders)</button>
      </div>`
        : `<div class="seg" id="remseg"><button data-k="balance" class="${remTab === "balance" ? "on" : ""}">Balances due</button><button data-k="pet" class="${remTab === "pet" ? "on" : ""}">Pets due</button>
      </div>`
    }
        <div id="reml" class="u-mt8"></div>
      </div>`),
  );
  document.querySelectorAll("#remseg button").forEach(
    (b) =>
      (b.onclick = () => {
        remTab = b.dataset.k;
        if (kt) remKT = remTab;
        render();
      }),
  );
  const box = document.getElementById("reml"),
    t = today();
  const since = (d) => (d ? Math.round((new Date(t) - new Date(d)) / 864e5) : null);
  const last = (d) =>
    d
      ? `${escapeHtml(d)} <span class="muted">(${since(d)}d ago)</span>`
      : '<span class="muted">never</span>';
  if (remTab === "collect" || remTab === "alerts") {
    remTab = remKT = "collect";
    showCollections(box);
    return;
  }
  if (remTab === "balance") {
    const list = appData.parties
      .filter(
        (p) => p.business === shownBusiness() && p.type !== "supplier" && p.active && p.balance > 0,
      )
      .sort((a, b) => b.balance - a.balance);
    box.innerHTML = list.length
      ? `<div class="hint">Customers who owe us, biggest first. Someone reminded in the last 7 days is greyed out.</div>
        <div class="tablewrap u-mt6">
          <table>
            <thead>
              <tr><th>Customer</th><th>WhatsApp / phone</th><th class="n">Owes us</th><th>Last reminder</th><th></th>
              </tr>
            </thead>
            <tbody>
      ${list
        .map(
          (
            p,
          ) => `<tr${since(p.lastReminder) !== null && since(p.lastReminder) < 7 ? ' class="muted"' : ""}><td>${escapeHtml(p.name)}${p.farmName ? ` <span class="muted">${escapeHtml(p.farmName)}</span>` : ""}</td><td class="muted">${escapeHtml(p.whatsapp || p.phone || "—")}</td>
        <td class="n b">${formatNumber(p.balance)}</td><td>${last(p.lastReminder)}</td><td class="u-nowrap"><button class="btn sm" onclick="reminderModal('balance',${p.id})">${icon("chat-dots")} Message</button> <button class="link" onclick="profileModal(${p.id})">profile</button></td>
            </tr>`,
        )
        .join("")}
      </tbody>
          </table>
        </div>`
      : '<div class="empty">Nobody owes anything.</div>';
  } else {
    const soon = addDays(t, 7);
    const list = (appData.pets || [])
      .filter((x) => x.active)
      .map((x) => ({ x, d: petDue(x.id) }))
      .filter((r) => r.d && r.d.nextDue <= soon)
      .sort((a, b) => a.d.nextDue.localeCompare(b.d.nextDue));
    box.innerHTML = list.length
      ? `<div class="hint">Vaccines and check-ups due in the next 7 days, or overdue. Set the next due date on the OPD visit.</div>
        <div class="tablewrap u-mt6">
          <table>
            <thead>
              <tr><th>Pet</th><th>Owner</th><th>Due for</th><th>Due date</th><th>Last reminder</th><th></th>
              </tr>
            </thead>
            <tbody>
      ${list
        .map(({ x, d }) => {
          const o = party(x.partyId);
          return `<tr><td class="b">${escapeHtml(x.name)} <span class="muted">${escapeHtml(x.species)}</span></td><td>${escapeHtml(o?.name || "—")} <span class="muted">${escapeHtml(o?.whatsapp || o?.phone || "")}</span></td>
        <td>${escapeHtml(d.nextDueFor || "check-up")}</td><td>${escapeHtml(formatDate(d.nextDue))} ${d.nextDue < t ? '<span class="chip danger">overdue</span>' : d.nextDue === t ? '<span class="chip warn">today</span>' : ""}</td><td>${last(x.lastReminder)}</td>
        <td><button class="btn sm" onclick="reminderModal('pet',${x.id})">${icon("chat-dots")} Message</button></td>
            </tr>`;
        })
        .join("")}</tbody>
          </table>
        </div>`
      : '<div class="empty">No pet is due in the next 7 days.</div>';
  }
}

/* ---- office: the wording of the ready messages ---- */
function messagesCard() {
  const box = makeElement(`<div class="card">
      <h3>Reminder messages</h3>
      <div class="row">
        <div class="fld"><label>Payment reminder</label><textarea id="msg_balance" rows="5">${escapeHtml(msgTemplate("balance"))}</textarea><span class="muted u-fs11">Fill-ins: ${MSG_HELP.balance}</span>
        </div>
        <div class="fld"><label>Pet due-date reminder</label><textarea id="msg_pet" rows="5">${escapeHtml(msgTemplate("pet"))}</textarea><span class="muted u-fs11">Fill-ins: ${MSG_HELP.pet}</span>
        </div>
      </div>
      <div class="sb u-mt6"><span class="muted u-fs11 help">Staff can still change a message before sending. Empty a box to go back to the built-in wording.</span><button class="btn" onclick="saveMessages()">Save</button>
      </div>
    </div>`);
  return box;
}
async function saveMessages() {
  const g = (k) => document.getElementById("msg_" + k).value.trim();
  const messages = {};
  for (const k of ["balance", "pet"]) if (g(k) && g(k) !== MSG_DEFAULTS[k]) messages[k] = g(k);
  if (await call("saveUi", { messages })) {
    toast("✓ Saved");
    await refresh();
    render();
  }
}
