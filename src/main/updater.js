// Update from USB: the PCs have no internet and Windows blocks new unsigned installers
// (Smart App Control), so an update replaces only the app's code file (resources\app.asar),
// never the signed-off .exe. The update file (.pmupdate) is that app.asar, made with
// `npm run make-update` after `npm run build:win`.
//
// Steps: read the file's version → back up the database → copy it next to app.asar as
// app.asar.new → a small script waits for the app to close, swaps the files (keeping the old
// one as app.asar.old so it can be put back) and starts the app again.

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');

// Inside Electron, plain fs treats *.asar paths as folders; original-fs sees the real file.
let ofs = fs;
try {
  ofs = require('original-fs');
} catch {
  /* plain Node (tests) */
}

const APP_NAME = 'pets-medic-pos';

// Reads package.json out of an asar archive without unpacking it.
// asar layout: [uint32 4][uint32 headerPickleSize][uint32 payload][uint32 jsonLen][header JSON] then the files.
function readAsarPackage(file) {
  const fd = ofs.openSync(file, 'r');
  try {
    const head = Buffer.alloc(16);
    ofs.readSync(fd, head, 0, 16, 0);
    if (head.readUInt32LE(0) !== 4) throw new Error('not an asar');
    const pickleSize = head.readUInt32LE(4),
      jsonLen = head.readUInt32LE(12);
    if (jsonLen <= 0 || jsonLen > 64 * 1024 * 1024) throw new Error('bad header');
    const json = Buffer.alloc(jsonLen);
    ofs.readSync(fd, json, 0, jsonLen, 16);
    const header = JSON.parse(json.toString('utf8'));
    const entry = header.files && header.files['package.json'];
    if (!entry || entry.unpacked) throw new Error('no package.json');
    const buf = Buffer.alloc(entry.size);
    ofs.readSync(fd, buf, 0, entry.size, 8 + pickleSize + Number(entry.offset));
    return JSON.parse(buf.toString('utf8'));
  } catch (e) {
    throw new Error(`This is not a Pets Medic update file (${e.message})`);
  } finally {
    ofs.closeSync(fd);
  }
}

const cmpVersion = (a, b) => {
  const pa = String(a).split('.').map(Number),
    pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
};

function inspect(file, currentVersion) {
  const pkg = readAsarPackage(file);
  if (pkg.name !== APP_NAME) throw new Error(`This update is for a different app (${pkg.name})`);
  const st = ofs.statSync(file);
  return {
    file,
    version: pkg.version,
    current: currentVersion,
    newer: cmpVersion(pkg.version, currentVersion) > 0,
    older: cmpVersion(pkg.version, currentVersion) < 0,
    size: st.size,
    made: st.mtime.toISOString().slice(0, 16).replace('T', ' '),
  };
}

// Copies the update in and starts the swap script. The caller quits the app straight after.
function stage(file, { resourcesDir, exePath, pid }) {
  const live = path.join(resourcesDir, 'app.asar');
  if (!ofs.existsSync(live)) throw new Error('Updates only work in the installed app');
  const next = path.join(resourcesDir, 'app.asar.new');
  ofs.copyFileSync(file, next);
  readAsarPackage(next); // the copy must read back
  const q = (s) => `"${s}"`;
  const script = path.join(os.tmpdir(), `petsmedic-update-${Date.now()}.cmd`);
  fs.writeFileSync(
    script,
    [
      '@echo off',
      'rem Pets Medic POS update: wait for the app to close, swap app.asar, start again.',
      // The script has no console window, so "timeout" cannot be used (it needs a keyboard and
      // returns at once); a ping to this PC is the one-second pause. If the app is still running
      // after 20 seconds it is closed for good, so the update never waits for ever.
      // full paths: another "find" earlier on the PATH (Git, Cygwin) must never be picked up
      'set "S=%SystemRoot%\\System32"',
      'set /a tries=0',
      ':wait',
      `"%S%\\tasklist.exe" /FI "PID eq ${pid}" 2>nul | "%S%\\find.exe" "${pid}" >nul || goto swap`,
      'set /a tries+=1',
      `if %tries% GEQ 20 ("%S%\\taskkill.exe" /PID ${pid} /T /F >nul 2>&1 & goto swap)`,
      '"%S%\\ping.exe" -n 2 127.0.0.1 >nul',
      'goto wait',
      ':swap',
      '"%S%\\ping.exe" -n 2 127.0.0.1 >nul',
      `if exist ${q(live + '.old')} del /F /Q ${q(live + '.old')}`,
      `move /Y ${q(live)} ${q(live + '.old')} >nul || goto fail`,
      `move /Y ${q(next)} ${q(live)} >nul || (move /Y ${q(live + '.old')} ${q(live)} >nul & goto fail)`,
      `start "" ${q(exePath)}`,
      'exit /b 0',
      ':fail',
      `echo %date% %time% The update could not replace the app file; the old version is unchanged.>> ${q(path.join(os.tmpdir(), 'petsmedic-update.log'))}`,
      `start "" ${q(exePath)}`,
    ].join('\r\n'),
  );
  // The script must (1) outlive the app and (2) show nothing. A cmd started "detached" outlives
  // the app but has no console at all, so every command in it (tasklist, find…) opened its own
  // black window (a window titled find "<pid>" on the owner's PC, 0.2.49). A cmd started normally
  // is hidden but dies with the app (checked in test/updater.test.js). So Windows starts it for
  // us: Start-Process makes an independent cmd whose one console is hidden.
  const psQuote = (s) => `'${String(s).replace(/'/g, "''")}'`;
  const child = spawn(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-WindowStyle',
      'Hidden',
      '-Command',
      `Start-Process -FilePath $env:ComSpec -ArgumentList ${psQuote(`/c ""${script}""`)} -WindowStyle Hidden`,
    ],
    { stdio: 'ignore', windowsHide: true },
  );
  // PowerShell itself still dies with the app, so on a slow PC the app must stay until it has
  // handed the script over. Give up waiting after 30 seconds: the update is then not made.
  const started = new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 30000);
    const done = (ok) => {
      clearTimeout(timer);
      resolve(ok);
    };
    child.on('error', () => done(false));
    child.on('exit', (code) => done(code === 0));
  });
  return { script, started };
}

module.exports = { readAsarPackage, inspect, stage, cmpVersion };
