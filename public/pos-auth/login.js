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

async function loadContext() {
  const response = await fetch("/pos/login-context", { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error("Login is unavailable. Refresh the page to try again.");
  const context = await response.json();
  csrfToken = context.csrfToken;
  previousSession = context.signedIn;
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
      const logout = await fetch('/logout', {
        method: 'POST',
        headers: { Accept: 'application/json', 'X-CSRF-TOKEN': csrfToken },
      });
      if (!logout.ok) throw new Error('Could not close the existing session. Refresh and try again.');
      await loadContext();
      submit.disabled = true;
    }
    const response = await fetch(form.action, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-CSRF-TOKEN": csrfToken },
      body: JSON.stringify({ username: form.elements.username.value.trim(), password: password.value }),
    });
    if (response.ok) return openDashboard();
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

loadContext().catch((error) => showError(error.message));
