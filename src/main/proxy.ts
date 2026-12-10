/**
 * Preview copies ("proxies"): a small, light version of each clip, made once and cached.
 * Previews are then built from these, so they don't have to decode the full-size originals
 * (the slow part). The finished video is always made from the originals.
 */
import { app } from 'electron';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ffmpegPath } from '../engine/binaries';
import { probe } from '../engine/probe';

const dir = () => {
  const d = join(app.getPath('userData'), 'proxies');
  mkdirSync(d, { recursive: true });
  return d;
};

function proxyFile(src: string): string {
  const st = statSync(src);
  const key = createHash('sha1').update(`${src}|${st.size}|${st.mtimeMs}|v1`).digest('hex');
  return join(dir(), `${key}.mp4`);
}

export function hasProxy(src: string): boolean {
  try {
    return existsSync(proxyFile(src));
  } catch {
    return false;
  }
}

interface Job {
  promise: Promise<string>;
  listeners: Set<(fraction: number) => void>;
}
const inFlight = new Map<string, Job>();
let lane: Promise<unknown> = Promise.resolve(); // one proxy at a time, so previews and editing stay responsive
let pending = 0;
let onPending: ((n: number) => void) | null = null;
export const watchPending = (cb: (n: number) => void) => (onPending = cb);

function make(src: string, out: string, report: (f: number) => void): Promise<string> {
  return (async () => {
    const info = await probe(src);
    const part = `${out}.part.mp4`;
    rmSync(part, { force: true });
    const args = [
      '-y', '-hide_banner', '-nostats', '-progress', 'pipe:1', '-i', src,
      '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn',
      '-vf', 'scale=640:360:force_original_aspect_ratio=decrease:force_divisible_by=2,fps=24',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '31', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '96k', '-ac', '2', '-ar', '44100',
      '-movflags', '+faststart', part,
    ];
    await new Promise<void>((resolve, reject) => {
      const child = spawn(ffmpegPath(), args);
      const tail: string[] = [];
      child.stderr.on('data', (c: Buffer) => {
        tail.push(...c.toString().split('\n').filter(Boolean));
        if (tail.length > 20) tail.splice(0, tail.length - 20);
      });
      child.stdout.on('data', (c: Buffer) => {
        const m = [...c.toString().matchAll(/out_time_(?:us|ms)=(\d+)/g)].pop();
        if (m && info.durationSec > 0) report(Math.min(1, Number(m[1]) / 1e6 / info.durationSec));
      });
      child.on('error', reject);
      child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`Preview copy failed (exit ${code}): ${tail.slice(-4).join(' ')}`))));
    });
    renameSync(part, out);
    return out;
  })();
}

/** Makes (or finds) the preview copy of a clip. Several callers asking for the same clip share one job. */
export function ensureProxy(src: string, onProgress?: (fraction: number) => void): Promise<string> {
  const out = proxyFile(src);
  if (existsSync(out)) return Promise.resolve(out);
  let job = inFlight.get(out);
  if (!job) {
    const listeners = new Set<(f: number) => void>();
    pending++;
    onPending?.(pending);
    const promise = (lane = lane.catch(() => undefined).then(() => make(src, out, (f) => listeners.forEach((l) => l(f))))) as Promise<string>;
    const done = () => {
      inFlight.delete(out);
      pending--;
      onPending?.(pending);
    };
    promise.then(done, done);
    job = { promise, listeners };
    inFlight.set(out, job);
  }
  if (onProgress) job.listeners.add(onProgress);
  return job.promise;
}
