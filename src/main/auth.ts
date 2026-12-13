/**
 * Sign-in and registration against datacommlab.com (backend/bsved_api.php, app code 1003).
 * bsved is for registered users only. The app keeps a random session token (never the password).
 * Offline use: a saved session keeps working without the internet; it's re-checked whenever the
 * server can be reached, and only a definite "expired/invalid" answer signs the user out.
 */
import { app } from 'electron';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RegisterInfo, Session } from '../shared/api';

export const AUTH_URL = process.env.BSVED_AUTH_URL ?? 'https://datacommlab.com/scripts/bsved_api.php';

type Result = { ok: true; session: Session } | { ok: false; error: string };
interface Reply { ok: boolean; error?: string; token?: string; name?: string; email?: string }

const sessionFile = () => join(app.getPath('userData'), 'session.json');
/** Test/dev only: accept any login without a server. Never on unless BSVED_DEV_AUTH=1. */
const devAuth = () => process.env.BSVED_DEV_AUTH === '1';

function readSession(): Session | null {
  try {
    return existsSync(sessionFile()) ? (JSON.parse(readFileSync(sessionFile(), 'utf8')) as Session) : null;
  } catch {
    return null;
  }
}

async function post(fields: Record<string, string>): Promise<{ status: number; data: Reply } | null> {
  try {
    const res = await fetch(AUTH_URL, { method: 'POST', body: new URLSearchParams(fields), signal: AbortSignal.timeout(15000) });
    const text = await res.text();
    try {
      return { status: res.status, data: JSON.parse(text) as Reply };
    } catch {
      // The server answered, but not with our API (wrong address, maintenance page, ...)
      return { status: res.status, data: { ok: false, error: `The sign-in server gave an unexpected answer (HTTP ${res.status}). Please try again later.` } };
    }
  } catch {
    return null; // offline, DNS, or timeout
  }
}

function saved(r: Reply, fallbackEmail: string): Result {
  if (!r.token) return { ok: false, error: 'The server sent an unexpected reply. Please try again.' };
  const session: Session = { email: r.email ?? fallbackEmail, name: r.name ?? fallbackEmail, dev: false, token: r.token };
  writeFileSync(sessionFile(), JSON.stringify(session));
  return { ok: true, session };
}

const OFFLINE = "Can't reach datacommlab.com. Check your internet connection and try again.";

/** Why the saved sign-in was dropped when the server answered "not subscribed", shown once on the sign-in page. */
let notice: string | null = null;
export function takeNotice(): string | null {
  const n = notice;
  notice = null;
  return n;
}

export async function currentSession(): Promise<Session | null> {
  const s = readSession();
  if (!s) return null;
  if (s.dev) return devAuth() ? s : null; // a dev session never counts in a real build
  if (!s.token) return null;
  const r = await post({ action: 'session', token: s.token });
  if (r && r.status === 401) {
    logout();
    return null;
  }
  if (r && r.status === 403) {
    // Subscription unsubscribed or suspended: sign out, and say why.
    notice = r.data.error ?? 'Your subscription is not active.';
    logout();
    return null;
  }
  return s;
}

export async function login(email: string, password: string): Promise<Result> {
  email = email.trim();
  if (!email || !password) return { ok: false, error: 'Enter your email and password.' };
  if (devAuth()) {
    const session: Session = { email, name: email.split('@')[0], dev: true };
    writeFileSync(sessionFile(), JSON.stringify(session));
    return { ok: true, session };
  }
  const r = await post({ action: 'login', email, password });
  if (!r) return { ok: false, error: OFFLINE };
  return r.data.ok ? saved(r.data, email) : { ok: false, error: r.data.error ?? 'Sign-in failed.' };
}

export async function register(info: RegisterInfo): Promise<Result> {
  if (devAuth()) return login(info.email, info.password);
  const r = await post({
    action: 'register',
    first_name: info.firstName,
    middle_name: info.middleName,
    last_name: info.lastName,
    suffix: info.suffix,
    email: info.email.trim(),
    phone: info.phone,
    password: info.password,
  });
  if (!r) return { ok: false, error: OFFLINE };
  return r.data.ok ? saved(r.data, info.email) : { ok: false, error: r.data.error ?? 'Registration failed.' };
}

export async function logout(): Promise<void> {
  const s = readSession();
  rmSync(sessionFile(), { force: true });
  if (s?.token) await post({ action: 'logout', token: s.token });
}
