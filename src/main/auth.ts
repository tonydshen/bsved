/**
 * Sign-in. bsved is for registered users only (and a paid plan later), so the
 * real check is the server's. The server half is not built yet: until it is,
 * a development build accepts any email and password and says so on screen.
 */
import { app } from 'electron';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Session } from '../shared/api';

export const AUTH_URL = 'https://datacommlab.com/scripts/bsved_api.php';

const sessionFile = () => join(app.getPath('userData'), 'session.json');
const devAuth = () => !app.isPackaged || process.env.BSVED_DEV_AUTH === '1';

export function currentSession(): Session | null {
  try {
    return existsSync(sessionFile()) ? (JSON.parse(readFileSync(sessionFile(), 'utf8')) as Session) : null;
  } catch {
    return null;
  }
}

export async function login(email: string, password: string): Promise<{ ok: true; session: Session } | { ok: false; error: string }> {
  email = email.trim();
  if (!email || !password) return { ok: false, error: 'Enter your email and password.' };

  if (devAuth()) {
    const session: Session = { email, name: email.split('@')[0], dev: true };
    writeFileSync(sessionFile(), JSON.stringify(session));
    return { ok: true, session };
  }

  try {
    const form = new URLSearchParams({ action: 'login', email, password });
    const res = await fetch(AUTH_URL, { method: 'POST', body: form });
    const data = (await res.json()) as { ok: boolean; error?: string; name?: string };
    if (!data.ok) return { ok: false, error: data.error ?? 'Sign-in failed.' };
    const session: Session = { email, name: data.name ?? email, dev: false };
    writeFileSync(sessionFile(), JSON.stringify(session));
    return { ok: true, session };
  } catch {
    return { ok: false, error: "Can't reach datacommlab.com. Check your internet connection and try again." };
  }
}

export function logout(): void {
  rmSync(sessionFile(), { force: true });
}
