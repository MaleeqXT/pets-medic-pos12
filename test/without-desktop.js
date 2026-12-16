'use strict';
// Loaded before the tests (see "test" in package.json). On a PC that only runs the web version,
// the desktop packages are not installed: the tests of shared code (receipts, pictures, the
// update file) still run, with the small stand-ins below. Installed packages are always used.

const Module = require('node:module');
const fs = require('node:fs');
const path = require('node:path');

const standIns = {
  // In plain Node the real package also has no windows; the tests never open one.
  electron: () => ({}),
  // Packs a folder the way an update file is packed: sizes, a JSON list of files, the files.
  '@electron/asar': () => ({
    async createPackage(dir, out) {
      const parts = [];
      let offset = 0;
      const list = (folder) => ({
        files: Object.fromEntries(
          fs.readdirSync(folder, { withFileTypes: true }).map((entry) => {
            const file = path.join(folder, entry.name);
            if (entry.isDirectory()) return [entry.name, list(file)];
            const data = fs.readFileSync(file);
            parts.push(data);
            offset += data.length;
            return [entry.name, { size: data.length, offset: String(offset - data.length) }];
          }),
        ),
      });
      const json = Buffer.from(JSON.stringify(list(dir)));
      const padded = Math.ceil(json.length / 4) * 4;
      const head = Buffer.alloc(16 + padded);
      [4, padded + 8, padded + 4, json.length].forEach((n, i) => head.writeUInt32LE(n, i * 4));
      json.copy(head, 16);
      fs.writeFileSync(out, Buffer.concat([head, ...parts]));
    },
  }),
};

const load = Module._load;
Module._load = function (name, ...rest) {
  if (!standIns[name]) return load.call(this, name, ...rest);
  try {
    return load.call(this, name, ...rest);
  } catch (e) {
    if (e.code !== 'MODULE_NOT_FOUND') throw e;
    return standIns[name]();
  }
};
