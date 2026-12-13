/** Projects are small .bsved JSON files on the user's disk. The project name is the video's title. */
import { app } from 'electron';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  COVER_SUBTITLE_SIZE, COVER_TITLE_SIZE, DEFAULT_CARD_BG, DEFAULT_CARD_TEXT, ENDING_SIZE, clampNum, newProject, safeColor, type Project,
} from '../engine/types';
import type { ProjectEntry } from '../shared/api';

/**
 * Where the user keeps projects. The Windows installer writes the folder they picked to
 * <appData>/Blue Sky Video Editor/projects-folder.txt; the app's "Change folder" button writes the same file.
 */
const settingsFile = () => join(app.getPath('appData'), 'Blue Sky Video Editor', 'projects-folder.txt');
const defaultProjectsDir = () => join(app.getPath('documents'), 'Blue Sky Video Editor', 'Projects');

export function projectsDir(): string {
  let dir = defaultProjectsDir();
  try {
    const buf = readFileSync(settingsFile());
    // The Windows installer writes UTF-16LE with a BOM (so folders with non-English names survive).
    const text = buf[0] === 0xff && buf[1] === 0xfe ? buf.subarray(2).toString('utf16le') : buf.toString('utf8');
    const saved = text.replace(/^\uFEFF/, '').trim();
    if (saved) dir = saved;
  } catch {
    /* no setting yet: use the default */
  }
  try {
    mkdirSync(dir, { recursive: true });
  } catch {
    dir = defaultProjectsDir(); // saved folder unusable (drive gone, no permission)
    mkdirSync(dir, { recursive: true });
  }
  return dir;
}

export function setProjectsDir(dir: string): string {
  mkdirSync(dir, { recursive: true });
  mkdirSync(dirname(settingsFile()), { recursive: true });
  writeFileSync(settingsFile(), dir);
  return projectsDir();
}

/** Titles match ignoring case and extra spaces, like bsve on the server. */
export const normalizeTitle = (t: string) => t.trim().replace(/\s+/g, ' ').toLowerCase();

const fileNameFor = (title: string) =>
  (title.trim().replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ').slice(0, 80) || 'Untitled') + '.bsved';

export function loadProject(path: string): Project {
  const raw = JSON.parse(readFileSync(path, 'utf8')) as Partial<Project>;
  // Fill anything an older or hand-edited file lacks, so the editor never crashes.
  const base = newProject(raw.title ?? 'Untitled');
  const cover = { ...base.cover, ...raw.cover };
  const ending = { ...base.ending, ...raw.ending };
  // Projects saved before cover/ending styling existed have none of these; hand-edited ones may have junk.
  cover.bgColor = safeColor(cover.bgColor, DEFAULT_CARD_BG);
  cover.textColor = safeColor(cover.textColor, DEFAULT_CARD_TEXT);
  cover.titleSize = clampNum(cover.titleSize, COVER_TITLE_SIZE.min, COVER_TITLE_SIZE.max, COVER_TITLE_SIZE.def);
  cover.subtitleSize = clampNum(cover.subtitleSize, COVER_SUBTITLE_SIZE.min, COVER_SUBTITLE_SIZE.max, COVER_SUBTITLE_SIZE.def);
  ending.bgColor = safeColor(ending.bgColor, DEFAULT_CARD_BG);
  ending.textColor = safeColor(ending.textColor, DEFAULT_CARD_TEXT);
  ending.fontSize = clampNum(ending.fontSize, ENDING_SIZE.min, ENDING_SIZE.max, ENDING_SIZE.def);
  return {
    ...base,
    ...raw,
    cover,
    ending,
    audio: { ...base.audio, ...raw.audio },
    clips: raw.clips ?? [],
    subtitles: raw.subtitles ?? [],
    version: 1,
  } as Project;
}

export function saveProject(path: string, project: Project): void {
  writeFileSync(path, JSON.stringify(project, null, 2));
}

export function listProjects(): ProjectEntry[] {
  const dir = projectsDir();
  const out: ProjectEntry[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.bsved')) continue;
    const path = join(dir, name);
    try {
      const p = loadProject(path);
      out.push({ title: p.title, path, modified: statSync(path).mtimeMs, clipCount: p.clips.length });
    } catch {
      /* skip unreadable files */
    }
  }
  return out.sort((a, b) => b.modified - a.modified);
}

/** Opens the project with this title if there is one, else creates it. */
export function createOrOpen(title: string): { path: string; project: Project; existed: boolean } {
  const clean = title.trim().replace(/\s+/g, ' ');
  if (!clean) throw new Error('Give the project a name. It becomes your video\'s title.');
  const existing = listProjects().find((e) => normalizeTitle(e.title) === normalizeTitle(clean));
  if (existing) return { path: existing.path, project: loadProject(existing.path), existed: true };

  let path = join(projectsDir(), fileNameFor(clean));
  for (let n = 2; existsSync(path); n++) path = join(projectsDir(), fileNameFor(`${clean} ${n}`));
  const project = newProject(clean);
  saveProject(path, project);
  return { path, project, existed: false };
}

export function removeProject(path: string): void {
  rmSync(path, { force: true });
}
