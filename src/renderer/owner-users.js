"use strict";
/* Admin side: User management (web version). Who can sign in, with which role, and what each role
   may do. Accounts, roles and permissions are kept in Laravel (spatie/laravel-permission); every
   action here goes through window.db.userAccess and Laravel decides whether it is allowed.
   Deleting an account only stops the sign-in: entries made with it stay in the books under the name. */

let umTab = "users";
let umData = null; // { me, users, roles, groups } from Laravel, loaded when the page opens
const umUser = (id) => umData.users.find((u) => u.id === id);
const umRole = (id) => umData.roles.find((r) => r.id === id);
let umBack = null; // { id, draft }: the half-filled user form to return to after "Add user type"
// View / Edit / Delete at the end of a row. what = "User" or "Role".
const umActions = (what, id, edit, remove) => `<div class="umacts">
    <button type="button" class="btn sm sec" onclick="umView${what}(${id})">${icon("eye")} View</button>
    ${edit ? `<button type="button" class="btn sm sec umedit" onclick="umEdit${what}(${id})">${icon("pencil")} Edit</button>` : ""}
    ${remove ? `<button type="button" class="btn sm sec umdel" onclick="umDelete${what}(${id})">${icon("trash3")} Delete</button>` : ""}
  </div>`;
/* Which branches a person may see. Kept as codes, or "*" for all; this PC's own branch always shows
   (the server enforces it: src/main/ipc.js). */
const umOwnBranch = () =>
  headOffice() ? null : appData.meta.branches.find((b) => b.id === appData.meta.branchId);
const umClinics = () => appData.meta.branches.filter((b) => b.business === "pets_medic");
function umBranchNames(codes, business) {
  if (business === UM_BOTH) return "All branches";
  if (business === "khosa_traders") return "One company, no branches";
  if (codes.includes("*")) return "All branches";
  const own = umOwnBranch();
  const names = umClinics()
    .filter((b) => b.id === own?.id || codes.includes(b.code))
    .map((b) => b.name);
  return names.join(", ") || "None yet";
}
// codes = ticked here. fromRole = given by the person's role: shown ticked, changed in the role.
function umBranchBoxes(codes, { forRole = false, fromRole = [] } = {}) {
  const own = umOwnBranch();
  const roleAll = fromRole.includes("*");
  const all = roleAll || codes.includes("*");
  const line = (value, label, hint, ticked, locked) =>
    `<label class="permline"><input type="checkbox" name="branch" value="${escapeHtml(value)}" ${ticked ? "checked" : ""} ${locked ? "disabled data-fixed" : ""} ${locked && codes.includes(value) ? "data-own" : ""} ${value === "*" ? 'onchange="umTickAllBranches(this)"' : all ? "disabled" : ""}><span>${escapeHtml(label)}${hint ? `<small>${hint}</small>` : ""}</span></label>`;
  return `<fieldset class="permgrp" id="umBranches"><legend>${forRole ? "Branches" : "Branches this person can see"}</legend>
      <p class="muted u-m-0-0-6">${forRole ? "Everyone with this role sees the sales and reports of the ticked branches only" : "Only the ticked branches show in this person's reports, day-end and day book. The others stay hidden."}</p>
      ${line("*", "All branches", roleAll ? "from the role" : "for an accountant, for example", all, roleAll || !!appData.meta.seesBranches)}
      ${umClinics()
        .map((b) =>
          b.id === own?.id
            ? line(b.code, b.name, "this PC's branch: always shown", true, true)
            : line(
                b.code,
                b.name,
                fromRole.includes(b.code) ? "from the role" : "",
                all || fromRole.includes(b.code) || codes.includes(b.code),
                roleAll || fromRole.includes(b.code) || !seesBranch(b.code),
              ),
        )
        .join("")}
    </fieldset>`;
}
/* Each role works for one business; only Admin sees both. The server keeps the other business's
   data out (src/db/bizscope.js). Khosa Traders has no clinic visits and no branches. */
const UM_CLINIC_ONLY = ["counter.opd", "counter.transfers", "admin.group", "admin.pcbranch"];
const UM_KT_ONLY = ["delivery.work"]; // deliveries are Khosa Traders' only
const UM_BOTH = "both"; // a role that sees both businesses and only looks
const umBizName = (business) =>
  business === UM_BOTH
    ? "All businesses, look only"
    : business
      ? bizName(business)
      : "Both businesses";
