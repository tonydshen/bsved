import { useEffect, useState } from 'react';
import type { Project } from '../../engine/types';
import type { ProjectEntry, Session } from '../../shared/api';
import { Version } from './Version';
import { api } from './lib';

export function ProjectsScreen({
  session,
  onOpen,
  onSignOut,
}: {
  session: Session;
  onOpen: (p: { path: string; project: Project }) => void;
  onSignOut: () => void;
}) {
  const [list, setList] = useState<ProjectEntry[]>([]);
  const [title, setTitle] = useState('');
  const [error, setError] = useState('');

  const [folder, setFolder] = useState('');
  const refresh = () => api.projects.list().then(setList);
  useEffect(() => {
    api.projects.folder().then(setFolder);
    refresh();
  }, []);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const r = await api.projects.create(title);
      onOpen({ path: r.path, project: r.project });
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '') : String(err));
    }
  };

  return (
    <div className="screen">
      <header className="topbar">
        <strong>Blue Sky Video Editor</strong>
        <Version />
        <span className="spacer" />
        <span className="muted">{session.name}</span>
        <button onClick={onSignOut}>Sign out</button>
      </header>

      <main className="projects">
        <section className="card">
          <h2>New project</h2>
          <p className="muted">
            The project name is your video's title. A name you used before opens that project.
          </p>
          <form className="row" onSubmit={create}>
            <input
              autoFocus
              placeholder="e.g. Houston Galleria visit"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <button className="primary">Create</button>
          </form>
          {error && <div className="error">{error}</div>}
        </section>

        <section className="card">
          <div className="row between">
            <h2>Your projects</h2>
            <button
              onClick={async () => {
                const r = await api.projects.openDialog();
                if (r) onOpen(r);
              }}
            >
              Open a project file…
            </button>
          </div>
          <p className="muted">
            Folder: <span title={folder}>{folder}</span>{' '}
            <button
              className="ghost"
              onClick={async () => {
                const f = await api.projects.chooseFolder();
                if (f) {
                  setFolder(f);
                  refresh();
                }
              }}
            >
              Change folder…
            </button>
          </p>
          {list.length === 0 && <p className="muted">No projects yet. Create your first one above.</p>}
          <ul className="plist">
            {list.map((p) => (
              <li key={p.path}>
                <button className="plink" onClick={async () => onOpen(await api.projects.open(p.path))}>
                  <span className="ptitle">{p.title}</span>
                  <span className="muted">
                    {p.clipCount} clip{p.clipCount === 1 ? '' : 's'} · {new Date(p.modified).toLocaleDateString()}
                  </span>
                </button>
                <button
                  className="ghost"
                  title="Delete this project (your video files are not touched)"
                  onClick={async () => {
                    if (confirm(`Delete the project "${p.title}"?\n\nYour video and sound files are not deleted.`)) {
                      await api.projects.remove(p.path);
                      refresh();
                    }
                  }}
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
        </section>
      </main>
    </div>
  );
}
