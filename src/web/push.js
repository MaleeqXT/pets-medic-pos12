'use strict';
// Notifications on phones, also while the app is closed (owner, 2026-12-24): the delivery boy hears of
// a new delivery, the person who sent it hears that it was delivered. This is the browsers' own Web Push
// (free, no account): the phone gives an address at its maker's push service, the message is encrypted
// for that phone only (RFC 8291) and signed with this shop's key (VAPID, RFC 8292).
//
// Phones allow it only on an https address (or on this computer), and this computer needs the internet
// at that moment. Nothing waits for it: without internet the entry is saved as always, the message is
// tried again for a while, and the page itself shows the news anyway.
//
// Kept in <data>/push.json, never in the books: the shop's key and the phones.

const fs = require('node:fs');
const crypto = require('node:crypto');

const KEEP_DAYS = 30; // as long as "Remember me"; a phone in use renews itself
const TRY_AGAIN = [30_000, 2 * 60_000, 10 * 60_000];
const PER_PERSON = 6;
// Only the push services of the browsers: the address comes from outside.
const SERVICES = [
  /^fcm\.googleapis\.com$/,
  /\.push\.services\.mozilla\.com$/,
  /\.push\.apple\.com$/,
  /\.notify\.windows\.com$/,
];
const isService = (endpoint) => {
  try {
    const u = new URL(String(endpoint));
    return u.protocol === 'https:' && !u.port && SERVICES.some((s) => s.test(u.hostname));
  } catch {
    return false;
  }
};
const b64 = (x) => Buffer.from(x).toString('base64url');
const bytes = (x) => Buffer.from(String(x || ''), 'base64url');
const hkdf = (key, salt, info, n) => Buffer.from(crypto.hkdfSync('sha256', key, salt, info, n));

/** One message for one phone (RFC 8291, aes128gcm). fixed: only for the test with the RFC's example. */
function encrypt(text, keys, fixed = {}) {
  const phone = bytes(keys.p256dh);
  const own = crypto.createECDH('prime256v1');
  if (fixed.privateKey) own.setPrivateKey(bytes(fixed.privateKey));
  else own.generateKeys();
  const salt = fixed.salt ? bytes(fixed.salt) : crypto.randomBytes(16);
  const secret = hkdf(
    own.computeSecret(phone),
    bytes(keys.auth),
    Buffer.concat([Buffer.from('WebPush: info\0'), phone, own.getPublicKey()]),
    32,
  );
  const cipher = crypto.createCipheriv(
    'aes-128-gcm',
    hkdf(secret, salt, 'Content-Encoding: aes128gcm\0', 16),
    hkdf(secret, salt, 'Content-Encoding: nonce\0', 12),
  );
  const size = Buffer.alloc(5);
  size.writeUInt32BE(4096);
  size[4] = 65;
  return Buffer.concat([
    salt,
    size,
    own.getPublicKey(),
    cipher.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
}

/** site: the address of this app, told to the push service. fetch / tryAgain: for the tests. */
function makePush(file, { site, fetch = globalThis.fetch, tryAgain = TRY_AGAIN } = {}) {
  let saved = { key: null, phones: [] };
  try {
    saved = { ...saved, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch {
    // first time
  }
  const save = () => {
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(saved, null, 1), { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
  };
  if (!saved.key) {
    const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    saved.key = privateKey.export({ format: 'jwk' });
    save();
  }
  const signer = crypto.createPrivateKey({ key: saved.key, format: 'jwk' });
  const publicKey = b64(Buffer.concat([Buffer.from([4]), bytes(saved.key.x), bytes(saved.key.y)]));
  const signature = (endpoint) => {
    const part = (x) => b64(JSON.stringify(x));
    const claim = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({
      aud: new URL(endpoint).origin,
      exp: Math.floor(Date.now() / 1000) + 12 * 3600,
      sub: site || 'https://localhost',
    })}`;
    const sign = crypto.sign('sha256', Buffer.from(claim), {
      key: signer,
      dsaEncoding: 'ieee-p1363',
    });
    return `vapid t=${claim}.${b64(sign)}, k=${publicKey}`;
  };
  const forget = (test) => {
    const left = saved.phones.filter((p) => !test(p));
    if (left.length === saved.phones.length) return;
    saved = { ...saved, phones: left };
    save();
  };

  async function deliver(phone, text, turn = 0) {
    if (!saved.phones.some((p) => p.endpoint === phone.endpoint && p.user === phone.user)) return;
    let status = 0;
    try {
      const r = await fetch(phone.endpoint, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
        headers: {
          Authorization: signature(phone.endpoint),
          'Content-Encoding': 'aes128gcm',
          'Content-Type': 'application/octet-stream',
          TTL: '43200',
          Urgency: 'high',
        },
        body: encrypt(text, phone.keys),
      });
      status = r.status;
    } catch {
      // no internet: tried again below
    }
    if (status === 404 || status === 410) return forget((p) => p.endpoint === phone.endpoint);
    if (status && status !== 429 && status < 500) return;
    if (turn < tryAgain.length)
      setTimeout(() => deliver(phone, text, turn + 1), tryAgain[turn]).unref();
  }

  return {
    publicKey,
    inUse: () => saved.phones.length > 0,
    /** This phone (or browser) belongs to the person signed in on it. */
    add({ user, posKey }, { endpoint, keys } = {}) {
      if (!isService(endpoint) || String(endpoint).length > 2000)
        throw new Error('This browser cannot receive notifications.');
      if (bytes(keys?.p256dh).length !== 65 || bytes(keys?.auth).length !== 16)
        throw new Error('This browser cannot receive notifications.');
      const old = Date.now() - KEEP_DAYS * 86_400_000;
      const others = saved.phones.filter((p) => p.endpoint !== endpoint && p.at > old);
      const mine = others.filter((p) => p.user === user).slice(-(PER_PERSON - 1));
      const phone = {
        user,
        posKey,
        endpoint,
        keys: { p256dh: String(keys.p256dh), auth: String(keys.auth) },
        at: Date.now(),
      };
      saved = { ...saved, phones: [...others.filter((p) => p.user !== user), ...mine, phone] };
      save();
    },
    remove: (user, endpoint) => forget((p) => p.user === user && p.endpoint === endpoint),
    /** The account was changed or deleted: its phones ask again when the app is next opened. */
    forgetAccount: (posKey) => forget((p) => posKey && p.posKey === posKey),
    /** to: { user } (POS users row) or { posKey }. Never throws and is not waited for. */
    send(to, message) {
      const old = Date.now() - KEEP_DAYS * 86_400_000;
      const text = JSON.stringify(message);
      return Promise.all(
        saved.phones
          .filter((p) => p.at > old)
          .filter((p) => (to.posKey ? p.posKey === to.posKey : to.user && p.user === to.user))
          .map((p) => deliver(p, text).catch(() => {})),
      );
    },
  };
}

module.exports = { makePush, encrypt, isService };
