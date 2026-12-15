// The MySQL copy of the books: when Laravel is told, and what happens while it is off. Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { openDatabase } = require('../src/db/connection');
const { startBooksMySql } = require('../src/db/books-mysql');

test('every change is sent once; the first copy is full; a refused one is tried again', async () => {
  const calls = [];
  let status = 500;
  const laravel = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      calls.push({ url: req.url, auth: req.headers.authorization, ...JSON.parse(body) });
      res.writeHead(status).end('{}');
    });
  });
  await new Promise((r) => laravel.listen(0, '127.0.0.1', r));
  const db = openDatabase(':memory:');
  assert.equal(startBooksMySql(db, {}), null);
  const copy = startBooksMySql(
    db,
    { laravelUrl: `http://127.0.0.1:${laravel.address().port}`, laravelToken: 'key' },
    { practice: 'books.sqlite', every: 1e6 },
  );
  try {
    assert.equal(await copy.flush(), false);
    status = 200;
    assert.equal(await copy.flush(), true);
    assert.equal(await copy.flush(), true); // nothing changed: nothing sent
    db.prepare("INSERT INTO settings (key, value) VALUES ('x', '1')").run();
    assert.equal(await copy.flush(), true);
    assert.deepEqual(
      calls.map((c) => c.full),
      [true, true, false],
    );
    assert.deepEqual(calls[0], {
      url: '/api/books/sync',
      auth: 'Bearer key',
      full: true,
      practice: 'books.sqlite',
    });
  } finally {
    copy.stop();
    laravel.close();
    db.close();
  }
});