const umBusinesses = () => Object.keys(appData.meta.businessNames);
const umMayLook = () => umBusinesses().length > 1; // only an Admin makes or gives a look-only role
function umTickAllBranches(all) {
  for (const box of document.querySelectorAll("#umBranches input:not([value='*'])")) {
    if ("fixed" in box.dataset) continue;
    box.disabled = box.checked = all.checked;
  }
}
// What is ticked here: "*" alone, or the codes. This PC's own branch and what only the role gives are
// left out; something ticked here that the role also gives (data-own) is kept.
function umPickedBranches() {
  const picked = [...document.querySelectorAll("#umBranches input:checked")].filter(
    (b) => !("fixed" in b.dataset) || "own" in b.dataset,
  );
  if (picked.some((b) => b.value === "*")) return ["*"];
  return picked.map((b) => b.value);
}

const UM_ALL = () => umData.groups.flatMap((g) => g.permissions.map((p) => p.name));

ownerPages.Users = async (v) => {
  const seq = renderSeq;
  const loading = makeElement('<div class="empty waiting">Loading…</div>');
  v.appendChild(loading);
  const data = await call("userAccess", "list");
  if (seq !== renderSeq) return;
  loading.remove();
  if (!data) {
    v.appendChild(
      makeElement(
        `<div class="card"><div class="empty">The user list could not be loaded. <button class="link" onclick="render()">Try again</button></div></div>`,
      ),
    );
    return;
  }
  umData = data;
  v.appendChild(
    makeElement(
      `<div class="seg groups u-mb10" id="umseg">${[
        ["users", `Users (${data.users.length})`],
        ["roles", `Roles & permissions (${data.roles.filter((r) => !r.locked).length})`],
      ]
        .map(
          ([k, l]) =>
            `<button class="${umTab === k ? "on" : ""}" data-k="${k}" onclick="umTab='${k}';render()">${l}</button>`,
        )
        .join("")}</div>`,
    ),
  );
  v.appendChild(umTab === "roles" ? umRolesCard() : umUsersCard());
};

/* ---- users ---- */
function umUsersCard() {
  const row = (u) => {
    const own = u.id === umData.me;
    const edit = u.manageable && can("users.update");
    const remove = u.manageable && !own && can("users.delete");
    return `<tr data-id="${u.id}"${u.active ? "" : ' class="muted"'}>
        <td class="b">${escapeHtml(u.name)}${own ? ' <span class="chip">you</span>' : ""}</td>
        <td data-l="Username">${escapeHtml(u.username)}</td>
        <td data-l="Role">${u.role ? escapeHtml(u.role) : '<span class="chip warn">no role</span>'}</td>
        <td data-l="Business"><span class="chip umbiz" data-b="${u.business || ""}">${escapeHtml(umBizName(u.business))}</span></td>
        <td data-l="Branches">${escapeHtml(umBranchNames(u.branches, u.business))}</td>
        <td data-l="Status">${u.active ? '<span class="chip ok">Active</span>' : '<span class="chip warn">Switched off</span>'}</td>
        <td data-l="Added">${u.created ? escapeHtml(formatDate(u.created)) : ""}</td>
        <td>${umActions("User", u.id, edit, remove)}</td>
      </tr>`;
  };
  return makeElement(`<div class="card">
      <div class="sb"><h3 class="u-m0">Users</h3>${can("users.create") ? `<button class="btn" id="umAdd" onclick="umEditUser()">${icon("person-plus")} Add user</button>` : ""}</div>
      <p class="muted u-m-6-0">Each person signs in with their own username and password, and sees only what their role allows, for the business of that role. Only an Admin and a look-only owner see both businesses and every branch.</p>
      <div class="tablewrap">
        <table id="umusers" class="umtable">
          <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Business</th><th>Can see branches</th><th>Status</th><th>Added</th><th></th></tr></thead>
          <tbody>${umData.users.map(row).join("")}</tbody>
        </table>
      </div>
    </div>`);
}

// What a list of permissions lets someone do, group by group.
function umAllowedList(permissions) {
  const groups = umData.groups
    .map((g) => [g.label, g.permissions.filter((p) => permissions.includes(p.name))])
    .filter(([, list]) => list.length);
  return groups.length
    ? groups
        .map(
          ([label, list]) =>
            `<div class="permgrp"><b>${escapeHtml(label)}</b><ul>${list.map((p) => `<li>${icon("check2")} ${escapeHtml(p.label)}</li>`).join("")}</ul></div>`,
        )
        .join("")
    : '<div class="empty">Nothing: this account cannot open the app.</div>';
}

