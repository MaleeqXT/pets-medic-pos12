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
const UM_ALL = () => umData.groups.flatMap((g) => g.permissions.map((p) => p.name));

ownerPages.Users = async (v) => {
  const seq = renderSeq;
  const loading = makeElement('<div class="card"><div class="empty">Loading…</div></div>');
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
        <td data-l="Status">${u.active ? '<span class="chip ok">Active</span>' : '<span class="chip warn">Switched off</span>'}</td>
        <td data-l="Added">${u.created ? escapeHtml(formatDate(u.created)) : ""}</td>
        <td>${umActions("User", u.id, edit, remove)}</td>
      </tr>`;
  };
  return makeElement(`<div class="card">
      <div class="sb"><h3 class="u-m0">Users</h3>${can("users.create") ? `<button class="btn" id="umAdd" onclick="umEditUser()">${icon("person-plus")} Add user</button>` : ""}</div>
      <p class="muted u-m-6-0">Each person signs in with their own username and password, and sees only what their role allows.</p>
      <div class="tablewrap">
        <table id="umusers" class="umtable">
          <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Status</th><th>Added</th><th></th></tr></thead>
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
  // a new person starts as a cashier, never as an admin
  const picked =
    draft?.role ?? u?.roleId ?? (roles.find((r) => r.name === "Cashier") || roles.at(-1))?.id;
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
        <div class="fld"><label for="um_role">User type (role)</label><select id="um_role" ${own ? "disabled" : ""} onchange="umPickRole(${u ? u.id : 0})">${roles.map((r) => `<option value="${r.id}" ${r.id === picked ? "selected" : ""}>${escapeHtml(r.name)}</option>`).join("")}${can("roles.manage") && !own ? `<option value="new">+ Add user type…</option>` : ""}</select></div>
        <div class="fld"><label for="um_active">Status</label><select id="um_active" ${own ? "disabled" : ""}><option value="1">Active</option><option value="0" ${(draft ? !draft.active : u && !u.active) ? "selected" : ""}>Switched off (cannot sign in)</option></select></div>
      </div>
      ${own ? '<p class="muted u-m-6-0-0">This is your own account: its role and status can only be changed by another Admin.</p>' : ""}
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
    },
  });
}
function umShowRole() {
  const select = document.getElementById("um_role");
  const role = umRole(Number(select.value));
  select.dataset.last = select.value;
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
        <td>${umActions("Role", r.id, change, change)}</td>
      </tr>`;
  };
  return makeElement(`<div class="card">
      <div class="sb"><h3 class="u-m0">Roles &amp; permissions</h3>${can("roles.manage") ? `<button class="btn" id="umAddRole" onclick="umEditRole()">${icon("shield-plus")} Add role</button>` : ""}</div>
      <p class="muted u-m-6-0">A role is the type of user: it decides which menus and screens a person gets. A change applies at once to everyone with the role. An Admin always has everything, so that role is not listed here.</p>
      <div class="tablewrap">
        <table id="umroles" class="umtable">
          <thead><tr><th>Role</th><th>Users</th><th>May use</th><th></th></tr></thead>
          <tbody>${umData.roles
            .filter((r) => !r.locked)
            .map(row)
            .join("")}</tbody>
        </table>
      </div>
    </div>`);
}

function umViewRole(id) {
  const r = umRole(id);
  openModal(`<h3>Role: ${escapeHtml(r.name)}</h3>
    <div class="permgrid">${umAllowedList(r.permissions)}</div>
    <div class="sb u-mt12"><span></span><button class="btn" onclick="closeModal()">Close</button></div>`);
}

function umLeaveRole() {
  if (umBack) umEditUser(umBack.id, umBack.draft);
  else closeModal();
}
function umEditRole(id, back = null) {
  umBack = back;
  const r = id ? umRole(id) : null;
  const title = back ? "Add user type" : "Add role";
  const has = new Set(r ? r.permissions : []);
  openModal(`<h3>${r ? `Edit role: ${escapeHtml(r.name)}` : title}</h3>
    <form id="umRoleForm" onsubmit="umSaveRole(event, ${r ? r.id : 0})">
      <div class="fld"><label for="um_rname">${back ? "User type name" : "Role name"}</label><input id="um_rname" maxlength="48" value="${escapeHtml(r?.name || "")}" placeholder="e.g. Doctor" required></div>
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
        .join("")}</div>
      <div class="sb u-mt12"><span></span><div class="flex"><button type="button" class="btn sec" onclick="umLeaveRole()">${back ? "Back to user" : "Cancel"}</button><button class="btn" type="submit">${r ? "Save" : title}</button></div></div>
    </form>`);
  document.getElementById("modal").classList.add("wide");
  if (back) document.querySelector("#modal .modal-x").onclick = umLeaveRole;
  setTimeout(() => document.getElementById("um_rname")?.focus(), 50);
}
function umTickGroup(button) {
  const boxes = [...button.closest("fieldset").querySelectorAll("input:not(:disabled)")];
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
    permissions,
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
