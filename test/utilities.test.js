// The small utility classes (styles/utilities.css) that replaced repeated inline styles:
// every class the screens use exists, documents carry the same rules, and no tag got two
// class attributes (the browser would ignore the second).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const R = path.join(__dirname, '..', 'src', 'renderer');
const rules = (css) =>
  [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/\.(u-[\w-]+)\s*\{\s*([^}]*)\}/g)]
    .map((m) => `${m[1]}{${m[2].replace(/\s+/g, '')}}`)
    .sort();

test('utility classes: defined, the same in documents, one class attribute per tag', () => {
  const css = fs.readFileSync(path.join(R, 'styles', 'utilities.css'), 'utf8');
  const sheet = rules(css);
  assert.ok(sheet.length >= 15);
  for (const r of sheet) assert.match(r, /!important/, r);

  const docs = fs.readFileSync(path.join(R, 'documents.js'), 'utf8');
  const block = docs.match(/const DOC_UTILITIES = `([\s\S]*?)`;/);
  assert.ok(block, 'documents.js has DOC_UTILITIES');
  assert.deepEqual(rules(block[1]), sheet, 'documents carry the same utility rules');

  const html = fs.readFileSync(path.join(R, 'index.html'), 'utf8');
  assert.match(html, /href="styles\/utilities\.css"/);

  const defined = new Set(sheet.map((r) => r.split('{')[0]));
  for (const f of fs.readdirSync(R).filter((x) => x.endsWith('.js'))) {
    const t = fs.readFileSync(path.join(R, f), 'utf8');
    for (const m of t.matchAll(/\bu-[a-z0-9-]+\b/g))
      assert.ok(defined.has(m[0]), `${f}: ${m[0]} is not in utilities.css`);
    const twice = t.match(/<[a-z0-9]+[^<>`]* class="[^"$]*"[^<>`]* class="/);
    assert.equal(twice, null, `${f}: a tag with two class attributes: ${twice && twice[0]}`);
  }
});
