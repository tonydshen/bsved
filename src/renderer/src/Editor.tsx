import { useCallback, useEffect, useRef, useState } from 'react';
import { MAX_TRANSITION_SEC, MIN_TRANSITION_SEC, type Clip, type Position, type Project, type TransitionKey } from '../../engine/types';
import type { Quality } from '../../shared/api';
import { SoundBar } from './SoundBar';
import { VideoBar } from './VideoBar';
import { Version } from './Version';
import { api, baseName, fileUrl, fmtTime, renderKey } from './lib';

export interface Meta {
  status: 'loading' | 'ok' | 'missing';
  durationSec?: number;
  hasAudio?: boolean;
  thumb?: string;
  error?: string;
}

type SettingsTab = 'Cover' | 'Ending' | 'Description';
type Job = { kind: 'preview' | 'export'; fraction: number; startedAt: number } | null;

/** "0:42 so far · about 1:10 left". The estimate waits until there's enough progress to mean something. */
function timeLeft(job: NonNullable<Job>): string {
  const elapsed = (Date.now() - job.startedAt) / 1000;
  const so = `${fmtTime(elapsed)} so far`;
  if (job.fraction < 0.03 || elapsed < 3) return so;
  const left = (elapsed * (1 - job.fraction)) / job.fraction;
  return `${so} · about ${fmtTime(Math.max(1, left))} left`;
}

