import { useEffect, useState } from 'react';
import type { Project } from '../../engine/types';
import type { Session } from '../../shared/api';
import { Editor } from './Editor';
import { ProjectsScreen } from './Projects';
import { SignIn } from './SignIn';
import { api } from './lib';

export function App() {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [notice, setNotice] = useState('');
  const [open, setOpen] = useState<{ path: string; project: Project } | null>(null);

  useEffect(() => {
    (async () => {
      const s = await api.auth.current();
      setSession(s);
      // Development shortcut: BSVED_OPEN=/path/to.bsved opens that project directly.
      const { openPath, notice: why } = await api.startup();
      if (why) setNotice(why);
      if (s && openPath) setOpen(await api.projects.open(openPath));
      setReady(true);
    })();
  }, []);

  if (!ready) return <div className="center muted">Starting…</div>;
  if (!session) return <SignIn onSignedIn={setSession} notice={notice} />;
  if (open) return <Editor key={open.path} path={open.path} initial={open.project} onClose={() => setOpen(null)} />;
  return (
    <ProjectsScreen
      session={session}
      onOpen={setOpen}
      onSignOut={async () => {
        await api.auth.logout();
        setSession(null);
      }}
    />
  );
}
