import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const nodeRequire = createRequire(import.meta.url);

/** In a packaged Electron app the binaries live outside app.asar. */
function unpacked(p: string): string {
  const fixed = p.replace('app.asar', 'app.asar.unpacked');
  return existsSync(fixed) ? fixed : p;
}

/** Path of the bundled FFmpeg executable (override with BSVED_FFMPEG). */
export function ffmpegPath(): string {
  if (process.env.BSVED_FFMPEG) return process.env.BSVED_FFMPEG;
  const p = nodeRequire('ffmpeg-static') as string | null;
  if (!p) throw new Error('No bundled FFmpeg for this platform.');
  return unpacked(p);
}

/** Path of the bundled ffprobe executable (override with BSVED_FFPROBE). */
export function ffprobePath(): string {
  if (process.env.BSVED_FFPROBE) return process.env.BSVED_FFPROBE;
  const p = (nodeRequire('ffprobe-static') as { path: string }).path;
  return unpacked(p);
}

/** Folder holding the bundled font(s). Override with BSVED_ASSETS (used by the packaged app). */
export function assetsDir(): string {
  if (process.env.BSVED_ASSETS) return process.env.BSVED_ASSETS;
  return unpacked(fileURLToPath(new URL('../../assets', import.meta.url)));
}