function umViewUser(id) {
  const u = umUser(id);
  openModal(`<h3>${escapeHtml(u.name)}</h3>
    <p class="u-m0">Username <b>${escapeHtml(u.username)}</b> &middot; Role <b>${escapeHtml(u.role || "none")}</b> &middot; ${u.active ? "Active" : "Switched off"}${u.created ? ` &middot; added ${escapeHtml(formatDate(u.created))}` : ""}</p>
    <p class="u-m0">Business: <b>${escapeHtml(umBizName(u.business))}</b> &middot; Can see branches: <b>${escapeHtml(umBranchNames(u.branches, u.business))}</b></p>
    <h4 class="permh">May use</h4>
    <div class="permgrid">${umAllowedList(u.permissions)}</div>
    <div class="sb u-mt12"><span></span><div class="flex">${u.manageable && can("users.update") ? `<button class="btn sec" onclick="umEditUser(${u.id})">Edit</button>` : ""}<button class="btn" onclick="closeModal()">Close</button></div></div>`);
}

// draft = what was already typed, when coming back from "Add user type"
function umEditUser(id, draft) {
  umBack = null;
  const u = id ? umUser(id) : null;
  const own = u?.id === umData.me;
  const roles = umData.roles.filter((r) => r.grantable || r.id === u?.roleId);
  // a new person starts as a cashier of the business on screen, never as an admin
  const ours = roles.filter((r) => r.business === bizF);
  const picked =
    draft?.role ??
    u?.roleId ??
    (ours.find((r) => /cashier/i.test(r.name)) || ours.at(-1) || roles.at(-1))?.id;
  const access = umRole(picked)?.business || "";
  const option = (r) =>
    `<option value="${r.id}" ${r.id === picked ? "selected" : ""}>${escapeHtml(r.name)}</option>`;
  // first which business the person may see, then the roles of that business
  const options = roles
    .filter((r) => (r.business || "") === access)
    .map(option)
    .join("");
  const accesses = [...umBusinesses(), UM_BOTH, ""].filter((b) =>
    roles.some((r) => (r.business || "") === b),
  );
  openModal(`<h3>${u ? `Edit ${escapeHtml(u.name)}` : "Add user"}</h3>
    <form id="umForm" autocomplete="off" onsubmit="umSaveUser(event, ${u ? u.id : 0})">
      <div class="row">
        <div class="fld"><label for="um_name">Name</label><input id="um_name" maxlength="80" value="${escapeHtml(draft?.name ?? u?.name ?? "")}" required></div>
        <div class="fld"><label for="um_username">Username</label><input id="um_username" maxlength="48" autocapitalize="none" spellcheck="false" value="${escapeHtml(draft?.username ?? u?.username ?? "")}" required></div>
      </div>
      <div class="row u-mt6">
        <div class="fld"><label for="um_password">${u ? "New password (blank = keep)" : "Password (at least 8 characters)"}</label><input id="um_password" type="password" minlength="8" autocomplete="new-password" ${u ? "" : "required"}></div>
        <div class="fld"><label for="um_again">Password again</label><input id="um_again" type="password" autocomplete="new-password"></div>
      </div>
      <div class="row u-mt6">
        <div class="fld"><label for="um_access">Access to</label><select id="um_access" ${own ? "disabled" : ""} onchange="umPickAccess()">${accesses.map((b) => `<option value="${b}" ${b === access ? "selected" : ""}>${escapeHtml(b ? umBizName(b) : "Both businesses (Admin)")}</option>`).join("")}</select></div>
        <div class="fld"><label for="um_role">User type (role)</label><select id="um_role" ${own ? "disabled" : ""} onchange="umPickRole(${u ? u.id : 0})">${options}${can("roles.manage") && !own ? `<option value="new">+ Add user type…</option>` : ""}</select></div>
        <div class="fld"><label for="um_active">Status</label><select id="um_active" ${own ? "disabled" : ""}><option value="1">Active</option><option value="0" ${(draft ? !draft.active : u && !u.active) ? "selected" : ""}>Switched off (cannot sign in)</option></select></div>
      </div>
      ${own ? '<p class="muted u-m-6-0-0">This is your own account: its role and status can only be changed by another Admin.</p>' : ""}
      <div id="umBranchBox">${umBranchBoxes(draft?.branches ?? u?.ownBranches ?? u?.branches ?? [])}</div>
      <p class="muted" id="umBranchAdmin" hidden></p>
      <h4 class="permh">This role may use</h4>
      <div class="permgrid" id="umRolePerms"></div>
      <div class="sb u-mt12"><span></span><div class="flex"><button type="button" class="btn sec" onclick="closeModal()">Cancel</button><button class="btn" type="submit">${u ? "Save" : "Add user"}</button></div></div>
    </form>`);
  if (draft) {
    document.getElementById("um_password").value = draft.password;
    document.getElementById("um_again").value = draft.again;
  }
  umShowRole();
  setTimeout(() => document.getElementById("um_name")?.focus(), 50);
}
// The Pets Medic, Khosa Traders or both: the list of roles follows.
function umPickAccess() {
  const access = document.getElementById("um_access").value;
  const select = document.getElementById("um_role");
  const add = select.querySelector('option[value="new"]');
  const roles = umData.roles.filter((r) => r.grantable && (r.business || "") === access);
  select.replaceChildren(...roles.map((r) => new Option(r.name, r.id)), ...(add ? [add] : []));
  const usual = roles.find((r) => /cashier/i.test(r.name)) || roles[0];
  if (usual) select.value = usual.id;
  if (select.value !== "new") umShowRole();
}
// "+ Add user type" opens the role form; what was typed so far is kept and comes back afterwards.
function umPickRole(id) {
  const select = document.getElementById("um_role");
  if (select.value !== "new") return umShowRole();
  const value = (x) => document.getElementById(x).value;
  umEditRole(0, {
    id,
    draft: {
      name: value("um_name"),
      username: value("um_username"),
      password: value("um_password"),
      again: value("um_again"),
      role: Number(select.dataset.last) || undefined,
      active: value("um_active") === "1",
      branches: umPickedBranches(),
    },
  });
}
function umShowRole() {
  const select = document.getElementById("um_role");
  const role = umRole(Number(select.value));
  select.dataset.last = select.value;
  const branchBox = document.getElementById("umBranchBox");
  if (!role?.locked)
    branchBox.innerHTML = umBranchBoxes(umPickedBranches(), { fromRole: role?.branches || [] });
  const kt = role?.business === "khosa_traders";
  const look = role?.business === UM_BOTH;
  branchBox.hidden = !!role?.locked || kt || look;
  const note = document.getElementById("umBranchAdmin");
  note.hidden = !branchBox.hidden;
  note.textContent = kt
    ? "This person sees Khosa Traders only, nothing of The Pets Medic."
    : look
      ? "This person sees every report of both businesses and all branches, and cannot change anything."
      : "An Admin sees both businesses and every branch.";
  document.getElementById("umRolePerms").innerHTML = umAllowedList(role ? role.permissions : []);
}

