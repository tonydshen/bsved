import { useEffect, useRef, useState } from 'react';
import type { Project } from '../../engine/types';
import type { Meta } from './Editor';
import { baseName, fileUrl, fmtTime } from './lib';

const LANGUAGES: [string, string][] = [
  ['en', 'English'], ['zh', 'Chinese'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'],
  ['ja', 'Japanese'], ['ko', 'Korean'], ['pt', 'Portuguese'], ['ru', 'Russian'], ['ar', 'Arabic'], ['hi', 'Hindi'],
];

interface Props {
  project: Project;
  meta: Record<string, Meta>;
  onAddMusic: () => void;
  onAddVoice: () => void;
  edit: (fn: (p: Project) => Project) => void;
}

/** The sound bar: music, spoken words, and how loud the clips' own sound is. */
export function SoundBar({ project, meta, onAddMusic, onAddVoice, edit }: Props) {
  const music = project.audio.music;
  const voice = project.audio.voice;
  const musicEl = useRef<HTMLAudioElement | null>(null);
  const voiceEl = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);

  // Live volume while listening (the browser's audio volume tops out at 100%).
  useEffect(() => {
    if (musicEl.current && music) musicEl.current.volume = Math.min(1, music.volume);
    if (voiceEl.current && voice) voiceEl.current.volume = Math.min(1, voice.volume);
  }, [music?.volume, voice?.volume]);

  const stop = () => {
    musicEl.current?.pause();
    voiceEl.current?.pause();
    musicEl.current = voiceEl.current = null;
    setPlaying(false);
  };
  useEffect(() => stop, []);
  // Changing a file while playing would leave the old one running.
  useEffect(stop, [music?.path, voice?.path]);

  const playBoth = async () => {
    if (playing) return stop();
    const make = (path: string | undefined, vol: number) => {
      if (!path) return null;
      const a = new Audio(fileUrl(path));
      a.volume = Math.min(1, vol);
      return a;
    };
    musicEl.current = make(music?.path, music?.volume ?? 1);
    voiceEl.current = make(voice?.path, voice?.volume ?? 1);
    const longest = [musicEl.current, voiceEl.current].filter(Boolean) as HTMLAudioElement[];
    longest.forEach((a) => (a.onended = () => longest.every((x) => x.ended) && stop()));
    setPlaying(true);
    await Promise.all(longest.map((a) => a.play().catch(() => stop())));
  };

  return (
    <div className="sbar">
      <div className="slane">
        <div className="slabel">Music or songs</div>
        {music ? (
          <>
            <div className="sfile" title={music.path}>
              ♪ {baseName(music.path)} <span className="muted">{meta[music.path]?.durationSec ? fmtTime(meta[music.path].durationSec!) : ''}</span>
              {meta[music.path]?.status === 'missing' && <span className="warn"> · file not found</span>}
            </div>
            <Slider label="Volume" value={music.volume} onChange={(v) => edit((p) => ({ ...p, audio: { ...p.audio, music: { ...p.audio.music!, volume: v } } }))} />
            <button className="ghost" title="Remove" onClick={() => edit((p) => ({ ...p, audio: { ...p.audio, music: undefined } }))}>✕</button>
          </>
        ) : (
          <button className="addbar" onClick={onAddMusic}>+ Add music (mp3, mp4 or any audio file)</button>
        )}
      </div>

      <div className="slane">
        <div className="slabel">Spoken words</div>
        {voice ? (
          <>
            <div className="sfile" title={voice.path}>
              {baseName(voice.path)} <span className="muted">{meta[voice.path]?.durationSec ? fmtTime(meta[voice.path].durationSec!) : ''}</span>
              {meta[voice.path]?.status === 'missing' && <span className="warn"> · file not found</span>}
            </div>
            <Slider label="Volume" value={voice.volume} onChange={(v) => edit((p) => ({ ...p, audio: { ...p.audio, voice: { ...p.audio.voice!, volume: v } } }))} />
            <label className="lang">
              Language
              <select
                value={voice.language ?? 'en'}
                onChange={(e) => edit((p) => ({ ...p, audio: { ...p.audio, voice: { ...p.audio.voice!, language: e.target.value } } }))}
              >
                {LANGUAGES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
              </select>
            </label>
            <button className="ghost" title="Remove" onClick={() => edit((p) => ({ ...p, audio: { ...p.audio, voice: undefined }, subtitles: [] }))}>✕</button>
            <button disabled title="Speech-to-text arrives in a later update. It will detect the language and show what is said over the video.">
              Transcribe (coming soon)
            </button>
          </>
        ) : (
          <button className="addbar" onClick={onAddVoice}>+ Add spoken words (a recording or a video with speech)</button>
        )}
      </div>

      <div className="slane">
        <div className="slabel">Clips' own sound</div>
        <Slider label="Volume" value={project.audio.clipVolume} onChange={(v) => edit((p) => ({ ...p, audio: { ...p.audio, clipVolume: v } }))} />
        <span className="muted small">
          {music || voice ? 'Turn down to let your music or voice stand out.' : 'No sound files added: your video plays the sound of its clips.'}
        </span>
      </div>

      {(music || voice) && (
        <button className="play" onClick={playBoth}>
          {playing ? '■ Stop' : '▶ Play both sound files together'}
        </button>
      )}
    </div>
  );
}

function Slider({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const pct = Math.round(Math.min(1, value) * 100);
  return (
    <label className="slider">
      {label}
      <input type="range" min={0} max={100} value={pct} onChange={(e) => onChange(Number(e.target.value) / 100)} />
      <span className="pct">{pct}%</span>
    </label>
  );
}
