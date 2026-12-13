/**
 * Turns a Project into one FFmpeg command.
 *
 * Filter graph:
 *   [cover card] -> clip 1 -> clip 2 -> ... -> [ending card]
 * Segments are normalised to one size / frame rate / pixel format (xfade needs
 * identical inputs) and joined with xfade; each gap uses its own transition.
 * The clips' sound is joined the same way with acrossfade so it stays in step
 * with the pictures, then mixed with the optional music and spoken tracks.
 *
 * Every segment's video chain must END with `setpts=PTS-STARTPTS,fps=N`, in
 * that order: setpts rebases timestamps to zero (xfade needs that) but marks
 * the frame rate unknown, which FFmpeg 7's xfade rejects, so fps re-declares it.
 */
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { assDocument, assEscape, assRgb, captionEvent, type AssEvent } from './ass.js';
import { assetsDir, ffmpegPath } from './binaries.js';
import {
  COVER_SUBTITLE_SIZE, COVER_TITLE_SIZE, DEFAULT_CARD_BG, DEFAULT_CARD_TEXT, ENDING_REST_RATIO, ENDING_SIZE,
  clampNum, gapSeconds, safeColor,
  type CardLook, type MediaInfo, type Project, type RenderOptions, type SubtitleCue,
} from './types.js';

export interface BuildInput {
  project: Project;
  /** One entry per project clip, same order (from probe()). */
  clipInfos: MediaInfo[];
  musicInfo?: MediaInfo;
  voiceInfo?: MediaInfo;
  options: RenderOptions;
  /** Scratch folder for the ASS files and font copy; also FFmpeg's working directory. */
  workDir: string;
  outFile: string;
}

export interface BuildResult {
  command: string;
  args: string[];
  cwd: string;
  totalDurationSec: number;
  /** Where each segment starts on the finished video, for transcript alignment etc. */
  segments: { kind: 'cover' | 'clip' | 'ending'; clipIndex?: number; startSec: number; durationSec: number }[];
}

type Seg = { kind: 'cover' | 'clip' | 'ending'; clipIndex?: number; dur: number };

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const num = (n: number) => n.toFixed(3).replace(/\.?0+$/, '') || '0';

/** Rough count of lines `text` takes at `size` (720-high design units): the card is 1280 wide with side margins. */
function estLines(text: string, size: number): number {
  return text.split('\n').reduce((n, part) => n + Math.max(1, Math.ceil(([...part].length * 0.62 * size) / 1180)), 0);
}

/** One block of centred text on a card: where it sits is worked out by stacking blocks around the middle. */
interface CardBlock { text: string; size: number; style: 'Title' | 'Subtitle'; gapBefore: number }

function cardEvents(blocks: CardBlock[], look: Required<Pick<CardLook, 'textColor'>> & { hasImage: boolean }, w: number, h: number, dur: number): AssEvent[] {
  const s = h / 720;
  const heights = blocks.map((b) => estLines(b.text, b.size) * b.size * 1.2);
  const total = heights.reduce((a, x) => a + x, 0) + blocks.reduce((a, b, k) => a + (k > 0 ? b.gapBefore : 0), 0);
  let y = 360 - total / 2;
  return blocks.map((b, k) => {
    if (k > 0) y += b.gapBefore;
    const centre = y + heights[k] / 2;
    y += heights[k];
    // Over a picture the text gets a dark outline so it stays readable on light or busy areas.
    const edge = look.hasImage ? `\\bord${num(3 * s)}\\3c&H000000&\\shad${num(2 * s)}` : '';
    return {
      start: 0, end: dur + 1, style: b.style, text: assEscape(b.text),
      tags: `\\an5\\fs${Math.round(b.size * s)}\\1c${assRgb(look.textColor)}${edge}\\pos(${Math.round(w / 2)},${Math.round(centre * s)})`,
    };
  });
}

