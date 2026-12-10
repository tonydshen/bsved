import { useEffect, useState } from 'react';
import { api } from './lib';

/** Small "v0.1.1" label, so it's easy to tell which build is installed. */
export function Version() {
  const [v, setV] = useState('');
  useEffect(() => {
    api.startup().then((s) => setV(s.version));
  }, []);
  return v ? <span className="muted small version">v{v}</span> : null;
}
