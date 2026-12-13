/**
 * ASS subtitle generation. All on-screen text (captions, cover and ending
 * cards, transcripts) is drawn by FFmpeg's `ass` filter (libass) rather than
 * `drawtext`: some FFmpeg builds ship without drawtext, while libass can also
 * rotate text, time it, fade it, and draw a box behind it.
 */
import type { Position } from './types.js';

/** Font family inside assets/fonts (copied next to the ASS files at render time). */
export const FONT_FAMILY = 'DejaVu Sans';

/** ASS timestamp: H:MM:SS.cc */
export function assTime(seconds: number): string {
  const cs = Math.max(0, Math.round(seconds * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
}

/** Make user text safe inside an ASS dialogue line. */
export function assEscape(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '(')
    .replace(/\}/g, ')')
    .replace(/\r?\n/g, '\\N');
}

/** ASS colour tag value (`&HBBGGRR&`) from '#RRGGBB'. */
export function assRgb(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  return colour(n).replace(/^&H00/, '&H') + '&';
}

/** ASS colour from 0xRRGGBB and opacity 0..1. */
function colour(rgb: number, opacity = 1): string {
  const r = (rgb >> 16) & 255, g = (rgb >> 8) & 255, b = rgb & 255;
  const a = Math.round((1 - opacity) * 255);
  const hex = (n: number) => n.toString(16).toUpperCase().padStart(2, '0');
  return `&H${hex(a)}${hex(b)}${hex(g)}${hex(r)}`;
}

export interface AssEvent {
  start: number;
  end: number;
  /** Override tags, e.g. `\an5\pos(640,360)`, without braces. */
  tags: string;
  text: string;
  style?: 'Caption' | 'Title' | 'Subtitle';
}

export function assDocument(width: number, height: number, events: AssEvent[]): string {
  const s = height / 720; // everything is designed on a 720-high frame and scaled
  const box = colour(0x000000, 0.55);
  const white = colour(0xffffff);
  // BorderStyle 3 draws an opaque box (in OutlineColour) behind the text; `pad` is its padding.
  const style = (name: string, size: number, primary: string, borderStyle: 1 | 3, pad: number) =>
    `Style: ${name},${FONT_FAMILY},${Math.round(size * s)},${primary},${white},${box},${box},-1,0,0,0,100,100,0,0,` +
    `${borderStyle},${Math.round(pad * s)},0,2,10,10,10,1`;
  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    style('Caption', 40, white, 3, 14),
    style('Title', 64, white, 1, 0),
    style('Subtitle', 34, colour(0xbbdefb), 1, 0),
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events.map(
      (e) => `Dialogue: 0,${assTime(e.start)},${assTime(e.end)},${e.style ?? 'Caption'},,0,0,0,,{${e.tags}}${e.text}`,
    ),
    '',
  ].join('\n');
}

/**
 * A caption on one of four edges. Side captions are rotated: the left one
 * reads upward, the right one reads downward. A side caption can only be as
 * long as the frame is tall, so its font shrinks to fit long text.
 */
export function captionEvent(
  text: string,
  position: Position,
  fontSize: number,
  width: number,
  height: number,
  start: number,
  end: number,
): AssEvent {
  const s = height / 720;
  const margin = 48 * s;
  const size = fontSize * s;
  const chars = Math.max(1, [...text].length);
  const body = assEscape(text);

  if (position === 'left' || position === 'right') {
    const room = height - 2 * margin - 28 * s;
    const fit = Math.max(18 * s, Math.min(size, room / (chars * 0.68)));
    // Centre of the rotated text's box: its short side is the font height plus padding.
    const x = margin + fit * 0.5 + 14 * s;
    return {
      start, end,
      text: body,
      tags: position === 'left'
        // \frz is counter-clockwise: 90 reads upward, -90 reads downward.
        ? `\\an5\\q2\\fs${Math.round(fit)}\\pos(${Math.round(x)},${Math.round(height / 2)})\\frz90`
        : `\\an5\\q2\\fs${Math.round(fit)}\\pos(${Math.round(width - x)},${Math.round(height / 2)})\\frz-90`,
    };
  }
  return {
    start, end,
    text: body,
    tags: position === 'top'
      ? `\\an8\\fs${Math.round(size)}\\pos(${Math.round(width / 2)},${Math.round(margin)})`
      : `\\an2\\fs${Math.round(size)}\\pos(${Math.round(width / 2)},${Math.round(height - margin)})`,
  };
}
