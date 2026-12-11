"use strict";

let authInfo = null;

function showSignIn(error = "") {
  appData = null;
  bill = null;
  visit = null;
  bizF = "";
  adminSearchText = "";
  closeModal();
  document.getElementById("moremenu")?.remove();
  renderSeq++;
  document.body.classList.remove("office", "kt");
  document.body.classList.add("auth-page");
  document.getElementById("side").replaceChildren();
  document.getElementById("bar").replaceChildren();

  const people = authInfo?.people.filter((person) => person.role !== "owner") || [];
  document.getElementById("view").innerHTML = `
    <div class="auth-card">
      <div class="auth-brand">
        <img src="${LETTERHEAD.brand("pets_medic").logo}" alt="" width="96" height="96">
        <h1>The Pets Medic</h1>
        ${authInfo?.branch ? `<p>${escapeHtml(authInfo.branch)}</p>` : ""}
      </div>
      <form class="auth-form" id="signInForm" onsubmit="signInToApp(event)">
        <h2>Sign in</h2>
        ${window.PM_WEB ? `<p class="auth-error" role="alert">${escapeHtml(error || "Could not connect to Laravel sign-in.")}</p>
          ${authInfo?.loginUrl ? `<a class="btn auth-submit" href="${escapeHtml(authInfo.loginUrl)}">Open Laravel sign-in</a>`
            : `<button class="btn auth-submit" type="button" onclick="startApp()">Try again</button>`}` : `
        ${people.length ? `<label for="loginAccount">Account</label>
          <select id="loginAccount">
            <option value="">Owner / Admin</option>
            ${people.map((person) => `<option value="${person.id}">${escapeHtml(person.name)}</option>`).join("")}
          </select>` : `<p class="auth-description">Use your Admin PIN to open the dashboard.</p>`}
        <label for="loginPin">PIN</label>
        <input id="loginPin" type="password" inputmode="numeric" autocomplete="current-password" minlength="4" maxlength="8" pattern="[0-9]{4,8}" required>
        <p class="auth-error" id="signInError" role="alert" ${error ? "" : "hidden"}>${escapeHtml(error)}</p>
        <button class="btn auth-submit" type="submit">Sign in ${icon("arrow-right")}</button>`}
      </form>
    </div>`;
  document.getElementById("loginPin")?.focus();
}

async function startApp() {
  const response = await window.db.authStatus();
  if (!response.ok) {
    showSignIn(response.error);
    return;
  }
  authInfo = response.data;
  if (authInfo.required) {
    if (!authInfo.signedIn) {
      if (authInfo.loginUrl && !authInfo.loginError) location.replace(authInfo.loginUrl);
      else showSignIn(authInfo.loginError);
      return;
    }
    mode = authInfo.workspace;
    cSub = authInfo.canManage ? "sale" : "summary";
    oTab = "DayBook";
  }
  await refresh();
  if (!appData) return;
  render();
  clockWarning();
}

async function signInToApp(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector("button[type=submit]");
  const input = form.querySelector("#loginPin");
  const error = form.querySelector("#signInError");
  if (button.disabled) return;
  button.disabled = true;
  error.hidden = true;
  const account = form.querySelector("#loginAccount")?.value;
  const result = await window.db.signIn(account ? Number(account) : null, input.value);
  input.value = "";
  if (!result.ok) {
    button.disabled = false;
    error.textContent = result.error;
    error.hidden = false;
    input.focus();
    return;
  }
  await startApp();
}

async function openPos() {
  if (authInfo?.required) {
    const changed = await call("setWorkspace", "counter");
    if (!changed) return;
    authInfo = changed;
  }
  mode = "counter";
  cSub = "sale";
  await refresh();
  render();
}

async function openDashboard() {
  if (authInfo.canManage) {
    const changed = await call("setWorkspace", "office");
    if (!changed) return;
    authInfo = changed;
    mode = "office";
    oTab = "DayBook";
    await refresh();
    render();
  } else {
    openCounter("summary");
  }
}

async function signOutOfApp() {
  if (mode === "counter" && bill?.lines.length &&
      !(await askConfirm("Signing out will clear the current draft.", { title: "Sign out?", ok: "Sign out" }))) return;
  const logout = await window.db.signOut();
  if (!logout.ok && logout.code !== "AUTH_REQUIRED") {
    toast(logout.error);
    return;
  }
  authInfo.signedIn = false;
  if (window.PM_WEB) await startApp();
  else showSignIn();
}
