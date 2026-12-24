"use strict";

const form = document.getElementById("login");
const password = document.getElementById("password");
const showPassword = document.getElementById("show-password");
const submit = document.getElementById("sign-in");
const submitLabel = document.getElementById("submit-label");
const errorMessage = document.getElementById("login-error");
const params = new URLSearchParams(location.search);
const desk = params.get("desk") === "live" ? "live" : "practice";
const relogin = params.has("relogin");
let signOut = params.has("signout"); // "Sign out" pressed after the session had already run out
const openDashboard = () => location.replace(`/pos/open?desk=${desk}`);
let csrfToken;
let previousSession;

function showError(message) {
  errorMessage.textContent = message;
  errorMessage.hidden = false;
}

function setPasswordVisibility(show) {
  password.type = show ? "text" : "password";
  showPassword.textContent = show ? "Hide" : "Show";
  showPassword.setAttribute("aria-pressed", String(show));
}

showPassword.onclick = () => setPasswordVisibility(password.type === "password");

// Remember me (owner, 2026-12-23): this browser stays signed in for 30 days (config/auth.php) and
// the username is filled in after a sign-out. The password is never kept here.
const remember = document.getElementById("remember");
const username = document.getElementById("username");
username.value = localStorage.getItem("posUsername") || "";
remember.checked = !!username.value;
(username.value ? password : username).focus();

const post = (url, body) =>
  fetch(url, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json", "X-CSRF-TOKEN": csrfToken },
    body: JSON.stringify(body || {}),
  });

async function loadContext() {
  const response = await fetch("/pos/login-context", { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error("Login is unavailable. Refresh the page to try again.");
  const context = await response.json();
  csrfToken = context.csrfToken;
  previousSession = context.signedIn;
  if (previousSession && signOut) {
    signOut = false;
    if ((await post("/logout")).ok) return loadContext();
    return showError("Could not sign out. Refresh the page to try again.");
  }
  if (previousSession && !relogin) openDashboard();
  else submit.disabled = false;
}

form.onsubmit = async (event) => {
  event.preventDefault();
  if (!csrfToken || submit.disabled) return;
  errorMessage.hidden = true;
  submit.disabled = true;
  submitLabel.textContent = "Signing in…";
  setPasswordVisibility(false);
  try {
    if (previousSession) {
      const logout = await post("/logout");
      if (!logout.ok) throw new Error('Could not close the existing session. Refresh and try again.');
      await loadContext();
      submit.disabled = true;
    }
    const name = username.value.trim();
    const response = await post(form.action, {
      username: name,
      password: password.value,
      remember: remember.checked,
    });
    if (response.ok) {
      if (remember.checked) localStorage.setItem("posUsername", name);
      else localStorage.removeItem("posUsername");
      return openDashboard();
    }
    if (response.status === 419) {
      await loadContext();
      throw new Error("Sign-in expired. Please enter your password again.");
    }
    if (response.status === 429) throw new Error("Too many attempts. Wait a minute and try again.");
    if (response.status === 422) throw new Error("The username or password is incorrect.");
    throw new Error("Unable to sign in right now. Please try again.");
  } catch (error) {
    showError(error.message);
    password.value = "";
    password.focus();
    submitLabel.textContent = "Sign in";
    submit.disabled = false;
  }
};

// Online the sign-in page and the app share one address, so the app icon can be added from here too.
if (location.protocol === "https:")
  document.head.append(
    Object.assign(document.createElement("link"), { rel: "manifest", href: "/pos-auth/app.webmanifest" }),
    Object.assign(document.createElement("link"), {
      rel: "apple-touch-icon",
      href: "/pos-auth/app-full-180.png",
    }),
  );

loadContext().catch((error) => showError(error.message));