async function umSaveUser(event, id) {
  event.preventDefault();
  const value = (x) => document.getElementById(x).value;
  if (value("um_password") !== value("um_again")) {
    toast("The two passwords are not the same", 3000);
    return;
  }
  await umSave(event.currentTarget, id ? "updateUser" : "createUser", id, {
    name: value("um_name").trim(),
    username: value("um_username").trim(),
    password: value("um_password") || undefined,
    role: Number(value("um_role")),
    active: value("um_active") === "1",
    branches: umPickedBranches(),
  });
}
// Sends the form, then shows the new list. Laravel's reason is shown when it refuses.
async function umSave(form, action, id, body) {
  const button = form.querySelector("button[type=submit]");
  if (button.disabled) return;
  button.disabled = true;
  const saved = await call("userAccess", action, id || null, body);
  button.disabled = false;
  if (!saved) return;
  closeModal();
  toast(`Saved: ${saved.name}`, 2500);
  await umReload();
  return saved;
}
// This account's own name or role may be what changed, so the header and menu are drawn again too.
async function umReload() {
  const now = await window.db.authStatus();
  if (now.ok && now.data.signedIn) authInfo = now.data;
  await refresh();
  render();
}

async function umDeleteUser(id) {
  const u = umUser(id);
  const sure = await askConfirm(
    `Delete ${u.name} (${u.username})?\n\nThey can no longer sign in. Everything they entered stays in the books under their name. This cannot be undone; to stop someone for a while, use Edit and switch the account off.`,
    { title: "Delete user", ok: "Delete" },
  );
  if (!sure || !(await call("userAccess", "deleteUser", id))) return;
  toast(`Deleted: ${u.name}`, 2500);
  await umReload();
}

