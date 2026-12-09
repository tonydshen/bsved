import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ffprobePath } from './binaries.js';
import type { MediaInfo } from './types.js';

const run = promisify(execFile);

/** Reads duration and stream layout of a media file. Throws a readable error if it can't be read. */
export async function probe(file: string): Promise<MediaInfo> {
  let stdout: string;
  try {
    ({ stdout } = await run(
      ffprobePath(),
      ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file],
      { maxBuffer: 16 * 1024 * 1024 },
    ));
  } catch {
    throw new Error(`Can't read this file as video or audio: ${file}`);
  }
  const info = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: { codec_type: string; width?: number; height?: number; duration?: string }[];
  };
  const streams = info.streams ?? [];
  const video = streams.find((s) => s.codec_type === 'video');
  const audio = streams.find((s) => s.codec_type === 'audio');
  const duration = parseFloat(info.format?.duration ?? video?.duration ?? audio?.duration ?? '0');
  if (!(duration > 0)) throw new Error(`This file has no playable length: ${file}`);
  return {
    durationSec: duration,
    hasVideo: !!video,
    hasAudio: !!audio,
    width: video?.width ?? 0,
    height: video?.height ?? 0,
  };
}
