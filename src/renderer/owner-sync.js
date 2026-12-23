/* Online sync screens (owner 2026-12-11): the card in Settings → This PC where the owner types
   the server address and keys, and the live strip showing when each branch was last heard from.
   The work itself runs in the main process (src/main/syncservice.js);
   these screens only show its status and pass on the settings. */

// "just now", "4 min ago", "2 h ago", "10 Dec 14:05"
function agoText(iso) {
  if (!iso) return "never";
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 6 * 3600) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}
// A clinic heard from in the last 5 minutes is live; up to an hour, a little behind; else offline.
const liveClass = (iso) => {
  const s = iso ? (Date.now() - Date.parse(iso)) / 1000 : Infinity;
  return s < 300 ? "ok" : s < 3600 ? "warn" : "danger";
};
const SYNC_WORDS = {
  ok: "working",
  offline: "no internet: will send when it is back",
  error: "problem",
  off: "off",
};

function syncSendLine(s) {
  if (!s.on)
    return '<span class="chip">off</span> <span class="muted">this PC does not send</span>';
  if (s.state === "ok")
    return `<span class="chip ok">sending</span> last sent ${escapeHtml(agoText(s.lastOk))}${s.sent ? ` · ${formatNumber(s.sent)} row(s) that time` : ""}`;
  return `<span class="chip ${s.state === "offline" ? "warn" : "danger"}">${escapeHtml(SYNC_WORDS[s.state] || s.state)}</span> ${s.lastOk ? `last sent ${escapeHtml(agoText(s.lastOk))}` : "nothing sent yet"}${s.error && s.state !== "offline" ? ` <span class="muted">${escapeHtml(s.error)}</span>` : ""}`;
}
function syncBranchLines(r) {
  if (!r.branches.length) return '<span class="muted">no branch has sent anything yet</span>';
  return r.branches
    .map(
      (b) =>
        `<span class="chip ${b.error ? "danger" : liveClass(b.lastSeen)}" title="${escapeHtml(b.error || b.note || "")}">${escapeHtml(b.name)} · ${escapeHtml(b.error ? "problem" : agoText(b.lastSeen))}</span>`,
    )
    .join(" ");
}

/* ---- Settings → This PC: Online sync ---- */
async function syncCard() {
  const [set, st] = await Promise.all([call("syncSettings"), call("syncStatus")]);
  if (!set || !st) return makeElement("<div></div>");
  const r = st.receive;
  return makeElement(`<div class="card" id="synccard">
      <h3>${headOffice() ? "Online server: receives every branch" : "Online sync: clinics → Admin"}</h3>
      <div class="hint help">${
        headOffice()
          ? "This is the online head office. It makes no entries: it receives what every branch PC sends and shows it in Owner report, Day book and Branches &amp; group. On the server itself the address is http://127.0.0.1:8787 with the Admin key."
          : "Every PC keeps working on its own when there is no internet. When there is, each branch sends what it saved within seconds. The owner's PC shows live reports in Branches &amp; group."
      }</div>
      <table>
        <tbody>
          <tr${headOffice() ? " hidden" : ""}><td>This PC sends</td><td id="syncsend">${syncSendLine(st.send)}</td></tr>
          <tr><td>Other branches here</td><td id="syncrecv">${r.on ? (r.state === "ok" ? syncBranchLines(r) : `<span class="chip ${r.state === "offline" ? "warn" : "danger"}">${escapeHtml(SYNC_WORDS[r.state] || r.state)}</span> <span class="muted">${escapeHtml(r.error || "")}</span>`) : '<span class="chip">off</span> <span class="muted">this PC does not receive</span>'}</td></tr>
        </tbody>
      </table>
      <div class="row u-mt8">
        <div class="fld" style="flex:2"><label>Server address</label><input id="syncsrv" placeholder="https://sync.yourname.com" value="${escapeHtml(set.server)}"></div>
      </div>
      <div class="row u-mt6">
        <div class="fld"${headOffice() ? " hidden" : ""}><label class="flex"><input type="checkbox" id="syncsendon" class="u-w-auto" ${set.send ? "checked" : ""}> This PC sends its books (every clinic PC)</label>
          <input id="synckey" type="password" autocomplete="off" placeholder="${set.hasSendKey ? "key saved: leave blank to keep" : "this PC's key from the server"}"></div>
        <div class="fld"><label class="flex"><input type="checkbox" id="syncrecvon" class="u-w-auto" ${set.receive ? "checked" : ""}> Receive the other branches here (owner's PC)</label>
          <input id="syncadmin" type="password" autocomplete="off" placeholder="${set.hasAdminKey ? "key saved: leave blank to keep" : "the Admin key from the server"}"></div>
      </div>
      <div class="flex u-mt8" style="flex-wrap:wrap"><button class="btn" onclick="saveSync()">${icon("cloud-check")} Save and connect</button><button class="btn sec" onclick="syncNowCard()">${icon("arrow-repeat")} Send and fetch now</button>${set.hasSendKey || set.hasAdminKey ? '<button class="btn sm sec" onclick="clearSyncKeys()">Remove the keys</button>' : ""}</div>
      <p class="muted u-fs11 u-m-6-0-0 help">Only the owner can change these. Keys are kept ${set.encrypted ? "encrypted by Windows" : "on this PC only"} and never shown again. PINs are never sent.</p>
    </div>`);
}
async function saveSync() {
  const v = (id) => document.getElementById(id);
  const st = await call("saveSyncSettings", {
    server: v("syncsrv").value.trim(),
    send: v("syncsendon").checked,
    receive: v("syncrecvon").checked,
    sendKey: v("synckey").value.trim() || undefined,
    adminKey: v("syncadmin").value.trim() || undefined,
  });
  if (!st) return;
  const bad = [st.send, st.receive].find((s) => s.on && s.state !== "ok");
  toast(
    bad
      ? `⚠ Saved, but: ${bad.error || SYNC_WORDS[bad.state]}`
      : "✓ Online sync saved and connected",
    4500,
  );
  render();
}
async function syncNowCard() {
  const st = await call("syncNow");
  if (!st) return;
  const bad = [st.send, st.receive].find((s) => s.on && s.state !== "ok");
  toast(bad ? `⚠ ${bad.error || SYNC_WORDS[bad.state]}` : "✓ Sent and fetched", 3500);
  render();
}
async function clearSyncKeys() {
  if (
    !(await askConfirm(
      "Remove both keys from this PC? It stops sending and receiving until a key is typed again.",
      { ok: "Remove keys" },
    ))
  )
    return;
  if (await call("saveSyncSettings", { clearKeys: true, send: false, receive: false })) {
    toast("Keys removed; online sync is off on this PC", 3500);
    render();
  }
}

