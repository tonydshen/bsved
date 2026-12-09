import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { buildRender } from './build.js';
import { probe } from './probe.js';
import type { Project, RenderOptions } from './types.js';

export interface RenderRequest {
  project: Project;
  options: RenderOptions;
  outFile: string;
  /** 0..1, called as FFmpeg reports progress. */
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

/** Renders the project to `outFile`. Rejects with FFmpeg's last output lines on failure. */
export async function renderProject(req: RenderRequest): Promise<{ durationSec: number }> {
  const { project, options } = req;
  // FFmpeg runs inside a scratch folder, so every path it sees must be absolute.
  const outFile = resolve(req.outFile);
  const clipInfos = await Promise.all(project.clips.map((c) => probe(c.path)));
  const musicInfo = project.audio.music ? await probe(project.audio.music.path) : undefined;
  const voiceInfo = project.audio.voice ? await probe(project.audio.voice.path) : undefined;

  mkdirSync(dirname(outFile), { recursive: true });
  const workDir = mkdtempSync(join(tmpdir(), 'bsved-'));
  const built = buildRender({ project, clipInfos, musicInfo, voiceInfo, options, workDir, outFile });

  await new Promise<void>((resolve, reject) => {
    const child = spawn(built.command, built.args, { cwd: built.cwd });
    const tail: string[] = [];
    const keep = (chunk: Buffer) => {
      tail.push(...chunk.toString().split('\n').filter(Boolean));
      if (tail.length > 40) tail.splice(0, tail.length - 40);
    };
    child.stderr.on('data', keep);
    child.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString();
      const m = [...text.matchAll(/out_time_(?:us|ms)=(\d+)/g)].pop();
      if (m && req.onProgress) req.onProgress(Math.min(1, Number(m[1]) / 1e6 / built.totalDurationSec));
    });
    req.signal?.addEventListener('abort', () => child.kill('SIGKILL'));
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(req.signal?.aborted ? 'Cancelled.' : `FFmpeg failed (exit ${code}):\n${tail.slice(-12).join('\n')}`)),
    );
  });
  req.onProgress?.(1);
  return { durationSec: built.totalDurationSec };
}
