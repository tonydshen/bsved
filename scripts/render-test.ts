/**
 * Renders test projects from real media. Usage:
 *   npm run test:engine -- <media dir> <output dir> [final]
 * The media dir needs video_01..04.mp4, sound_01.mp4 (voice), sound_02.mp3 (music).
 */
import { join } from 'node:path';
import { FINAL_QUALITY, PREVIEW_QUALITY, newProject, renderProject, probe } from '../src/engine/index.js';

const [media, out, mode] = process.argv.slice(2);
if (!media || !out) throw new Error('usage: render-test <media dir> <output dir> [final]');
const options = mode === 'final' ? FINAL_QUALITY : PREVIEW_QUALITY;

const p = newProject('Mall Visit');
p.cover.subtitle = 'A test of the desktop engine';
p.ending.lines = ['Thanks for watching!', 'Created by Tester'];
p.clips = [
  { path: join(media, 'video_01.mp4'), text: 'Entrance', position: 'bottom', transitionAfter: 'fade' },
  { path: join(media, 'video_02.mp4'), text: 'Food court', position: 'left', transitionAfter: 'circleopen' },
  { path: join(media, 'video_03.mp4'), text: 'Escalator', position: 'right', transitionAfter: 'slideleft' },
  { path: join(media, 'video_04.mp4'), text: 'Exit', position: 'top' },
];

async function run(name: string, project = p) {
  const t0 = Date.now();
  let last = -1;
  const file = join(out, `${name}.mp4`);
  const { durationSec } = await renderProject({
    project, options, outFile: file,
    onProgress: (f) => { const pct = Math.floor(f * 10) * 10; if (pct !== last) { last = pct; process.stdout.write(` ${pct}%`); } },
  });
  const info = await probe(file);
  console.log(`\n${name}: expected ${durationSec.toFixed(1)}s, got ${info.durationSec.toFixed(1)}s, ${info.width}x${info.height}, audio=${info.hasAudio}, ${((Date.now() - t0) / 1000).toFixed(1)}s to render`);
}

// 1) clips' own sound only (no sound files)
await run('1-clip-sound');

// 2) clips quiet + music + a spoken track + a transcript
const mixed = structuredClone(p);
mixed.audio.clipVolume = 0.25;
mixed.audio.music = { path: join(media, 'sound_02.mp3'), volume: 0.5, fadeInSec: 1.5, fadeOutSec: 2.5 };
mixed.audio.voice = { path: join(media, 'sound_01.mp4'), volume: 1, language: 'en' };
mixed.subtitles = [
  { start: 6, end: 9, text: 'This is a test of the transcript.' },
  { start: 20, end: 24, text: 'Spoken words appear over the video.' },
];
await run('2-mixed', mixed);