/* ---- Branches page: who is live ---- */
let syncSeenVersion = null;
async function syncStrip(business) {
  const st = await call("syncStatus");
  const r = st && st.receive;
  if (!r || !r.on)
    return makeElement(
      `<div class="hint u-mb10" id="syncstrip">${icon("cloud-slash")} Set up <a href="#" onclick="sTab='pc';openOwnerPage('Settings');return false">Online sync</a> in Settings → This PC, or bring in branch files below.</div>`,
    );
  syncSeenVersion = r.version;
  const codes = new Set(
    appData.meta.branches.filter((b) => b.business === business).map((b) => b.code),
  );
  const status = { ...r, branches: r.branches.filter((b) => codes.has(b.code)) };
  return makeElement(`<div class="card syncstrip" id="syncstrip">
      <div class="flex" style="flex-wrap:wrap;gap:6px"><b>${icon("broadcast")} Live branch reports</b>${r.state === "ok" ? syncBranchLines(status) : `<span class="chip ${r.state === "offline" ? "warn" : "danger"}">${escapeHtml(SYNC_WORDS[r.state] || r.state)}</span> <span class="muted">showing what came in ${escapeHtml(agoText(r.lastOk))}</span>`}<span class="sp u-flex1"></span><span class="muted u-fs11">checked ${escapeHtml(agoText(r.lastTry))}</span><button class="btn sm sec" onclick="syncRefresh(this)">${icon("arrow-repeat")} Refresh now</button></div>
    </div>`);
}
async function syncRefresh(btn) {
  if (btn) btn.disabled = true;
  const st = await call("syncNow");
  if (st && st.receive.on && st.receive.state !== "ok")
    toast(`⚠ ${st.receive.error || SYNC_WORDS[st.receive.state]}`, 4000);
  render();
}
// New rows from a branch show by themselves (owner, 2026-12-16: "as soon as the net is back,
// every entry goes to the dashboard"): the group page and Day book redraw; Reports, which may be
// scrolled half-way, only redraws when it is at the top (otherwise a note says so).
const LIVE_PAGES = ["Group", "DayBook", "OwnerReport"];
setInterval(async () => {
  if (typeof mode === "undefined" || mode !== "office" || !LIVE_PAGES.includes(oTab)) return;
  if (document.querySelector(".modalbg.show")) return;
  const r = await window.db.syncStatus();
  if (!r || !r.ok || !r.data.receive.on) return;
  const v = r.data.receive.version;
  if (syncSeenVersion === null || syncSeenVersion === v) {
    syncSeenVersion = v;
    return;
  }
  syncSeenVersion = v;
  // Reports redraws too, unless the owner has scrolled down to read it
  const atTop = (document.getElementById("main") || document.scrollingElement).scrollTop < 200;
  if (oTab === "DayBook" && document.getElementById("dbDate")) dbLoadDay(renderSeq);
  else if (oTab === "OwnerReport" && atTop) orReload();
  else if (oTab === "Group" ? grpTab === "branches" : oTab === "DayBook") render();
  else toast("New entries came in from the branches: scroll up and open Owner report again", 6000);
}, 10000);
