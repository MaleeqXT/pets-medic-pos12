'use strict';

const origin = new URL(process.env.POS_LARAVEL_URL || 'http://127.0.0.1:8000');
if (!['http:', 'https:'].includes(origin.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)) {
  throw new Error('POS_LARAVEL_URL must point to the Laravel service on this computer.');
}
const sessionCookieName = process.env.POS_SESSION_COOKIE || 'pets_medic_laravel_session';

function loginUrl(host, practice, relogin = false) {
  const url = new URL('/login', origin);
  url.hostname = new URL(`http://${host}`).hostname;
  url.searchParams.set('desk', practice ? 'practice' : 'live');
  if (relogin) url.searchParams.set('relogin', '1');
  return url.href;
}

async function readIdentity(cookies) {
  const session = cookies[sessionCookieName];
  if (!session) return null;
  const headers = { Accept: 'application/json', Cookie: `${sessionCookieName}=${session}` };
  try {
    const response = await fetch(new URL('/pos/session', origin), {
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    const { posUserId, csrfToken } = await response.json();
    return Number.isSafeInteger(posUserId) && posUserId > 0 && typeof csrfToken === 'string'
      ? { posUserId, csrfToken, headers }
      : null;
  } catch {
    return null;
  }
}

async function signOut(identity) {
  try {
    const response = await fetch(new URL('/logout', origin), {
      method: 'POST',
      headers: { ...identity.headers, 'X-CSRF-TOKEN': identity.csrfToken },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    return response.ok || response.status === 401;
  } catch {
    return false;
  }
}

module.exports = { loginUrl, readIdentity, signOut };
