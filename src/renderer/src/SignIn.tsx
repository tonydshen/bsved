import { useState } from 'react';
import type { Session } from '../../shared/api';
import { api } from './lib';

export function SignIn({ onSignedIn, notice = '' }: { onSignedIn: (s: Session) => void; notice?: string }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [f, setF] = useState({ firstName: '', middleName: '', lastName: '', suffix: '', email: '', phone: '', password: '', again: '' });
  const [error, setError] = useState(notice);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const registering = mode === 'register';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (registering) {
      if (f.password.length < 8) return setError('Your password needs at least 8 characters.');
      if (f.password !== f.again) return setError('The two passwords are not the same.');
    }
    setBusy(true);
    const r = registering
      ? await api.auth.register({ firstName: f.firstName, middleName: f.middleName, lastName: f.lastName, suffix: f.suffix, email: f.email, phone: f.phone, password: f.password })
      : await api.auth.login(f.email, f.password);
    setBusy(false);
    if (r.ok) onSignedIn(r.session);
    else setError(r.error);
  };

  return (
    <div className="center">
      <form className="card signin" onSubmit={submit}>
        <h1>Blue Sky Video Editor</h1>
        <p className="muted">
          {registering
            ? 'Create your account. You only do this once.'
            : 'Make longer videos on your own computer, with your own clips and music. Sign in to start.'}
        </p>

        {registering && (
          <>
            <label>First name</label>
            <input type="text" autoFocus required value={f.firstName} onChange={set('firstName')} autoComplete="given-name" />
            <label>Middle name <span className="muted small">(optional)</span></label>
            <input type="text" value={f.middleName} onChange={set('middleName')} autoComplete="additional-name" />
            <div className="namerow">
              <div>
                <label>Last name</label>
                <input type="text" required value={f.lastName} onChange={set('lastName')} autoComplete="family-name" />
              </div>
              <div className="narrow">
                <label>Suffix <span className="muted small">(optional)</span></label>
                <input type="text" list="name-suffixes" maxLength={20} placeholder="Jr." value={f.suffix} onChange={set('suffix')} autoComplete="honorific-suffix" />
                <datalist id="name-suffixes">
                  {['Sr.', 'Jr.', 'I', 'II', 'III', 'IV', 'V'].map((x) => <option key={x} value={x} />)}
                </datalist>
              </div>
            </div>
            <p className="muted small">Middle name and suffix help tell apart customers who share a common name.</p>
          </>
        )}
        <label>Email</label>
        <input type="email" autoFocus={!registering} required value={f.email} onChange={set('email')} autoComplete="username" />
        {registering && (
          <>
            <label>Phone</label>
            <input type="tel" required value={f.phone} onChange={set('phone')} autoComplete="tel" />
          </>
        )}
        <label>Password</label>
        <input type="password" required value={f.password} onChange={set('password')} autoComplete={registering ? 'new-password' : 'current-password'} />
        {registering && (
          <>
            <label>Password again</label>
            <input type="password" required value={f.again} onChange={set('again')} autoComplete="new-password" />
          </>
        )}

        {error && <div className="error">{error}</div>}
        <button className="primary" disabled={busy}>
          {busy ? 'Please wait…' : registering ? 'Register' : 'Sign in'}
        </button>

        <p className="muted small">
          {registering ? 'Already registered? ' : 'Not registered yet? '}
          <a
            href="#"
            onClick={(e) => {
              e.preventDefault();
              setError('');
              setMode(registering ? 'login' : 'register');
            }}
          >
            {registering ? 'Sign in' : 'Create an account'}
          </a>
        </p>
      </form>
    </div>
  );
}
