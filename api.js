// Minimal Supabase client: password auth with refresh, plus PostgREST calls.
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

const SESSION_KEY = 'tc.session';
let session = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
let refreshing = null;

export class SignedOut extends Error {}

export const isSignedIn = () => !!session;

function save(s) {
  session = s;
  if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
  else localStorage.removeItem(SESSION_KEY);
}

async function authToken(grant, body) {
  const r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=${grant}`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(d.error_description || d.msg || d.message || `Sign-in failed (${r.status})`);
    e.status = r.status;
    throw e;
  }
  return {
    access_token: d.access_token,
    refresh_token: d.refresh_token,
    expires_at: d.expires_at ?? Math.floor(Date.now() / 1000) + d.expires_in,
  };
}

export async function signIn(email, password) {
  save(await authToken('password', { email, password }));
}

function refresh() {
  if (!session) return Promise.reject(new SignedOut());
  refreshing ??= authToken('refresh_token', { refresh_token: session.refresh_token })
    .then(save, (e) => {
      // Rejected token → signed out. Network errors keep the session for later.
      if (e.status >= 400 && e.status < 500) { save(null); throw new SignedOut(); }
      throw e;
    })
    .finally(() => (refreshing = null));
  return refreshing;
}

async function accessToken() {
  if (!session) throw new SignedOut();
  if (session.expires_at - 60 < Date.now() / 1000) await refresh();
  return session.access_token;
}

export async function rest(path, opts = {}, retry = true) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    cache: 'no-store', // always fetch the live plan
    ...opts,
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${await accessToken()}`,
      'Content-Type': 'application/json',
      ...opts.headers,
    },
  });
  if (r.status === 401 && retry) { await refresh(); return rest(path, opts, false); }
  if (!r.ok) throw new Error(`Request failed (${r.status})`);
  return r.status === 204 ? null : r.json();
}

export async function signOut() {
  const token = session?.access_token;
  save(null);
  if (token) {
    fetch(`${SUPABASE_URL}/auth/v1/logout`, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}` },
    }).catch(() => {});
  }
}
