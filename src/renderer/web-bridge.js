/* Web version only (src/web/server.js). In the desktop app Electron's preload has already put
   window.db on the page, so this file does nothing there.

   In a browser, window.db sends each action to the web server and returns the same
   { ok, data } / { ok: false, error } answer. What Electron did with dialogs and the printer
   is done the browser's way:
     - an action that needs a file first opens the browser's file picker and uploads the file
     - a file the app saves comes back as a download
     - a printout opens the browser's print dialog
     - a link or a saved photo opens in a new tab */
(function () {
  if (window.db) return;
  window.PM_WEB = true;
  document.documentElement.classList.add("web");

  // The shortcut (owner, 2026-12-24): the app opens from its own icon on a phone or a desktop, in
  // its own window. The browser says when it can add the icon (installApp in auth.js uses it).
  for (const [tag, about] of [
    [
      "link",
      { rel: "manifest", href: "/pos-auth/app.webmanifest", crossOrigin: "use-credentials" },
    ],
    ["link", { rel: "apple-touch-icon", href: "/pos-auth/app-full-180.png" }],
    ["meta", { name: "theme-color", content: "#0f6e56" }],
    ["meta", { name: "apple-mobile-web-app-title", content: "Pets Medic" }],
  ])
    document.head.append(Object.assign(document.createElement(tag), about));
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    window.installPrompt = event;
  });
  window.addEventListener("appinstalled", () => (window.installPrompt = null));

  // Actions that start by picking something on the desktop.
  const PICKS = {
    pickReceipt: { accept: "image/*,.pdf" },
    pickBranchFiles: { accept: ".xlsx,.pmbranch", multiple: true },
    readTransferFile: { accept: ".pmtransfer,.json" },
    pickUpdate: { accept: ".pmupdate" },
    pickBackupFile: { accept: ".sqlite" },
    historyImport: { folder: true },
    setBackupFolder: { typePath: true },
  };

  function chooseFiles(spec) {
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      if (spec.accept) input.accept = spec.accept;
      if (spec.multiple) input.multiple = true;
      if (spec.folder) input.webkitdirectory = true;
      input.style.display = "none";
      let done = false;
      const finish = (files) => {
        if (done) return;
        done = true;
        input.remove();
        resolve(files && files.length ? [...files] : null);
      };
      input.addEventListener("change", () => finish(input.files));
      input.addEventListener("cancel", () => finish(null));
      document.body.appendChild(input);
      input.click();
    });
  }

  async function post(url, body, type) {
    const r = await fetch(url, {
      method: "POST",
      headers: { "x-pm-web": "1", "content-type": type },
      body,
      credentials: "same-origin",
    });
    if (r.status === 403)
      throw new Error(
        "This browser is not allowed: open the link shown on the PC that runs the app",
      );
    return r.json();
  }

  async function upload(files, folder) {
    let batch = "";
    const names = [];
    for (const f of files) {
      const rel = folder ? f.webkitRelativePath || f.name : f.name;
      const q = `?path=${encodeURIComponent(rel)}${batch ? `&batch=${batch}` : ""}`;
      ({ batch } = await post(`/web/upload${q}`, f, "application/octet-stream"));
      names.push(rel);
    }
    if (folder) return { batch, folder: names[0].split("/")[0] };
    return { batch, files: names };
  }

  async function picksFor(name, args) {
    const spec = PICKS[name];
    if (!spec) return null;
    if (spec.typePath) {
      if (args[0]) return null; // clearing the folder
      const p = window.prompt(
        "Second backup folder on the PC that runs the app (for example D:\\Pets Medic backups):",
      );
      if (!p || !p.trim()) return null;
      if (!/^([a-z]:[\\/]|\\\\)/i.test(p.trim()))
        throw new Error(
          "Type the whole folder path, starting with the drive: D:\\Pets Medic backups",
        );
      return { path: p.trim() };
    }
    const files = await chooseFiles(spec);
    return files ? upload(files, spec.folder) : null;
  }

  function afterCall(web, externalTab) {
    for (const d of web.downloads || []) {
      const a = document.createElement("a");
      a.href = d.url;
      a.download = d.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
    for (const url of web.prints || []) {
      const frame = document.createElement("iframe");
      frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
      frame.src = url;
      frame.onload = () => {
        frame.contentWindow.focus();
        frame.contentWindow.print();
        setTimeout(() => frame.remove(), 60000);
      };
      document.body.appendChild(frame);
    }
    const [first, ...rest] = web.opens || [];
    if (first && externalTab) externalTab.location.replace(first);
    else if (externalTab) externalTab.close();
    else if (first) window.open(first, "_blank", "noopener");
    for (const url of rest) window.open(url, "_blank", "noopener");
  }

  // The server runs older code than these screens (it was not restarted after an update). A server
  // from before this check sends no answer at all, which means the same.
  function restartNotice(show) {
    const old = document.getElementById("restartbar");
    if (!show) return old?.remove();
    if (old) return;
    const bar = document.createElement("div");
    bar.id = "restartbar";
    bar.setAttribute("role", "alert");
    bar.textContent =
      "The app was updated, but its server is still running the old version. Stop the server (Ctrl+C), start it again, then reload this page. Until then, new features may not work.";
    document.body.prepend(bar);
  }

  async function call(name, args) {
    let externalTab;
    try {
      // Reserve the WhatsApp tab while the click still has browser permission to open it.
      if (name === "openWhatsApp") {
        externalTab = window.open("about:blank", "_blank");
        if (!externalTab)
          return { ok: false, error: "Allow pop-ups for this POS page, then try WhatsApp again." };
        externalTab.opener = null;
      }
      const picks = await picksFor(name, args);
      const r = await post("/web/ipc", JSON.stringify({ name, args, picks }), "application/json");
      if (name === "state" && r?.ok) restartNotice(r.outOfDate !== false);
      if (/^Unknown action /.test(r?.error)) {
        restartNotice(true);
        r.error =
          "Not saved: the server is still running the old version. Restart it, then try again.";
      }
      if (r && r.web) {
        afterCall(r.web, externalTab);
        delete r.web;
      } else if (externalTab) externalTab.close();
      return r;
    } catch (e) {
      if (externalTab) externalTab.close();
      return {
        ok: false,
        error: e.message || "The app server is not reachable: is it still running?",
      };
    }
  }

  // Retail Plus progress lines come from the server as events.
  let events = null;
  function onRetailPlusProgress(cb) {
    if (events) events.close();
    events = new EventSource("/web/events");
    events.addEventListener("rp:progress", (e) => cb(JSON.parse(e.data)));
  }

  window.db = new Proxy(
    {},
    {
      get: (_, name) => {
        if (name === "onRetailPlusProgress") return onRetailPlusProgress;
        if (typeof name !== "string" || name === "then") return undefined;
        return (...args) => call(name, args);
      },
    },
  );
})();