export function buildRender(input: BuildInput): BuildResult {
  const { project, clipInfos, options, workDir, outFile } = input;
  const { width: w, height: h, fps } = options;
  if (project.clips.length === 0) throw new Error('Add at least one video clip.');
  if (clipInfos.length !== project.clips.length) throw new Error('Every clip must be probed first.');

  mkdirSync(join(workDir, 'fonts'), { recursive: true });
  copyFileSync(join(assetsDir(), 'fonts', 'DejaVuSans-Bold.ttf'), join(workDir, 'fonts', 'DejaVuSans-Bold.ttf'));

  // --- Segments in play order. ---
  const segs: Seg[] = [];
  if (project.cover.enabled) segs.push({ kind: 'cover', dur: project.cover.durationSec });
  project.clips.forEach((_, i) => segs.push({ kind: 'clip', clipIndex: i, dur: clipInfos[i].durationSec }));
  if (project.ending.enabled) segs.push({ kind: 'ending', dur: project.ending.durationSec });


  const args: string[] = ['-y', '-hide_banner', '-nostats', '-progress', 'pipe:1'];
  const filters: string[] = [];
  const segLabels: string[] = [];
  const audioLabels: string[] = [];
  let inputIndex = 0;

  segs.forEach((seg, n) => {
    const dur = num(seg.dur);
    const events: AssEvent[] = [];
    const vOut = `sv${n}`;
    const aOut = `sa${n}`;
    let chain: string;

    if (seg.kind === 'clip') {
      const clip = project.clips[seg.clipIndex!];
      const info = clipInfos[seg.clipIndex!];
      args.push('-i', resolve(clip.path));
      const i = inputIndex++;
      chain =
        `[${i}:v]scale=${w}:${h}:force_original_aspect_ratio=decrease,` +
        `pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p`;
      if (clip.text.trim() !== '') {
        events.push(captionEvent(clip.text.trim(), clip.position, clip.fontSize ?? 40, w, h, 0, seg.dur + 1));
      }
      filters.push(
        info.hasAudio
          ? `[${i}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,asetpts=PTS-STARTPTS,` +
              `apad=whole_dur=${dur},atrim=0:${dur},asetpts=PTS-STARTPTS[${aOut}]`
          : `anullsrc=r=44100:cl=stereo,atrim=0:${dur},asetpts=PTS-STARTPTS[${aOut}]`,
      );
    } else {
      const isCover = seg.kind === 'cover';
      const look = isCover ? project.cover : project.ending;
      const bg = safeColor(look.bgColor, DEFAULT_CARD_BG);
      const textColor = safeColor(look.textColor, DEFAULT_CARD_TEXT);
      const image = look.bgImage?.trim();
      if (image && !existsSync(image)) {
        throw new Error(`The ${isCover ? 'cover' : 'ending'} background picture can't be found: ${image}`);
      }
      if (image) {
        // A still picture, scaled to fill the frame (the overflow is cropped), held for the card's length.
        args.push('-loop', '1', '-framerate', String(fps), '-t', dur, '-i', resolve(image));
        const i = inputIndex++;
        chain = `[${i}:v]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1,format=yuv420p`;
      } else {
        args.push('-f', 'lavfi', '-t', dur, '-i', `color=c=0x${bg.slice(1)}:s=${w}x${h}:r=${fps}`);
        const i = inputIndex++;
        chain = `[${i}:v]format=yuv420p,setsar=1`;
      }
      const blocks: CardBlock[] = [];
      if (isCover) {
        const title = project.cover.title.trim() || project.title.trim();
        const sub = project.cover.subtitle.trim();
        if (title) blocks.push({ text: title, size: clampNum(project.cover.titleSize, COVER_TITLE_SIZE.min, COVER_TITLE_SIZE.max, COVER_TITLE_SIZE.def), style: 'Title', gapBefore: 0 });
        if (sub) blocks.push({ text: sub, size: clampNum(project.cover.subtitleSize, COVER_SUBTITLE_SIZE.min, COVER_SUBTITLE_SIZE.max, COVER_SUBTITLE_SIZE.def), style: 'Subtitle', gapBefore: 14 });
      } else {
        const size = clampNum(project.ending.fontSize, ENDING_SIZE.min, ENDING_SIZE.max, ENDING_SIZE.def);
        project.ending.lines.map((l) => l.trim()).filter(Boolean).forEach((line, k) =>
          blocks.push(k === 0
            ? { text: line, size, style: 'Title', gapBefore: 0 }
            : { text: line, size: Math.max(14, Math.round(size * ENDING_REST_RATIO)), style: 'Subtitle', gapBefore: 8 }));
      }
      events.push(...cardEvents(blocks, { textColor, hasImage: !!image }, w, h, seg.dur));
      filters.push(`anullsrc=r=44100:cl=stereo,atrim=0:${dur},asetpts=PTS-STARTPTS[${aOut}]`);
    }

    if (events.length > 0) {
      const name = `seg${n}.ass`;
      writeFileSync(join(workDir, name), assDocument(w, h, events));
      // Relative names + cwd = workDir: no path escaping problems, even on Windows.
      chain += `,ass=${name}:fontsdir=fonts`;
    }
    filters.push(`${chain},setpts=PTS-STARTPTS,fps=${fps}[${vOut}]`);
    segLabels.push(vOut);
    audioLabels.push(aOut);
  });

  // --- Join: xfade for pictures, acrossfade for the clips' sound. ---
  const starts: number[] = [0];
  let prevV = segLabels[0];
  let prevA = audioLabels[0];
  let running = segs[0].dur;
  for (let i = 1; i < segs.length; i++) {
    const a = segs[i - 1], b = segs[i];
    const style =
      a.kind === 'clip' && b.kind === 'clip'
        ? (project.clips[a.clipIndex!].transitionAfter ?? project.defaultTransition)
        : project.defaultTransition;
    // Each gap gets the length asked for, limited only by the two neighbours (half of the shorter one).
    const T = gapSeconds(project.transitionSec, a.dur, b.dur);
    const vx = `xv${i}`, ax = `xa${i}`;
    filters.push(`[${prevV}][${segLabels[i]}]xfade=transition=${style}:duration=${num(T)}:offset=${num(running - T)}[${vx}]`);
    filters.push(`[${prevA}][${audioLabels[i]}]acrossfade=d=${num(T)}:c1=tri:c2=tri[${ax}]`);
    starts.push(running - T);
    prevV = vx;
    prevA = ax;
    running = running + b.dur - T;
  }
  const total = running;

  // --- Transcript of the spoken track, on the finished timeline. ---
  let videoOut = prevV;
  if (project.subtitles.length > 0) {
    const s = h / 720;
    const events = project.subtitles.map((c: SubtitleCue) => ({
      start: c.start, end: c.end, text: assEscape(c.text),
      tags: `\\an2\\fs${Math.round(36 * s)}\\pos(${Math.round(w / 2)},${Math.round(h - 140 * s)})`,
    }));
    writeFileSync(join(workDir, 'transcript.ass'), assDocument(w, h, events));
    filters.push(`[${videoOut}]ass=transcript.ass:fontsdir=fonts[vfinal]`);
    videoOut = 'vfinal';
  }

  // --- Sound: the clips' own sound, optional music and optional spoken track. ---
  const mixInputs: string[] = [];
  filters.push(`[${prevA}]volume=${num(clamp(project.audio.clipVolume, 0, 1.5))}[mc]`);
  mixInputs.push('mc');

  const tail = (label: string) =>
    `aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,atrim=0:${num(total)},asetpts=PTS-STARTPTS`;
  const music = project.audio.music;
  if (music && input.musicInfo) {
    args.push('-stream_loop', '-1', '-i', resolve(music.path));
    const i = inputIndex++;
    const fin = Math.min(music.fadeInSec, total / 2);
    const fout = Math.min(music.fadeOutSec, total / 2);
    filters.push(
      `[${i}:a]${tail('m')},volume=${num(clamp(music.volume, 0, 1.5))},` +
        `afade=t=in:st=0:d=${num(fin)},afade=t=out:st=${num(Math.max(0, total - fout))}:d=${num(fout)}[mm]`,
    );
    mixInputs.push('mm');
  }
  const voice = project.audio.voice;
  if (voice && input.voiceInfo) {
    args.push('-i', resolve(voice.path));
    const i = inputIndex++;
    filters.push(`[${i}:a]${tail('v')},volume=${num(clamp(voice.volume, 0, 1.5))}[mv]`);
    mixInputs.push('mv');
  }
  filters.push(
    mixInputs.length > 1
      ? `${mixInputs.map((m) => `[${m}]`).join('')}amix=inputs=${mixInputs.length}:duration=first:normalize=0:dropout_transition=0,alimiter=limit=0.97[aout]`
      : `[mc]alimiter=limit=0.97[aout]`,
  );

  args.push(
    '-filter_complex', filters.join(';'),
    '-map', `[${videoOut}]`, '-map', '[aout]',
    '-c:v', options.videoEncoder ?? 'libx264',
    '-preset', options.preset,
    '-crf', String(options.crf),
    '-pix_fmt', 'yuv420p',
    '-r', String(fps),
    '-c:a', 'aac', '-b:a', '192k',
    '-movflags', '+faststart',
    outFile,
  );

  return {
    command: ffmpegPath(),
    args,
    cwd: workDir,
    totalDurationSec: total,
    segments: segs.map((s, i) => ({ kind: s.kind, clipIndex: s.clipIndex, startSec: starts[i], durationSec: s.dur })),
  };
}
