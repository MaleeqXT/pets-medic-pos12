// Update from USB: reading the version out of an update file. Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const asar = require('@electron/asar');
const updater = require('../src/main/updater');
const { spawn } = require('node:child_process');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function fakeInstall(tmp) {
  const src = path.join(tmp, 'app');
  fs.mkdirSync(src, { recursive: true });
  const res = path.join(tmp, 'resources');
  fs.mkdirSync(res);
  const pack = async (version, file) => {
    fs.writeFileSync(
      path.join(src, 'package.json'),
      JSON.stringify({ name: 'pets-medic-pos', version }),
    );
    await asar.createPackage(src, file);
  };
  await pack('0.1.0', path.join(res, 'app.asar'));
  const update = path.join(tmp, 'x.pmupdate');
  await pack('0.2.0', update);
  return { res, update, live: path.join(res, 'app.asar') };
}
const stageOpts = (res, pid) => ({
  resourcesDir: res,
  exePath: path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'hostname.exe'),
  pid,
});
// How long a test waits for the swap. Alone it takes 3–5 s; inside `npm test` some 40 test files
// run at once and starting PowerShell + cmd can take well over 15 s, so the limit is generous.
const SWAP_WAIT = 45000;
async function waitForVersion(file, version, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(300)) {
    try {
      if (updater.readAsarPackage(file).version === version) return true;
    } catch {
      /* mid-swap */
    }
  }
  return false;
}

test('the swap script uses no detached console and never waits for ever', async () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/main/updater.js'), 'utf8');
  assert.doesNotMatch(src, /detached:\s*true/, 'a detached cmd opens a visible window per command');
  assert.doesNotMatch(src, /'timeout \/t/, 'timeout needs a console; ping is the pause');
  assert.match(src, /taskkill\.exe" \/PID/);
  const ipc = fs.readFileSync(path.join(__dirname, '../src/main/ipc.js'), 'utf8');
  assert.match(ipc, /app\.exit\(0\)/, 'the app leaves even if a window refuses to close');
});

test(
  'update swaps the app file once the app has closed',
  { skip: process.platform !== 'win32' },
  async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-upd-'));
    const app = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
    try {
      const { res, update, live } = await fakeInstall(tmp);
      updater.stage(update, stageOpts(res, app.pid));
      await sleep(2500);
      assert.equal(
        updater.readAsarPackage(live).version,
        '0.1.0',
        'not swapped while the app runs',
      );
      app.kill();
      assert.ok(await waitForVersion(live, '0.2.0', SWAP_WAIT), 'swapped after the app closed');
      assert.equal(updater.readAsarPackage(live + '.old').version, '0.1.0', 'old version kept');
      assert.equal(fs.existsSync(live + '.new'), false);
    } finally {
      app.kill();
      await sleep(300);
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  },
);

test(
  'the swap still runs when the app that started it has exited',
  { skip: process.platform !== 'win32' },
  async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-upd-'));
    try {
      const { res, update, live } = await fakeInstall(tmp);
      // a stand-in for the app: stages the update with its own pid, then exits like app.quit()
      // once the swap has started (as ipc.js does: quitting earlier took the starter down with it)
      const code = `const U = require(${JSON.stringify(path.join(__dirname, '../src/main/updater.js'))});
        const r = U.stage(${JSON.stringify(update)}, { ...${JSON.stringify(stageOpts(res, 0))}, pid: process.pid });
        r.started.then((ok) => setTimeout(() => process.exit(ok ? 0 : 1), 800));`;
      const app = spawn(process.execPath, ['-e', code], { stdio: 'ignore' });
      const exitCode = await new Promise((r) => app.on('exit', r));
      assert.equal(exitCode, 0, 'the swap script was started before the app quit');
      assert.ok(await waitForVersion(live, '0.2.0', SWAP_WAIT), 'swapped after its starter exited');
    } finally {
      await sleep(300);
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  },
);

test('an update file says which app and version it is', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-upd-'));
  try {
    const src = path.join(tmp, 'app');
    fs.mkdirSync(path.join(src, 'src'), { recursive: true });
    fs.writeFileSync(path.join(src, 'src', 'main.js'), '// app code');
    fs.writeFileSync(
      path.join(src, 'package.json'),
      JSON.stringify({ name: 'pets-medic-pos', version: '0.3.1' }),
    );
    const file = path.join(tmp, 'x.pmupdate');
    await asar.createPackage(src, file);
    const info = updater.inspect(file, '0.2.0');
    assert.equal(info.version, '0.3.1');
    assert.equal(info.newer, true);
    assert.equal(updater.inspect(file, '0.10.0').older, true);

    fs.writeFileSync(
      path.join(src, 'package.json'),
      JSON.stringify({ name: 'something-else', version: '9.0.0' }),
    );
    await asar.createPackage(src, file);
    assert.throws(() => updater.inspect(file, '0.2.0'), /different app/);

    fs.writeFileSync(file, 'not an update');
    assert.throws(() => updater.inspect(file, '0.2.0'), /not a Pets Medic update file/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
