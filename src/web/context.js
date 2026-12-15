'use strict';
// What belongs to the browser call being handled right now (web version only): its session,
// the files the person picked in the browser, and what the browser must do afterwards
// (download a file, print a page, open a link). The back-end code asks Electron for a file
// dialog or a printer; src/web/electron.js answers from here instead.

const { AsyncLocalStorage } = require('node:async_hooks');

const calls = new AsyncLocalStorage();

/** The call being handled, or null outside a browser call (timers, start-up). */
const current = () => calls.getStore() || null;

/** Runs fn as the handling of one browser call. */
function run(session, picks, fn, identity = null) {
  const call = {
    session,
    identity,
    sessionId: session.id,
    picks,
    saveDirs: [],
    effects: { downloads: [], prints: [], opens: [] },
  };
  return calls.run(call, async () => ({ out: await fn(), call }));
}

module.exports = { current, run };