export function Editor({ path, initial, onClose }: { path: string; initial: Project; onClose: () => void }) {
  const [project, setProject] = useState<Project>(initial);
  const [meta, setMeta] = useState<Record<string, Meta>>({});
  const [selected, setSelected] = useState<number | null>(null);
  const [tab, setTab] = useState<SettingsTab>('Cover');
  const [saved, setSaved] = useState<'saved' | 'saving'>('saved');
  const [preview, setPreview] = useState<{ file: string; key: string; durationSec: number } | null>(null);
  const [job, setJob] = useState<Job>(null);
  const [message, setMessage] = useState<{ kind: 'error' | 'info'; text: string; file?: string } | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const asked = useRef(new Set<string>());
  const first = useRef(true);

  const edit = useCallback((fn: (p: Project) => Project) => setProject(fn), []);

  // --- Autosave: the project file is small, so save a moment after every change. ---
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setSaved('saving');
    const t = setTimeout(() => api.projects.save(path, project).then(() => setSaved('saved')), 500);
    return () => clearTimeout(t);
  }, [project, path]);

  // --- Look up each file once: length, whether it has sound, and a still. ---
  const paths = [...project.clips.map((c) => c.path), project.audio.music?.path, project.audio.voice?.path].filter(Boolean) as string[];
  useEffect(() => {
    for (const p of paths) {
      if (asked.current.has(p)) continue;
      asked.current.add(p);
      setMeta((m) => ({ ...m, [p]: { status: 'loading' } }));
      (async () => {
        const r = await api.media.probe(p);
        if (!r.ok) return setMeta((m) => ({ ...m, [p]: { status: 'missing', error: r.error } }));
        setMeta((m) => ({ ...m, [p]: { status: 'ok', durationSec: r.info.durationSec, hasAudio: r.info.hasAudio } }));
        if (r.info.hasVideo) {
          const thumb = await api.media.thumbnail(p);
          if (thumb) setMeta((m) => ({ ...m, [p]: { ...m[p], thumb } }));
        }
      })();
    }
  }, [paths.join('|')]);

  // Re-draw twice a second while a job runs so the elapsed time and time left keep moving.
  const [, setTick] = useState(0);
  const running = !!job;
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setTick((n) => n + 1), 500);
    return () => clearInterval(id);
  }, [running]);

  // --- Progress of a preview or export. ---
  useEffect(() => api.render.onProgress((fraction) => setJob((j) => (j ? { ...j, fraction } : j))), []);

  const missing = paths.filter((p) => meta[p]?.status === 'missing');
  const total = project.clips.reduce((s, c) => s + (meta[c.path]?.durationSec ?? 0), 0);
  const blocker =
    project.clips.length === 0 ? 'Add at least one video first.'
    : missing.length > 0 ? `Some files can't be found: ${missing.map(baseName).join(', ')}. Remove them or move them back.`
    : null;
  // A transition has to be shorter than half of every clip (and card) it touches.
  const shortest = Math.min(
    ...project.clips.map((c) => meta[c.path]?.durationSec ?? Infinity),
    ...(project.cover.enabled ? [project.cover.durationSec] : []),
    ...(project.ending.enabled ? [project.ending.durationSec] : []),
  );
  const maxTransition = Math.max(MIN_TRANSITION_SEC, Math.min(MAX_TRANSITION_SEC, Math.floor((shortest / 2) * 10) / 10));
  const transitionSec = Math.min(project.transitionSec, maxTransition);
  const gaps = Math.max(0, project.clips.length - 1 + (project.cover.enabled ? 1 : 0) + (project.ending.enabled ? 1 : 0));
  const finalLength = total + (project.cover.enabled ? project.cover.durationSec : 0) + (project.ending.enabled ? project.ending.durationSec : 0) - gaps * transitionSec;
  const current = renderKey(project);
  const stale = !!preview && preview.key !== current;

  // --- Clip editing. ---
  const updateClip = (i: number, patch: Partial<Clip>) =>
    edit((p) => ({ ...p, clips: p.clips.map((c, k) => (k === i ? { ...c, ...patch } : c)) }));

  const addVideos = async () => {
    const files = await api.pick.videos();
    if (files.length === 0) return;
    edit((p) => ({
      ...p,
      clips: [...p.clips, ...files.map((f): Clip => ({ path: f, text: '', position: 'bottom' }))],
    }));
  };

  const moveClip = (from: number, to: number) => {
    edit((p) => {
      const clips = [...p.clips];
      const [m] = clips.splice(from, 1);
      clips.splice(to, 0, m);
      return { ...p, clips };
    });
    setSelected(to);
  };

  const removeClip = (i: number) => {
    edit((p) => ({ ...p, clips: p.clips.filter((_, k) => k !== i) }));
    setSelected(null);
  };

  const pickSound = async (kind: 'music' | 'voice') => {
    const file = await api.pick.audio();
    if (!file) return;
    edit((p) => ({
      ...p,
      audio: {
        ...p.audio,
        ...(kind === 'music'
          ? { music: { path: file, volume: 0.6, fadeInSec: 1.5, fadeOutSec: 2.5 } }
          // Spoken words: English until the language is detected or chosen.
          : { voice: { path: file, volume: 1, language: 'en' } }),
      },
    }));
  };

  // --- Preview and export. ---
  const makePreview = async () => {
    setMessage(null);
    setJob({ kind: 'preview', fraction: 0, startedAt: Date.now() });
    const key = current;
    const r = await api.render.preview(project);
    setJob(null);
    if (r.ok) setPreview({ file: r.file, key, durationSec: r.durationSec });
    else setMessage({ kind: 'error', text: r.error });
  };

  const doExport = async (quality: Quality) => {
    setExportOpen(false);
    setMessage(null);
    setJob({ kind: 'export', fraction: 0, startedAt: Date.now() });
    const r = await api.render.export(project, quality);
    setJob(null);
    if (r.ok) setMessage({ kind: 'info', text: 'Your video is finished.', file: r.file });
    else if (!r.cancelled) setMessage({ kind: 'error', text: r.error });
  };

  const sel = selected !== null ? project.clips[selected] : null;

  return (
    <div className="screen editor">
      <header className="topbar">
        <button onClick={onClose}>← Projects</button>
        <strong className="ptitle-main" title="The project name is your video's title">{project.title}</strong>
        <span className="muted small">{saved === 'saving' ? 'Saving…' : 'Saved'}</span>
        <span className="spacer" />
        <Version />
        <span className="muted small">
          {project.clips.length} clip{project.clips.length === 1 ? '' : 's'} · about {fmtTime(finalLength)}
        </span>
        <button onClick={makePreview} disabled={!!job || !!blocker} title={blocker ?? 'Make a quick, small version to check your edit'}>
          {preview ? 'Update preview' : 'Make preview'}
        </button>
        <button className="primary" onClick={() => setExportOpen(true)} disabled={!!job || !!blocker} title={blocker ?? undefined}>
          Make video…
        </button>
        <button disabled title="Publishing to datacommlab.com arrives in a later update. You can share the finished file any way you like.">
          Publish (soon)
        </button>
      </header>

      {job && (
        <div className="jobbar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(job.fraction * 100)}>
          <div className={`jobfill${job.fraction < 0.005 ? ' waiting' : ''}`} style={job.fraction < 0.005 ? undefined : { width: `${job.fraction * 100}%` }} />
          <span className="jobtext">
            <strong>{job.kind === 'preview' ? 'Making the preview' : 'Making your video'}</strong>
            {job.fraction < 0.005 ? ' · getting started…' : ` · ${Math.floor(job.fraction * 100)}%`}
            <span className="muted"> · {timeLeft(job)}</span>
          </span>
          <button onClick={() => api.render.cancel()}>Cancel</button>
        </div>
      )}
      {message && (
        <div className={`msg ${message.kind}`}>
          <span className="msgtext">{message.text}</span>
          {message.file && <button onClick={() => api.reveal(message.file!)}>Show in folder</button>}
          <button className="ghost" onClick={() => setMessage(null)}>✕</button>
        </div>
      )}

      <div className="upper">
        <section className="panel previewpane">
          {preview ? (
            <>
              <video key={preview.file} src={fileUrl(preview.file)} controls />
              {stale && <div className="stale">Your edit has changed since this preview. Click “Update preview”.</div>}
            </>
          ) : (
            <div className="nopreview">
              <p>No preview yet.</p>
              <p className="muted">Add videos below, then click “Make preview” to watch a quick, small version of your edit.</p>
            </div>
          )}
        </section>

        <section className="panel settings">
          <div className="tabs">
            {(['Cover', 'Ending', 'Description'] as SettingsTab[]).map((t) => (
              <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t}</button>
            ))}
          </div>
          {tab === 'Cover' && (
            <div className="form">
              <label className="check"><input type="checkbox" checked={project.cover.enabled} onChange={(e) => edit((p) => ({ ...p, cover: { ...p.cover, enabled: e.target.checked } }))} /> Show a cover at the start</label>
              <label>Cover title</label>
              <input placeholder={project.title} value={project.cover.title} disabled={!project.cover.enabled} onChange={(e) => edit((p) => ({ ...p, cover: { ...p.cover, title: e.target.value } }))} />
              <label>Subtitle</label>
              <input placeholder="e.g. Summer 2026" value={project.cover.subtitle} disabled={!project.cover.enabled} onChange={(e) => edit((p) => ({ ...p, cover: { ...p.cover, subtitle: e.target.value } }))} />
              <label>Seconds on screen</label>
              <input type="number" min={1.5} max={10} step={0.5} value={project.cover.durationSec} disabled={!project.cover.enabled} onChange={(e) => edit((p) => ({ ...p, cover: { ...p.cover, durationSec: Math.min(10, Math.max(1.5, Number(e.target.value) || 3)) } }))} />
            </div>
          )}
          {tab === 'Ending' && (
            <div className="form">
              <label className="check"><input type="checkbox" checked={project.ending.enabled} onChange={(e) => edit((p) => ({ ...p, ending: { ...p.ending, enabled: e.target.checked } }))} /> Show an ending at the close</label>
              <label>Lines (one per line: message, credits, copyright…)</label>
              <textarea rows={4} value={project.ending.lines.join('\n')} disabled={!project.ending.enabled} onChange={(e) => edit((p) => ({ ...p, ending: { ...p.ending, lines: e.target.value.split('\n') } }))} />
              <label>Seconds on screen</label>
              <input type="number" min={2} max={15} step={0.5} value={project.ending.durationSec} disabled={!project.ending.enabled} onChange={(e) => edit((p) => ({ ...p, ending: { ...p.ending, durationSec: Math.min(15, Math.max(2, Number(e.target.value) || 5)) } }))} />
            </div>
          )}
          {tab === 'Description' && (
            <div className="form">
              <label>About this video</label>
              <textarea rows={7} placeholder="A few sentences about your video. Saved with your project." value={project.description} onChange={(e) => edit((p) => ({ ...p, description: e.target.value }))} />
            </div>
          )}
        </section>
      </div>

      <section className="panel barpanel">
        <div className="bartitle">
          <strong>Video</strong>
          <span className="muted small">Click a clip to add a caption · click &gt; to choose a transition · press and hold a clip, then drag it to move it</span>
          <span className="spacer" />
          <label className="tlen" title="How long each transition lasts. Longer is more obvious; shorter is a quick cut.">
            Transition length
            <input
              type="range"
              min={MIN_TRANSITION_SEC}
              max={maxTransition}
              step={0.1}
              value={transitionSec}
              onChange={(e) => edit((p) => ({ ...p, transitionSec: Number(e.target.value) }))}
            />
            <strong>{transitionSec.toFixed(1)} s</strong>
          </label>
        </div>
        {maxTransition < MAX_TRANSITION_SEC && Number.isFinite(shortest) && (
          <div className="muted small tlimit">
            Transitions can be up to {maxTransition.toFixed(1)} s with your shortest clip or card ({fmtTime(shortest)}).
          </div>
        )}
        <VideoBar
          clips={project.clips}
          meta={meta}
          defaultTransition={project.defaultTransition}
          selected={selected}
          onSelect={setSelected}
          totalSec={total}
          finalSec={finalLength}
          onAdd={addVideos}
          onMove={moveClip}
          onRemove={removeClip}
          onTransition={(i, key: TransitionKey | undefined) => updateClip(i, { transitionAfter: key })}
        />
        {sel && selected !== null && (
          <div className="capedit">
            <strong>Clip {selected + 1}: {baseName(sel.path)}</strong>
            <input autoFocus placeholder="Caption for this clip (leave empty for none)" value={sel.text} onChange={(e) => updateClip(selected, { text: e.target.value })} />
            <div className="positions">
              {(['top', 'bottom', 'left', 'right'] as Position[]).map((pos) => (
                <button key={pos} className={sel.position === pos ? 'on' : ''} onClick={() => updateClip(selected, { position: pos })}>
                  {pos[0].toUpperCase() + pos.slice(1)}
                </button>
              ))}
            </div>
            <label className="slider">Size
              <input type="range" min={20} max={72} value={sel.fontSize ?? 40} onChange={(e) => updateClip(selected, { fontSize: Number(e.target.value) })} />
              <span className="pct">{sel.fontSize ?? 40}</span>
            </label>
            <span className="muted small">A left caption reads upward and a right caption reads downward.</span>
          </div>
        )}
      </section>

      <section className="panel barpanel">
        <div className="bartitle">
          <strong>Sound</strong>
          <span className="muted small">Both sound files are optional</span>
        </div>
        <SoundBar project={project} meta={meta} edit={edit} onAddMusic={() => pickSound('music')} onAddVoice={() => pickSound('voice')} />
      </section>

      {exportOpen && <ExportDialog onClose={() => setExportOpen(false)} onStart={doExport} />}
    </div>
  );
}

function ExportDialog({ onClose, onStart }: { onClose: () => void; onStart: (q: Quality) => void }) {
  const [q, setQ] = useState<Quality>('final');
  return (
    <div className="modal" onClick={onClose}>
      <div className="card dialog" onClick={(e) => e.stopPropagation()}>
        <h2>Make your video</h2>
        <p className="muted">Your video is made on this computer. Nothing is uploaded.</p>
        <label className="radio"><input type="radio" checked={q === 'final'} onChange={() => setQ('final')} /> Full HD 1080p <span className="muted">(best quality, larger file)</span></label>
        <label className="radio"><input type="radio" checked={q === 'hd'} onChange={() => setQ('hd')} /> HD 720p <span className="muted">(smaller file, faster)</span></label>
        <div className="row end">
          <button onClick={onClose}>Cancel</button>
          <button className="primary" onClick={() => onStart(q)}>Choose where to save…</button>
        </div>
      </div>
    </div>
  );
}
