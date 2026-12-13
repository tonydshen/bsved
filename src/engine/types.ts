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

/** Look shared by the cover and ending cards. Sizes are on a 720-high frame and scale with the video. */
export interface CardLook {
  /** '#RRGGBB'. Used when there is no background image (and while the image is missing). */
  bgColor: string;
  /** '#RRGGBB' text colour. */
  textColor: string;
  /** Absolute path of a picture drawn behind the text, scaled to fill the frame. */
  bgImage?: string;
}

export interface Cover extends CardLook {
  enabled: boolean;
  title: string;
  subtitle: string;
  durationSec: number;
  titleSize: number;
  subtitleSize: number;
}

export interface Ending extends CardLook {
  enabled: boolean;
  lines: string[];
  durationSec: number;
  /** Size of the first line; the other lines are drawn smaller (see ENDING_REST_RATIO). */
  fontSize: number;
}

export const DEFAULT_CARD_BG = '#0D47A1';
export const DEFAULT_CARD_TEXT = '#FFFFFF';
export const COVER_TITLE_SIZE = { min: 24, max: 120, def: 64 };
export const COVER_SUBTITLE_SIZE = { min: 16, max: 80, def: 34 };
export const ENDING_SIZE = { min: 20, max: 100, def: 48 };
/** Lines after the first on the ending card are this fraction of the first line's size. */
export const ENDING_REST_RATIO = 0.625;

const HEX = /^#[0-9a-fA-F]{6}$/;
/** A safe '#RRGGBB' (project files can be edited by hand, and the value ends up in an FFmpeg command). */
export const safeColor = (c: unknown, fallback: string) => (typeof c === 'string' && HEX.test(c) ? c.toUpperCase() : fallback);
export const clampNum = (n: unknown, lo: number, hi: number, fallback: number) => {
  const v = Number(n);
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
};

export interface Project {
  version: 1;
  /** The project name is the video's title. */
  title: string;
  description: string;
  clips: Clip[];
  defaultTransition: TransitionKey;
  transitionSec: number;
  cover: Cover;
  ending: Ending;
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
    cover: {
      enabled: true, title: '', subtitle: '', durationSec: 3,
      bgColor: DEFAULT_CARD_BG, textColor: DEFAULT_CARD_TEXT,
      titleSize: COVER_TITLE_SIZE.def, subtitleSize: COVER_SUBTITLE_SIZE.def,
    },
    ending: {
      enabled: true, lines: ['Thanks for watching!'], durationSec: 5,
      bgColor: DEFAULT_CARD_BG, textColor: DEFAULT_CARD_TEXT, fontSize: ENDING_SIZE.def,
    },
    audio: { clipVolume: 1 },
    subtitles: [],
  };
}