/* ---- roles ---- */
function umRolesCard() {
  const total = UM_ALL().length;
  const people = (r) =>
    umData.users
      .filter((u) => u.roleId === r.id)
      .map(
        (u) =>
          `<button class="link" onclick="umViewUser(${u.id})">${escapeHtml(u.name)}</button>${u.active ? "" : ' <span class="muted">(off)</span>'}`,
      )
      .join(", ");
  const row = (r) => {
    const change = r.grantable && can("roles.manage");
    return `<tr data-id="${r.id}">
        <td class="b">${escapeHtml(r.name)}</td>
        <td data-l="Users"><span>${people(r) || '<span class="muted">nobody yet</span>'}</span></td>
        <td data-l="May use">${r.permissions.length} of ${total}</td>
        <td data-l="Branches">${escapeHtml(umBranchNames(r.branches || [], r.business))}</td>
        <td>${umActions("Role", r.id, change, change)}</td>
      </tr>`;
  };
  // one list per business: a role belongs to one of them
  const card = (b) => `<div class="card umrolecard" data-b="${b}">
      <div class="sb"><h3 class="u-m0">${escapeHtml(umBizName(b))}: roles</h3>${can("roles.manage") ? `<button class="btn" onclick="umEditRole(0, null, '${b}')">${icon("shield-plus")} Add ${escapeHtml(b === UM_BOTH ? "look-only" : bizName(b))} role</button>` : ""}</div>
      <p class="muted u-m-6-0">${b === UM_BOTH ? "People with these roles see every report of both businesses and all branches, and cannot change anything." : `People with these roles see ${escapeHtml(bizName(b))} only.`} A change applies at once to everyone with the role.</p>
      <div class="tablewrap">
        <table class="umtable umroles">
          <thead><tr><th>Role</th><th>Users</th><th>May use</th><th>Can see branches</th><th></th></tr></thead>
          <tbody>${umData.roles
            .filter((r) => !r.locked && r.business === b)
            .map(row)
            .join("")}</tbody>
        </table>
      </div>
    </div>`;
  return makeElement(
    `<div>${[...umBusinesses(), ...(umMayLook() ? [UM_BOTH] : [])].map(card).join("")}<p class="muted">An Admin sees both businesses and always has everything, so that role is not listed here.</p></div>`,
  );
}

function umViewRole(id) {
  const r = umRole(id);
  openModal(`<h3>Role: ${escapeHtml(r.name)}</h3>
    <p class="u-m0">Business: <b>${escapeHtml(umBizName(r.business))}</b> &middot; Can see branches: <b>${escapeHtml(umBranchNames(r.branches || [], r.business))}</b></p>
    <div class="permgrid">${umAllowedList(r.permissions)}</div>
    <div class="sb u-mt12"><span></span><button class="btn" onclick="closeModal()">Close</button></div>`);
}

