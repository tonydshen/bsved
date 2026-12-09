import { useState } from 'react';
import type { Session } from '../../shared/api';
import { api } from './lib';

export function SignIn({ onSignedIn }: { onSignedIn: (s: Session) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const r = await api.auth.login(email, password);
    setBusy(false);
    if (r.ok) onSignedIn(r.session);
    else setError(r.error);
  };

  return (
    <div className="center">
      <form className="card signin" onSubmit={submit}>
        <h1>Blue Sky Video Editor</h1>
        <p className="muted">Make longer videos on your own computer, with your own clips and music. Sign in to start.</p>

        <label>Email</label>
        <input type="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" />
        <label>Password</label>
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />

        {error && <div className="error">{error}</div>}
        <button className="primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>

        <p className="muted small">
          Not registered yet? Registration is required to use the editor.{' '}
          <a href="https://datacommlab.com" target="_blank" rel="noreferrer">datacommlab.com</a>
        </p>
        <p className="dev-note">
          Development build: the sign-in server is not built yet, so any email and password is accepted.
        </p>
      </form>
    </div>
  );
}
