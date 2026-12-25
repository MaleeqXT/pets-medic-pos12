"use strict";

let authInfo = null;

function showSignIn(error = "") {
  appData = null;
  bill = null;
  visit = null;
  bizF = "";
  scopeReset();
  adminSearchText = "";
  closeModal();
  document.getElementById("moremenu")?.remove();
  renderSeq++;
  document.body.classList.remove("office", "kt", "rider");
  document.getElementById("dlnews")?.remove();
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
        ${
          window.PM_WEB
            ? `<p class="auth-error" role="alert">${escapeHtml(error || "Could not connect to Laravel sign-in.")}</p>
          ${
            authInfo?.loginUrl
              ? `<a class="btn auth-submit" href="${escapeHtml(authInfo.loginUrl)}">Open Laravel sign-in</a>`
              : `<button class="btn auth-submit" type="button" onclick="startApp()">Try again</button>`
          }`
            : `
        ${
          people.length
            ? `<label for="loginAccount">Account</label>
          <select id="loginAccount">
            <option value="">Owner / Admin</option>
            ${people.map((person) => `<option value="${person.id}">${escapeHtml(person.name)}</option>`).join("")}
          </select>`
            : `<p class="auth-description">Use your Admin PIN to open the dashboard.</p>`
        }
        <label for="loginPin">PIN</label>
        <input id="loginPin" type="password" inputmode="numeric" autocomplete="current-password" minlength="4" maxlength="8" pattern="[0-9]{4,8}" required>
        <p class="auth-error" id="signInError" role="alert" ${error ? "" : "hidden"}>${escapeHtml(error)}</p>
        <button class="btn auth-submit" type="submit">Sign in ${icon("arrow-right")}</button>`
        }
      </form>
    </div>`;
  document.getElementById("loginPin")?.focus();
}

async function startApp(signOut = false) {
  const response = await window.db.authStatus();
  if (!response.ok) {
    showSignIn(response.error);
    return;
  }
  authInfo = response.data;
  if (authInfo.required) {
    if (!authInfo.signedIn) {
      if (authInfo.loginUrl && !authInfo.loginError)
        location.replace(authInfo.loginUrl + (signOut === true ? "&signout=1" : ""));
      else showSignIn(authInfo.loginError);
      return;
    }
    if (authInfo.rider) return riderPage(); // a delivery boy has one page (rider.js)
    document.body.classList.remove("rider");
    mode = authInfo.workspace;
    cSub = "sale"; // render() moves on if the role has no such screen
    oTab = "OwnerReport"; // the dashboard opens on Reports (owner, 2026-12-19)
  }
  await refresh();
  if (!appData) return;
  render();
  clockWarning();
  startDeliveryNews();
  setTimeout(warmDashboard, 1500);
}
/** An admin at the POS: the dashboard's first page is made ready, so it opens without waiting. */
function warmDashboard() {
  if (window.PM_WEB && mode === "counter" && authInfo?.canManage) window.db.warm(orOpts());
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

/* ---- my account (web version): who is signed in, and a new password ---- */
const accountButton = () =>
  authInfo?.account
    ? `<button type="button" class="obtn" id="accountBtn" title="${escapeHtml(`${authInfo.account.username} (${authInfo.account.role})`)}" onclick="myAccount()">${icon("person-circle")} ${escapeHtml(authInfo.account.name)}</button>`
    : "";
function myAccount() {
  const a = authInfo.account;
  openModal(`<h3>My account</h3>
    <p class="muted u-m0">${escapeHtml(a.name)} &middot; username <b>${escapeHtml(a.username)}</b> &middot; ${escapeHtml(a.role)}</p>
    ${installBox()}
    ${phoneNewsBox()}
    <form id="passwordForm" onsubmit="saveMyPassword(event)">
      <input type="text" autocomplete="username" value="${escapeHtml(a.username)}" hidden>
      <div class="fld u-mt10"><label for="pwNow">Current password</label><input id="pwNow" type="password" autocomplete="current-password" required></div>
      <div class="fld u-mt10"><label for="pwNew">New password (at least 8 characters)</label><input id="pwNew" type="password" autocomplete="new-password" minlength="8" required></div>
      <div class="fld u-mt10"><label for="pwAgain">New password again</label><input id="pwAgain" type="password" autocomplete="new-password" minlength="8" required></div>
      <div class="sb u-mt12"><span></span><div class="flex"><button type="button" class="btn sec" onclick="closeModal()">Cancel</button><button class="btn" type="submit">Change password</button></div></div>
    </form>`);
  setTimeout(() => focusBox(document.getElementById("pwNow")), 50);
}

/* ---- the app's own icon on a phone or a desktop (web version) ---- */
const onItsOwn = () => matchMedia("(display-mode: standalone)").matches || !!navigator.standalone;
function installBox() {
  if (!window.PM_WEB || onItsOwn()) return "";
  return `<div class="sb u-mt10" id="installBox"><span><b>App icon</b><br><span class="muted u-fs12">Opens the app with one ${touchScreen() ? "tap" : "click"}</span></span>
      <button type="button" class="btn sec" onclick="installApp()">${icon(touchScreen() ? "phone" : "pc-display")} Add to ${touchScreen() ? "this phone" : "the desktop"}</button></div>`;
}
async function installApp() {
  const ask = window.installPrompt;
  if (ask) {
    window.installPrompt = null; // the browser lets it be asked once
    ask.prompt();
    if ((await ask.userChoice).outcome === "accepted") {
      closeModal();
      toast("✓ The app icon was added", 4000);
    }
    return;
  }
  // iPhones, and browsers that do not offer it themselves: the few taps it takes
  const phone = /iPhone|iPad|iPod/.test(navigator.userAgent)
    ? "iphone"
    : /Android/.test(navigator.userAgent)
      ? "android"
      : "pc";
  const steps = {
    iphone: [
      "Open this page in Safari",
      "Tap the Share button",
      "Tap Add to Home Screen, then Add",
    ],
    android: [
      "Open this page in Chrome",
      "Tap the three dots at the top right",
      "Tap Add to Home screen, then Install or Add",
    ],
    pc: [
      "Open this page in Chrome or Edge",
      "Click the install icon at the right end of the address bar",
      "Click Install. The icon can then be put on the desktop or the taskbar",
    ],
  }[phone];
  openModal(`<h3>${icon(phone === "pc" ? "pc-display" : "phone")} App icon</h3>
    <ol class="steps">${steps.map((t) => `<li>${t}</li>`).join("")}</ol>
    <div class="sb u-mt12"><span></span><button type="button" class="btn" onclick="closeModal()">OK</button></div>`);
}
async function saveMyPassword(event) {
  event.preventDefault();
  const value = (id) => document.getElementById(id).value;
  if (value("pwNew") !== value("pwAgain"))
    return toast("The two new passwords are not the same", 3000);
  const button = event.currentTarget.querySelector("button[type=submit]");
  button.disabled = true;
  const done = await call("userAccess", "changePassword", null, {
    currentPassword: value("pwNow"),
    password: value("pwNew"),
  });
  button.disabled = false;
  if (!done) return;
  closeModal();
  toast("Password changed. Other devices signed in as you were signed out.", 4000);
}

async function openPos() {
  if (authInfo?.required) {
    const changed = await call("setWorkspace", "counter");
    if (!changed) return;
    authInfo = changed;
    if (authInfo.canManage && !authInfo.business && viewBiz && !appData?.meta.lock)
      setPosBiz(viewBiz);
  }
  mode = "counter";
  cSub = "sale";
  await refresh();
  render();
  waDueBar();
  setTimeout(warmDashboard, 1500);
}

async function openDashboard() {
  if (authInfo.canManage) {
    const changed = await call("setWorkspace", "office");
    if (!changed) return;
    authInfo = changed;
    mode = "office";
    oTab = "OwnerReport"; // the dashboard opens on Reports (owner, 2026-12-19)
    await refresh();
    render();
    waDueBar();
  }
}

async function signOutOfApp() {
  if (
    mode === "counter" &&
    bill?.lines.length &&
    !(await askConfirm("Signing out will clear the current draft.", {
      title: "Sign out?",
      ok: "Sign out",
    }))
  )
    return;
  sessionStorage.removeItem("posBiz");
  await stopPhoneNews();
  const logout = await window.db.signOut();
  if (!logout.ok && logout.code !== "AUTH_REQUIRED") {
    toast(logout.error);
    return;
  }
  authInfo.signedIn = false;
  if (window.PM_WEB)
    await startApp(true); // also when "Remember me" would sign in again
  else showSignIn();
}