function umLeaveRole() {
  if (umBack) umEditUser(umBack.id, umBack.draft);
  else closeModal();
}
// business = the one a new role is for (picked again in the form)
function umEditRole(id, back = null, business = "") {
  umBack = back;
  const r = id ? umRole(id) : null;
  const title = back ? "Add user type" : "Add role";
  const has = new Set(r ? r.permissions : []);
  const biz = r?.business || business || (back && umRole(back.draft.role)?.business) || bizF;
  openModal(`<h3>${r ? `Edit role: ${escapeHtml(r.name)}` : title}</h3>
    <form id="umRoleForm" onsubmit="umSaveRole(event, ${r ? r.id : 0})">
      <div class="row">
        <div class="fld"><label for="um_rname">${back ? "User type name" : "Role name"}</label><input id="um_rname" maxlength="48" value="${escapeHtml(r?.name || "")}" required></div>
        <div class="fld"><label for="um_rbiz">Access to</label><select id="um_rbiz" onchange="umRoleBiz()" ${r?.users || umBusinesses().length < 2 ? "disabled" : ""}>${[
          ...umBusinesses(),
          ...(umMayLook() ? [UM_BOTH] : []),
        ]
          .map(
            (b) =>
              `<option value="${b}" ${b === biz ? "selected" : ""}>${escapeHtml(umBizName(b))}</option>`,
          )
          .join(
            "",
          )}</select>${r?.users ? '<small class="muted">Somebody has this role, so its business stays. Add a new role for the other one.</small>' : ""}</div>
      </div>
      <div class="permgrid u-mt10">${umData.groups
        .map(
          (g) => `<fieldset class="permgrp" data-g="${escapeHtml(g.key)}">
            <legend>${escapeHtml(g.label)} <button type="button" class="link" onclick="umTickGroup(this)">all / none</button></legend>
            ${g.hint ? `<p class="muted u-m-0-0-6">${escapeHtml(g.hint)}</p>` : ""}
            ${g.permissions
              .map(
                (p) =>
                  `<label class="permline"><input type="checkbox" name="perm" value="${escapeHtml(p.name)}" ${has.has(p.name) ? "checked" : ""} ${can(p.name) ? "" : "disabled"}><span>${escapeHtml(p.label)}${p.hint ? `<small>${escapeHtml(p.hint)}</small>` : ""}</span></label>`,
              )
              .join("")}
          </fieldset>`,
        )
        .join("")}${umBranchBoxes(r?.branches || [], { forRole: true })}</div>
      <div class="sb u-mt12"><span></span><div class="flex"><button type="button" class="btn sec" onclick="umLeaveRole()">${back ? "Back to user" : "Cancel"}</button><button class="btn" type="submit">${r ? "Save" : title}</button></div></div>
    </form>`);
  document.getElementById("modal").classList.add("wide");
  umRoleBiz();
  if (back) document.querySelector("#modal .modal-x").onclick = umLeaveRole;
  setTimeout(() => document.getElementById("um_rname")?.focus(), 50);
}
// What only the clinics have is not offered for a Khosa Traders role, nor the other way round.
function umRoleBiz() {
  const access = document.getElementById("um_rbiz").value;
  const kt = access === "khosa_traders";
  const look = access === UM_BOTH; // only the pages with figures
  document.getElementById("um_rname").placeholder = kt ? "e.g. Salesman" : "e.g. Doctor";
  document.getElementById("umBranches").hidden = kt || look;
  for (const box of document.querySelectorAll("#umRoleForm input[name=perm]")) {
    const off = look
      ? !umData.viewOnly.includes(box.value)
      : (kt ? UM_CLINIC_ONLY : UM_KT_ONLY).includes(box.value);
    box.closest("label").hidden = off;
    if (off) box.checked = false;
  }
  for (const group of document.querySelectorAll("#umRoleForm fieldset[data-g]"))
    group.hidden = !group.querySelector("label:not([hidden])");
}
function umTickGroup(button) {
  const boxes = [
    ...button.closest("fieldset").querySelectorAll("label:not([hidden]) input:not(:disabled)"),
  ];
  const on = boxes.some((b) => !b.checked);
  boxes.forEach((b) => (b.checked = on));
}
async function umSaveRole(event, id) {
  event.preventDefault();
  const permissions = [...event.currentTarget.querySelectorAll("input[name=perm]:checked")].map(
    (b) => b.value,
  );
  if (!permissions.length) {
    toast("Tick at least one thing this role may do", 3000);
    return;
  }
  const back = umBack;
  const saved = await umSave(event.currentTarget, id ? "updateRole" : "createRole", id, {
    name: document.getElementById("um_rname").value.trim(),
    business: document.getElementById("um_rbiz").value,
    permissions,
    branches: umPickedBranches(),
  });
  if (!saved || !back) return;
  // back to the user being added, with the new type chosen
  const data = await call("userAccess", "list");
  if (!data) return;
  umData = data;
  umEditUser(back.id, { ...back.draft, role: saved.id });
}
async function umDeleteRole(id) {
  const r = umRole(id);
  if (r.users) {
    toast(`${r.users} user(s) still have the role ${r.name}: give them another role first`, 4000);
    return;
  }
  const sure = await askConfirm(`Delete the role ${r.name}?`, {
    title: "Delete role",
    ok: "Delete",
  });
  if (!sure || !(await call("userAccess", "deleteRole", id))) return;
  toast(`Deleted: ${r.name}`, 2500);
  await umReload();
}
