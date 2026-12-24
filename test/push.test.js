// Notifications on phones (src/web/push.js): the encryption against the example of RFC 8291, and who
// hears of a delivery. No message leaves this computer: the push service is a stand-in.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { makePush, encrypt, isService } = require('../src/web/push');

const PHONE = {
  p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
};
const at = (n) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${n}`, keys: PHONE });
const later = (ms) => new Promise((r) => setTimeout(r, ms));

test('the message is encrypted as in the example of RFC 8291', () => {
  const body = encrypt('When I grow up, I want to be a watermelon', PHONE, {
    privateKey: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
    salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  });
  assert.equal(
    body.toString('base64url'),
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
  );
});

test('only the push services of the browsers are ever contacted', () => {
  for (const ok of [
    'https://fcm.googleapis.com/fcm/send/x',
    'https://updates.push.services.mozilla.com/wpush/v2/x',
    'https://web.push.apple.com/x',
    'https://wns2-db5p.notify.windows.com/w/?token=x',
  ])
    assert.ok(isService(ok), ok);
  for (const no of [
    'http://fcm.googleapis.com/x',
    'https://127.0.0.1/x',
    'https://fcm.googleapis.com.evil.com/x',
    'https://fcm.googleapis.com:8443/x',
    'https://evil.com/?fcm.googleapis.com',
    '',
  ])
    assert.equal(isService(no), false, no);
});

test('each person gets their own, signed; a dead phone is dropped; no internet is tried again', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-push-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'push.json');
  const calls = [];
  let answer = () => ({ status: 201 });
  const fetch = async (url, o) => {
    calls.push({ url, ...o });
    return answer(url);
  };
  const make = () => makePush(file, { site: 'https://pos.example.com', fetch, tryAgain: [20, 20] });
  const push = make();
  push.add({ user: 5, posKey: 'rider' }, at('a'));
  push.add({ user: 5, posKey: 'rider' }, at('a')); // the app was opened again
  push.add({ user: 5, posKey: 'rider' }, at('b')); // his second phone
  push.add({ user: 9, posKey: 'cashier' }, at('c'));
  assert.throws(() => push.add({ user: 5 }, { endpoint: 'https://evil.com/x', keys: PHONE }));

  await push.send({ posKey: 'rider' }, { title: 'New delivery' });
  assert.deepEqual(calls.map((c) => c.url.at(-1)).sort(), ['a', 'b']);
  await push.send({ user: 9 }, { title: 'Delivered' });
  assert.equal(calls.at(-1).url.at(-1), 'c');
  await push.send({}, { title: 'nobody' });
  await push.send({ user: null }, { title: 'nobody' });
  assert.equal(calls.length, 3);

  // the signature is good for that service, with the key the phone was given
  const [, jwt, key] = calls[0].headers.Authorization.match(/^vapid t=(.+), k=(.+)$/);
  assert.equal(key, make().publicKey, 'the key stays the same after a restart');
  const [head, claim, sign] = jwt.split('.');
  const raw = Buffer.from(key, 'base64url');
  const verify = crypto.createPublicKey({
    format: 'jwk',
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: raw.subarray(1, 33).toString('base64url'),
      y: raw.subarray(33).toString('base64url'),
    },
  });
  assert.ok(
    crypto.verify(
      'sha256',
      Buffer.from(`${head}.${claim}`),
      { key: verify, dsaEncoding: 'ieee-p1363' },
      Buffer.from(sign, 'base64url'),
    ),
  );
  assert.equal(JSON.parse(Buffer.from(claim, 'base64url')).aud, 'https://fcm.googleapis.com');

  // no internet: sent when it is back, once
  calls.length = 0;
  let online = false;
  answer = () => {
    if (!online) throw new Error('offline');
    return { status: 201 };
  };
  await push.send({ user: 9 }, { title: 'x' });
  online = true;
  await later(120);
  assert.equal(calls.length, 2);

  // the phone is gone: never tried again
  answer = () => ({ status: 410 });
  await push.send({ user: 9 }, { title: 'x' });
  calls.length = 0;
  await push.send({ user: 9 }, { title: 'x' });
  assert.equal(calls.length, 0);

  // signed out on one phone; the account changed
  answer = () => ({ status: 201 });
  push.remove(5, at('a').endpoint);
  await push.send({ posKey: 'rider' }, { title: 'x' });
  assert.deepEqual(
    calls.map((c) => c.url.at(-1)),
    ['b'],
  );
  push.forgetAccount('rider');
  await push.send({ posKey: 'rider' }, { title: 'x' });
  assert.equal(calls.length, 1);
  // a phone handed to somebody else belongs to the last one who signed in
  push.add({ user: 5, posKey: 'rider' }, at('z'));
  push.add({ user: 9, posKey: 'cashier' }, at('z'));
  await push.send({ posKey: 'rider' }, { title: 'x' });
  assert.equal(calls.length, 1);
});
