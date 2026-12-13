import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  COVER_SUBTITLE_SIZE, COVER_TITLE_SIZE, ENDING_REST_RATIO, ENDING_SIZE, MAX_TRANSITION_SEC, MIN_TRANSITION_SEC, gapSeconds,
  type Clip, type Position, type Project, type TransitionKey,
} from '../../engine/types';
import type { Quality } from '../../shared/api';
import { CardLookControls, CardPreview } from './CardStyle';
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
type Job = { kind: 'preview' | 'export'; fraction: number; startedAt: number; label?: string } | null;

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
  // Whether the cover / ending are in the preview and the finished video. They start from the project's saved
  // choice (Cover and Ending tabs) and can be flipped here for one preview or video without changing the project.
  const [incl, setIncl] = useState({ cover: initial.cover.enabled, ending: initial.ending.enabled });
  const asked = useRef(new Set<string>());
  const first = useRef(true);

  const edit = useCallback((fn: (p: Project) => Project) => setProject(fn), []);

  // Changing the saved choice on a tab also moves the switch beside Preview.
  useEffect(() => setIncl((i) => ({ ...i, cover: project.cover.enabled })), [project.cover.enabled]);
  useEffect(() => setIncl((i) => ({ ...i, ending: project.ending.enabled })), [project.ending.enabled]);
  // What is actually previewed and exported.
  const eff = useMemo<Project>(
    () => ({ ...project, cover: { ...project.cover, enabled: incl.cover }, ending: { ...project.ending, enabled: incl.ending } }),
    [project, incl],
  );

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
          if (project.clips.some((c) => c.path === p)) api.media.prepare(p); // small copy for quick previews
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
  useEffect(() => api.render.onProgress((fraction, label) => setJob((j) => (j ? { ...j, fraction, label: label ?? j.label } : j))), []);
  const [preparing, setPreparing] = useState(0);
  useEffect(() => api.media.onPreparing(setPreparing), []);

  const missing = paths.filter((p) => meta[p]?.status === 'missing');
  const total = project.clips.reduce((s, c) => s + (meta[c.path]?.durationSec ?? 0), 0);
  const blocker =
    project.clips.length === 0 ? 'Add at least one video first.'
    : missing.length > 0 ? `Some files can't be found: ${missing.map(baseName).join(', ')}. Remove them or move them back.`
    : null;
  // Pieces in play order. A transition is limited to half of the shorter of the two pieces it joins.
  const pieces = [
    ...(eff.cover.enabled ? [{ card: true, dur: eff.cover.durationSec }] : []),
    ...project.clips.map((c) => ({ card: false, dur: meta[c.path]?.durationSec ?? 0 })),
    ...(eff.ending.enabled ? [{ card: true, dur: eff.ending.durationSec }] : []),
  ];
  const clipDurs = project.clips.map((c) => meta[c.path]?.durationSec ?? Infinity);
  const shortestClip = clipDurs.length > 1 ? Math.min(...clipDurs) : Infinity;
  const maxTransition = Math.max(MIN_TRANSITION_SEC, Math.min(MAX_TRANSITION_SEC, Math.floor((shortestClip / 2) * 10) / 10));
  const transitionSec = Math.min(project.transitionSec, maxTransition);
  let finalLength = pieces.reduce((s, x) => s + x.dur, 0);
  let cardCapped: number | null = null; // shortest transition next to a cover or ending card, if that card limits it
  for (let k = 1; k < pieces.length; k++) {
    const g = gapSeconds(transitionSec, pieces[k - 1].dur, pieces[k].dur);
    finalLength -= g;
    if ((pieces[k - 1].card || pieces[k].card) && g < transitionSec - 0.05) cardCapped = Math.min(cardCapped ?? g, g);
  }
  const current = renderKey(eff);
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
    const r = await api.render.preview(eff);
    setJob(null);
    if (r.ok) setPreview({ file: r.file, key, durationSec: r.durationSec });
    else setMessage({ kind: 'error', text: r.error });
  };

  const doExport = async (quality: Quality) => {
    setExportOpen(false);
    setMessage(null);
    setJob({ kind: 'export', fraction: 0, startedAt: Date.now() });
    const r = await api.render.export(eff, quality);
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
        {preparing > 0 && !job && (
          <span className="muted small" title="Small copies of your clips are made once, so previews are quick.">
            Getting clips ready for quick previews ({preparing} left)…
          </span>
        )}
        <span className="muted small">
          {project.clips.length} clip{project.clips.length === 1 ? '' : 's'} · about {fmtTime(finalLength)}
        </span>
        <span className="incl" title="Choose what goes into the preview and the video. To join several videos into one, leave the cover off all but the first and the ending off all but the last.">
          <label><input type="checkbox" checked={incl.cover} onChange={(e) => setIncl({ ...incl, cover: e.target.checked })} /> Cover</label>
          <label><input type="checkbox" checked={incl.ending} onChange={(e) => setIncl({ ...incl, ending: e.target.checked })} /> Ending</label>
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
            <strong>{job.label ?? (job.kind === 'preview' ? 'Making the preview' : 'Making your video')}</strong>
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
            <div className="form cardform">
              <label className="check"><input type="checkbox" checked={project.cover.enabled} onChange={(e) => edit((p) => ({ ...p, cover: { ...p.cover, enabled: e.target.checked } }))} /> Use a cover at the start (the switch beside Preview can override this for one video)</label>
              <div className="cardcols">
                <div className="cardfields">
                  <label>Cover title</label>
                  <input placeholder={project.title} value={project.cover.title} onChange={(e) => edit((p) => ({ ...p, cover: { ...p.cover, title: e.target.value } }))} />
                  <label>Subtitle</label>
                  <input placeholder="e.g. Summer 2026" value={project.cover.subtitle} onChange={(e) => edit((p) => ({ ...p, cover: { ...p.cover, subtitle: e.target.value } }))} />
                  <label className="slider">Title size
                    <input type="range" min={COVER_TITLE_SIZE.min} max={COVER_TITLE_SIZE.max} value={project.cover.titleSize} onChange={(e) => edit((p) => ({ ...p, cover: { ...p.cover, titleSize: Number(e.target.value) } }))} />
                    <span className="pct">{project.cover.titleSize}</span>
                  </label>
                  <label className="slider">Subtitle size
                    <input type="range" min={COVER_SUBTITLE_SIZE.min} max={COVER_SUBTITLE_SIZE.max} value={project.cover.subtitleSize} onChange={(e) => edit((p) => ({ ...p, cover: { ...p.cover, subtitleSize: Number(e.target.value) } }))} />
                    <span className="pct">{project.cover.subtitleSize}</span>
                  </label>
                  <label>Seconds on screen</label>
                  <input type="number" min={1.5} max={10} step={0.5} value={project.cover.durationSec} onChange={(e) => edit((p) => ({ ...p, cover: { ...p.cover, durationSec: Math.min(10, Math.max(1.5, Number(e.target.value) || 3)) } }))} />
                </div>
                <div className="cardside">
                  <CardPreview
                    look={project.cover}
                    lines={[
                      { text: project.cover.title.trim() || project.title, size: project.cover.titleSize, bold: true },
                      ...(project.cover.subtitle.trim() ? [{ text: project.cover.subtitle.trim(), size: project.cover.subtitleSize, bold: false }] : []),
                    ]}
                  />
                  <CardLookControls look={project.cover} onChange={(patch) => edit((p) => ({ ...p, cover: { ...p.cover, ...patch } }))} />
                </div>
              </div>
            </div>
          )}
          {tab === 'Ending' && (
            <div className="form cardform">
              <label className="check"><input type="checkbox" checked={project.ending.enabled} onChange={(e) => edit((p) => ({ ...p, ending: { ...p.ending, enabled: e.target.checked } }))} /> Use an ending at the close (the switch beside Preview can override this for one video)</label>
              <div className="cardcols">
                <div className="cardfields">
                  <label>Lines (one per line: message, credits, copyright…)</label>
                  <textarea rows={4} value={project.ending.lines.join('\n')} onChange={(e) => edit((p) => ({ ...p, ending: { ...p.ending, lines: e.target.value.split('\n') } }))} />
                  <label className="slider">Text size
                    <input type="range" min={ENDING_SIZE.min} max={ENDING_SIZE.max} value={project.ending.fontSize} onChange={(e) => edit((p) => ({ ...p, ending: { ...p.ending, fontSize: Number(e.target.value) } }))} />
                    <span className="pct">{project.ending.fontSize}</span>
                  </label>
                  <label>Seconds on screen</label>
                  <input type="number" min={2} max={15} step={0.5} value={project.ending.durationSec} onChange={(e) => edit((p) => ({ ...p, ending: { ...p.ending, durationSec: Math.min(15, Math.max(2, Number(e.target.value) || 5)) } }))} />
                </div>
                <div className="cardside">
                  <CardPreview
                    look={project.ending}
                    lines={project.ending.lines.map((l) => l.trim()).filter(Boolean).map((text, k) => ({
                      text, bold: k === 0, size: k === 0 ? project.ending.fontSize : Math.max(14, Math.round(project.ending.fontSize * ENDING_REST_RATIO)),
                    }))}
                  />
                  <CardLookControls look={project.ending} onChange={(patch) => edit((p) => ({ ...p, ending: { ...p.ending, ...patch } }))} />
                </div>
              </div>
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
        {maxTransition < MAX_TRANSITION_SEC && Number.isFinite(shortestClip) && (
          <div className="muted small tlimit">
            Transitions can be up to {maxTransition.toFixed(1)} s with your shortest clip ({fmtTime(shortestClip)}).
          </div>
        )}
        {cardCapped !== null && (
          <div className="muted small tlimit">
            The transition next to the cover or ending is {cardCapped.toFixed(1)} s, because that card is only a few seconds long. Give it more seconds on screen to lengthen it.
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

      {exportOpen && <ExportDialog incl={incl} setIncl={setIncl} onClose={() => setExportOpen(false)} onStart={doExport} />}
    </div>
  );
}

type Incl = { cover: boolean; ending: boolean };
function ExportDialog({ incl, setIncl, onClose, onStart }: { incl: Incl; setIncl: (i: Incl) => void; onClose: () => void; onStart: (q: Quality) => void }) {
  const [q, setQ] = useState<Quality>('final');
  return (
    <div className="modal" onClick={onClose}>
      <div className="card dialog" onClick={(e) => e.stopPropagation()}>
        <h2>Make your video</h2>
        <p className="muted">Your video is made on this computer. Nothing is uploaded.</p>
        <label className="radio"><input type="radio" checked={q === 'final'} onChange={() => setQ('final')} /> Full HD 1080p <span className="muted">(best quality, larger file)</span></label>
        <label className="radio"><input type="radio" checked={q === 'hd'} onChange={() => setQ('hd')} /> HD 720p <span className="muted">(smaller file, faster)</span></label>
        <div className="exportincl">
          <label><input type="checkbox" checked={incl.cover} onChange={(e) => setIncl({ ...incl, cover: e.target.checked })} /> Put the cover at the start</label>
          <label><input type="checkbox" checked={incl.ending} onChange={(e) => setIncl({ ...incl, ending: e.target.checked })} /> Put the ending at the close</label>
          <span className="muted small">Making several videos to join later? Keep the cover on the first one and the ending on the last.</span>
        </div>
        <div className="row end">
          <button onClick={onClose}>Cancel</button>
          <button className="primary" onClick={() => onStart(q)}>Choose where to save…</button>
        </div>
      </div>
    </div>
  );
}
