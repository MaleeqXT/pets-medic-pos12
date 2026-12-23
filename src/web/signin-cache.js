'use strict';
// Remembers for a moment who is signed in (owner, 2026-12-23: "make the whole POS fast").
//
// Laravel says who a browser belongs to. It needs 50 to 100 ms for that and answers one question at
// a time, so every click waited for it, and waited longer while Laravel copied the books to MySQL.
// Now the last answer is used and Laravel is asked again in the background:
//   up to `fresh` ms old   used as it is
//   up to `keep` ms old    used, and asked again meanwhile: the new answer counts from the next click
//   older                  the click waits for Laravel
//   Laravel gives no answer (busy, restarting): the last answer counts for up to `busy` ms
// A changed role, a switched-off or deleted account, a new password and a sign-out still count at
// once: laravel-auth.js calls forget() after every one of them.

/** ask(key) → the identity, null = Laravel says "not signed in", undefined = no answer. */
function makeSignInCache(ask, { fresh = 10000, keep = 60000, busy = 300000, now = Date.now } = {}) {
  const known = new Map(); // key → { identity, at }
  const asking = new Map(); // key → the question on its way (asked once, however many wait for it)
  let round = 0; // moves on forget(): an answer asked for before that is not remembered

  function question(key) {
    const waiting = asking.get(key);
    if (waiting) return waiting;
    const mine = round;
    const answer = ask(key)
      .catch(() => undefined)
      .then((identity) => {
        if (asking.get(key) === answer) asking.delete(key);
        if (mine !== round) return question(key);
        const last = known.get(key);
        if (identity) known.set(key, { identity, at: now() });
        else if (identity === undefined && last && now() - last.at < busy) return last.identity;
        else known.delete(key);
        return identity || null;
      });
    asking.set(key, answer);
    return answer;
  }

  return {
    async read(key) {
      const last = known.get(key);
      const age = last ? now() - last.at : Infinity;
      if (age < fresh) return last.identity;
      const answer = question(key);
      return age < keep ? last.identity : answer;
    },
    /** One browser, or everybody (a role or an account was changed). */
    forget(key) {
      round++;
      asking.clear();
      if (key === undefined) known.clear();
      else known.delete(key);
    },
    /** Browsers that never came back. */
    tidy() {
      for (const [key, last] of known) if (now() - last.at >= busy) known.delete(key);
    },
  };
}

module.exports = { makeSignInCache };
