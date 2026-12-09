import { app } from 'electron';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { ffmpegPath } from '../engine/binaries';

const run = promisify(execFile);

/** A small still of a clip, cached on disk. Returns its path, or null if the clip can't be read. */
export async function thumbnail(file: string): Promise<string | null> {
  try {
    const st = statSync(file);
    const dir = join(app.getPath('userData'), 'thumbs');
    mkdirSync(dir, { recursive: true });
    const key = createHash('sha1').update(`${file}|${st.size}|${st.mtimeMs}`).digest('hex');
    const out = join(dir, `${key}.jpg`);
    if (existsSync(out)) return out;
    for (const seek of ['0.5', '0']) {
      try {
        await run(ffmpegPath(), ['-y', '-v', 'error', '-ss', seek, '-i', file, '-frames:v', '1', '-vf', 'scale=320:-2', '-q:v', '4', out]);
        if (existsSync(out)) return out;
      } catch {
        /* try the next seek position */
      }
    }
    return null;
  } catch {
    return null;
  }
}
