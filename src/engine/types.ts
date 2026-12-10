/** Shared types for the Blue Sky Video Editor (desktop) engine. */

/** Every transition the engine can render: FFmpeg `xfade` names. Same list as the mobile app. */
/** Longest transition the user can choose (also limited to half of the shortest clip). */
export const MAX_TRANSITION_SEC = 3;
export const MIN_TRANSITION_SEC = 0.2;

/** Length of the transition between two neighbours: as asked, but under half of the shorter one. */
export function gapSeconds(requested: number, durA: number, durB: number): number {
  const cap = Math.min(MAX_TRANSITION_SEC, Math.min(durA, durB) * 0.5);
  return Math.min(Math.max(requested, MIN_TRANSITION_SEC), Math.max(MIN_TRANSITION_SEC, cap));
}

export const TRANSITIONS = [
  'wipeleft', 'wiperight', 'wipeup', 'wipedown',
  'slideleft', 'slideright', 'slideup', 'slidedown',
  'smoothleft', 'smoothright',
  'fade', 'dissolve', 'circleopen', 'circleclose', 'radial',
] as const;
export type TransitionKey = (typeof TRANSITIONS)[number];

export type Position = 'top' | 'bottom' | 'left' | 'right';

export interface Clip {
  /** Absolute path of the video file on the user's computer. */
  path: string;
  /** Caption shown over this clip ('' = none). */
  text: string;
  position: Position;
  fontSize?: number;
  /** Transition into the NEXT clip; unset = project default. */
  transitionAfter?: TransitionKey;
}

export interface MusicTrack {
  path: string;
  /** 0..1.5, 1 = unchanged. */
  volume: number;
  fadeInSec: number;
  fadeOutSec: number;
}

export interface VoiceTrack {
  path: string;
  volume: number;
  /** Detected (or chosen) spoken language, ISO 639-1. */
  language?: string;
}

/** One line of on-screen transcript. Times are seconds on the finished video's timeline. */
export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
}

export interface Project {
  version: 1;
  /** The project name is the video's title. */
  title: string;
  description: string;
  clips: Clip[];
  defaultTransition: TransitionKey;
  transitionSec: number;
  cover: { enabled: boolean; title: string; subtitle: string; durationSec: number };
  ending: { enabled: boolean; lines: string[]; durationSec: number };
  audio: {
    /** Volume of the clips' own sound, 0..1.5. Used whether or not other tracks exist. */
    clipVolume: number;
    music?: MusicTrack;
    voice?: VoiceTrack;
  };
  /** Transcript of the voice track, when the user turned transcription on. */
  subtitles: SubtitleCue[];
}

export interface RenderOptions {
  width: number;
  height: number;
  fps: number;
  crf: number;
  preset: string;
  /** 'ffmpeg' encoder name, e.g. libx264, h264_nvenc. */
  videoEncoder?: string;
}

export const FINAL_QUALITY: RenderOptions = { width: 1920, height: 1080, fps: 30, crf: 20, preset: 'medium' };
export const PREVIEW_QUALITY: RenderOptions = { width: 640, height: 360, fps: 24, crf: 30, preset: 'ultrafast' };

export interface MediaInfo {
  durationSec: number;
  hasVideo: boolean;
  hasAudio: boolean;
  width: number;
  height: number;
}

export function newProject(title = 'Untitled'): Project {
  return {
    version: 1,
    title,
    description: '',
    clips: [],
    defaultTransition: 'wipeleft',
    transitionSec: 1,
    cover: { enabled: true, title: '', subtitle: '', durationSec: 3 },
    ending: { enabled: true, lines: ['Thanks for watching!'], durationSec: 5 },
    audio: { clipVolume: 1 },
    subtitles: [],
  };
}
