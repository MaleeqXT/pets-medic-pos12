'use strict';
// The practice server that keeps up with the code:  node src/web/practice.js [--port 5190]
//
// It runs server.js --demo and starts it again whenever the back-end code changes, with the same
// practice books, so nothing typed is lost and nobody has to restart by hand. (The screens need
// no restart: the browser always gets them fresh.) Stopping this program throws the books away.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const src = path.join(__dirname, '..');
const books = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-web-demo-'));
let child = null;
let everReady = false;
let restarting = false;
let stopping = false;
let startedAt = 0;

function start() {
  restarting = false;
  startedAt = Date.now();
  child = spawn(
    process.execPath,
    [path.join(__dirname, 'server.js'), '--demo', ...process.argv.slice(2)],
    {
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
      env: { ...process.env, PM_PRACTICE_DIR: books, PM_SUPERVISED: '1' },
    },
  );
  child.on('message', (m) => {
    if (m === 'ready') everReady = true;
  });
  child.on('exit', (code) => {
    child = null;
    if (stopping || !everReady) return finish(stopping ? 0 : code || 1);
    if (restarting || code === 75) return start(); // 75 = a backup was put back
    console.error('The practice server stopped. It starts again when the code is changed.');
  });
}
function restart() {
  if (stopping) return;
  console.log('The code changed: starting the practice server again with the same books.');
  if (!child) return start();
  restarting = true;
  if (child.connected) child.send('stop');
}
function finish(code) {
  fs.rmSync(books, { recursive: true, force: true });
  process.exit(code);
}
function stop() {
  if (stopping) return;
  stopping = true;
  if (!child) return finish(0);
  if (child.connected) child.send('stop');
}

// Windows also reports a file that was only read or scanned (antivirus, backup): those have an old
// date and must not stop the server in the middle of somebody's work.
const changed = (file) => {
  const stat = fs.statSync(path.join(src, file), { throwIfNoEntry: false });
  return !stat || stat.mtimeMs > startedAt;
};
let timer = null;
fs.watch(src, { recursive: true }, (_, file) => {
  if (!file || !/\.(js|json)$/.test(file) || /^(renderer|assets)[\\/]/.test(file)) return;
  if (!changed(file)) return;
  clearTimeout(timer);
  timer = setTimeout(restart, 800); // several files are usually saved together
});
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(sig, stop);
start();
