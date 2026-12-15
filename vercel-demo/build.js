'use strict';
// node vercel-demo/build.js <empty folder>   then, in that folder: npx vercel deploy --prod
//
// Collects only what the online demo needs. The folder never holds the real books, .env,
// branch-mysql.json, backups or the Retail Plus export.

const fs = require('node:fs');
const path = require('node:path');

const out = path.resolve(process.argv[2] || '');
if (!process.argv[2] || (fs.existsSync(out) && fs.readdirSync(out).some((f) => f !== '.vercel')))
  throw new Error('Give an empty folder');
const root = path.join(__dirname, '..');
const copy = (from, to = from) =>
  fs.cpSync(path.join(root, from), path.join(out, to), {
    recursive: true,
    filter: (f) => !/[\\/]brand[\\/]source/.test(f),
  });

copy('src');
for (const f of ['api', 'seed.js', 'vercel.json']) copy(`vercel-demo/${f}`, f);
// The screens are plain files, served by Vercel itself.
copy('src/renderer', 'public/src/renderer');
copy('src/assets', 'public/src/assets');
for (const f of fs.readdirSync(path.join(root, 'src')).filter((f) => f.endsWith('.js')))
  copy(`src/${f}`, `public/src/${f}`);
for (const lib of ['xlsx', 'jspdf', 'jspdf-autotable'])
  copy(`node_modules/${lib}/dist`, `public/lib/${lib}/dist`); // uploads leave out every node_modules

const pkg = require('../package.json');
fs.writeFileSync(
  path.join(out, 'package.json'),
  JSON.stringify(
    {
      name: 'pets-medic-pos-demo',
      version: pkg.version,
      private: true,
      engines: { node: '24.x' },
      dependencies: Object.fromEntries(
        Object.keys(pkg.dependencies).map((name) => [
          name,
          require(path.join(root, 'node_modules', name, 'package.json')).version,
        ]),
      ),
    },
    null,
    2,
  ) + '\n',
);
console.log('Ready:', out);