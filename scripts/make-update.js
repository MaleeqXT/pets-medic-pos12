// Makes the USB update file from the last build. Run after `npm run build:win`:
//   npm run make-update   →   dist\PetsMedicPOS-update-<version>.pmupdate
// On each shop PC: Owner → Settings → Update the app → choose that file.
// The file is the app's code only (resources\app.asar); the database is never in it.

const fs = require('node:fs');
const path = require('node:path');
const { readAsarPackage } = require('../src/main/updater');

const root = path.join(__dirname, '..');
// Optional argument: another build folder (when dist\win-unpacked is locked by Windows).
const asar = path.join(
  process.argv[2] ? path.resolve(process.argv[2]) : path.join(root, 'dist', 'win-unpacked'),
  'resources',
  'app.asar',
);
if (!fs.existsSync(asar)) {
  console.error('No build found. Run "npm run build:win" first.');
  process.exit(1);
}
const pkg = readAsarPackage(asar);
const want = require('../package.json').version;
if (pkg.version !== want) {
  console.error(`The build is version ${pkg.version} but package.json says ${want}. Build again.`);
  process.exit(1);
}
const out = path.join(root, 'dist', `PetsMedicPOS-update-${pkg.version}.pmupdate`);
fs.copyFileSync(asar, out);
console.log(`Update file ready: ${out} (${(fs.statSync(out).size / 1048576).toFixed(1)} MB)`);
console.log('Copy it to a USB stick. On each PC: Owner → Settings → Update the app.');
