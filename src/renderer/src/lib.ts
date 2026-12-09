import type { Project } from '../../engine/types';
import '../../shared/api';

export const api = window.bsved;

/** URL the window can load a local file from (served by the main process). */
export const fileUrl = (path: string) => `bsved-file://local/${encodeURIComponent(path)}`;

export const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

export function fmtTime(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
    : `${m}:${String(s % 60).padStart(2, '0')}`;
}

/** Everything that changes the finished video; used to tell when the preview is out of date. */
export const renderKey = (p: Project) =>
  JSON.stringify({
    c: p.clips, t: p.defaultTransition, s: p.transitionSec, cv: p.cover, e: p.ending, a: p.audio, sub: p.subtitles, ti: p.title,
  });

export const TRANSITION_LABELS: Record<string, { label: string; icon: string }> = {
  wipeleft: { label: 'Wipe →', icon: '▶' },
  wiperight: { label: 'Wipe ←', icon: '◀' },
  wipeup: { label: 'Wipe ↑', icon: '▲' },
  wipedown: { label: 'Wipe ↓', icon: '▼' },
  slideleft: { label: 'Slide →', icon: '⇨' },
  slideright: { label: 'Slide ←', icon: '⇦' },
  slideup: { label: 'Slide ↑', icon: '⇧' },
  slidedown: { label: 'Slide ↓', icon: '⇩' },
  smoothleft: { label: 'Smooth →', icon: '➜' },
  smoothright: { label: 'Smooth ←', icon: '⬅' },
  fade: { label: 'Fade', icon: '◑' },
  dissolve: { label: 'Dissolve', icon: '▒' },
  circleopen: { label: 'Circle open', icon: '◎' },
  circleclose: { label: 'Circle close', icon: '◉' },
  radial: { label: 'Radial', icon: '✱' },
};
