'use strict';
const { makeSignInCache } = require('./signin-cache');

const origin = new URL(process.env.POS_LARAVEL_URL || 'http://127.0.0.1:8000');
if (
  !['http:', 'https:'].includes(origin.protocol) ||
  !['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)
) {
  throw new Error('POS_LARAVEL_URL must point to the Laravel service on this computer.');
}
const sessionCookieName = process.env.POS_SESSION_COOKIE || 'pets_medic_laravel_session';

// publicOrigin: the https address on the internet (head office); Laravel is then on the same host.
function loginUrl(host, practice, relogin = false, publicOrigin = null) {
  const url = new URL('/login', publicOrigin || origin);
  if (!publicOrigin) url.hostname = new URL(`http://${host}`).hostname;
  url.searchParams.set('desk', practice ? 'practice' : 'live');
  if (relogin) url.searchParams.set('relogin', '1');
  return url.href;
}

// Who the browser with this Laravel session belongs to: the identity, null when Laravel says it is
// not signed in, undefined when Laravel gives no answer (signin-cache.js then keeps the last one).
async function askLaravel(session) {
  const headers = { Accept: 'application/json', Cookie: `${sessionCookieName}=${session}` };
  try {
    const response = await fetch(new URL('/pos/session', origin), {
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) return response.status >= 500 ? undefined : null;
    const {
      posUserId,
      posKey,
      name,
      username,
      role,
      permissions,
      branches,
      business,
      viewOnly,
      csrfToken,
    } = await response.json();
    const linked = Number.isSafeInteger(posUserId) && posUserId > 0;
    return (linked || posKey) && typeof csrfToken === 'string'
      ? {
          posUserId: linked ? posUserId : null,
          posKey,
          name,
          username,
          role,
          permissions,
          branches,
          business,
          viewOnly,
          csrfToken,
          headers,
        }
      : null;
  } catch {
    return undefined;
  }
}
const signedIn = makeSignInCache(askLaravel);
setInterval(signedIn.tidy, 10 * 60 * 1000).unref();

async function readIdentity(cookies) {
  const session = cookies[sessionCookieName];
  return session ? signedIn.read(session) : null;
}

// User management, as the person signed in. Laravel decides what they may do.
async function request(identity, method, path, body) {
  const access = !path.startsWith('/pos/whatsapp/');
  let response;
  try {
    response = await fetch(new URL(path, origin), {
      method,
      headers: {
        ...identity.headers,
        'Content-Type': 'application/json',
        'X-CSRF-TOKEN': identity.csrfToken,
      },
      body: method === 'GET' ? undefined : JSON.stringify(body || {}),
      redirect: 'error',
      signal: AbortSignal.timeout(access ? 10000 : 30000), // Meta can be slow
    });
  } catch {
    throw new Error('The sign-in service did not answer. Try again.');
  } finally {
    if (method !== 'GET' && access) signedIn.forget(); // a role, an account or a password changed: ask again
  }
  const data = await response.json().catch(() => null);
  if (response.ok && data) return data;
  if (response.status === 401 || response.status === 419)
    throw new Error('Your sign-in has ended. Sign in again.');
  if (response.status === 404 && access) throw new Error('That user or role no longer exists.');
  if (response.status === 429) throw new Error('Too many attempts. Wait a minute and try again.');
  if ([403, 422].includes(response.status) && data?.message) throw new Error(data.message);
  throw new Error('The sign-in service could not do this. Try again.');
}

async function signOut(identity) {
  try {
    const response = await fetch(new URL('/logout', origin), {
      method: 'POST',
      headers: { ...identity.headers, 'X-CSRF-TOKEN': identity.csrfToken },
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    signedIn.forget();
    return response.ok || response.status === 401;
  } catch {
    return false;
  }
}

module.exports = { loginUrl, readIdentity, request, signOut };
