import { app, BrowserWindow, dialog, ipcMain, net, protocol, shell } from 'electron';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { probe } from '../engine/probe';
import { renderProject } from '../engine/render';
import { FINAL_QUALITY, PREVIEW_QUALITY, type Project, type RenderOptions } from '../engine/types';
import type { Quality } from '../shared/api';
import { currentSession, login, logout, register, takeNotice } from './auth';
import { thumbnail } from './media';
import { ensureProxy, hasProxy, watchPending } from './proxy';
import { createOrOpen, listProjects, loadProject, projectsDir, removeProject, saveProject, setProjectsDir } from './projects';

const here = dirname(fileURLToPath(import.meta.url));

// The engine finds its font here (in a packaged app it lives inside the app bundle).
process.env.BSVED_ASSETS ??= join(app.getAppPath(), 'assets');

// Local files reach the window through this scheme, so <video> and <img> can read
// them with seeking (Range requests) without turning off web security.
protocol.registerSchemesAsPrivileged([
  { scheme: 'bsved-file', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true } },
]);

const QUALITIES: Record<Quality, RenderOptions> = {
  final: FINAL_QUALITY,
  hd: { width: 1280, height: 720, fps: 30, crf: 21, preset: 'fast' },
};

let win: BrowserWindow | null = null;
let activeRender: AbortController | null = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 1100,
    minHeight: 720,
    backgroundColor: '#14171c',
    title: 'Blue Sky Video Editor',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(here, '../preload/index.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false, // the (ES module) preload script needs this
    },
  });
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else win.loadFile(join(here, '../renderer/index.html'));

  // Smoke test: screenshot the window once it has drawn, then quit.
  const shot = process.env.BSVED_SMOKE;
  if (shot) {
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        // Optional scenario script: runs inside the window first (clicks, drags...); its result is printed.
        if (process.env.BSVED_SMOKE_JS) {
          const code = readFileSync(process.env.BSVED_SMOKE_JS, 'utf8');
          try {
            console.log('SMOKE_RESULT', JSON.stringify(await win!.webContents.executeJavaScript(code)));
          } catch (e) {
            console.log('SMOKE_ERROR', String(e));
          }
          await new Promise((r) => setTimeout(r, Number(process.env.BSVED_SMOKE_AFTER ?? 500)));
        }
        const image = await win!.webContents.capturePage();
        writeFileSync(shot, image.toPNG());
        app.quit();
      }, Number(process.env.BSVED_SMOKE_DELAY ?? 4000));
    });
  }
}

function sendProgress(fraction: number, label?: string) {
  win?.webContents.send('render:progress', fraction, label);
}

const VIDEO_EXT = ['mp4', 'mov', 'm4v', 'mkv', 'avi', 'webm', 'mts', 'm2ts', '3gp', 'wmv', 'mpg', 'mpeg'];
const AUDIO_EXT = ['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'opus', 'wma', 'mp4', 'mov', 'mkv', 'webm', 'm4v'];

function registerIpc() {
  ipcMain.handle('app:startup', () => ({ openPath: process.env.BSVED_OPEN ?? null, version: app.getVersion(), notice: takeNotice() }));

  ipcMain.handle('auth:current', () => currentSession());
  ipcMain.handle('auth:login', (_e, email: string, password: string) => login(email, password));
  ipcMain.handle('auth:register', (_e, info) => register(info));
  ipcMain.handle('auth:logout', () => logout());

  // Warm the preview copies in the background as clips are added, so the first preview is quick too.
  ipcMain.handle('media:prepare', (_e, path: string) => {
    ensureProxy(path).catch(() => undefined);
  });
  watchPending((n) => win?.webContents.send('media:preparing', n));

  ipcMain.handle('projects:list', () => listProjects());
  ipcMain.handle('projects:create', (_e, title: string) => createOrOpen(title));
  ipcMain.handle('projects:open', (_e, path: string) => ({ path, project: loadProject(path) }));
  ipcMain.handle('projects:openDialog', async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: 'Open a project',
      defaultPath: projectsDir(),
      filters: [{ name: 'Blue Sky Video Editor project', extensions: ['bsved'] }],
      properties: ['openFile'],
    });
    return r.canceled || !r.filePaths[0] ? null : { path: r.filePaths[0], project: loadProject(r.filePaths[0]) };
  });
  ipcMain.handle('projects:folder', () => projectsDir());
  ipcMain.handle('projects:chooseFolder', async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: 'Choose or create your Projects folder',
      defaultPath: projectsDir(),
      buttonLabel: 'Use this folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    return r.canceled || !r.filePaths[0] ? null : setProjectsDir(r.filePaths[0]);
  });
  ipcMain.handle('projects:save', (_e, path: string, project: Project) => saveProject(path, project));
  ipcMain.handle('projects:remove', (_e, path: string) => removeProject(path));

  ipcMain.handle('pick:videos', async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: 'Add video clips',
      filters: [{ name: 'Video', extensions: VIDEO_EXT }, { name: 'All files', extensions: ['*'] }],
      properties: ['openFile', 'multiSelections'],
    });
    return r.canceled ? [] : r.filePaths;
  });
  ipcMain.handle('pick:audio', async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: 'Add a sound file',
      filters: [{ name: 'Audio or video with sound', extensions: AUDIO_EXT }, { name: 'All files', extensions: ['*'] }],
      properties: ['openFile'],
    });
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });

  ipcMain.handle('pick:image', async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: 'Choose a background picture',
      filters: [{ name: 'Pictures', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif'] }, { name: 'All files', extensions: ['*'] }],
      properties: ['openFile'],
    });
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });

  ipcMain.handle('media:probe', async (_e, path: string) => {
    try {
      return { ok: true, info: await probe(path) };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
  ipcMain.handle('media:thumbnail', (_e, path: string) => thumbnail(path));

  const guarded = async <T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> => {
    if (activeRender) throw new Error('A video is already being made. Wait for it to finish or cancel it.');
    activeRender = new AbortController();
    try {
      return await work(activeRender.signal);
    } finally {
      activeRender = null;
    }
  };

  ipcMain.handle('render:preview', async (_e, project: Project) => {
    try {
      const dir = join(app.getPath('userData'), 'previews');
      mkdirSync(dir, { recursive: true });
      for (const f of readdirSync(dir)) rmSync(join(dir, f), { force: true }); // keep only the latest
      const file = join(dir, `preview-${Date.now()}.mp4`);
      const { durationSec } = await guarded(async (signal) => {
        // Previews are built from small cached copies of the clips (made once, the first time).
        const n = project.clips.length;
        const needCopies = project.clips.some((c) => !hasProxy(c.path));
        const share = needCopies ? 0.7 : 0; // how much of the bar the one-time copying takes
        const fast: Project = { ...project, clips: [] };
        for (let i = 0; i < n; i++) {
          const c = project.clips[i];
          let path = c.path;
          if (!hasProxy(c.path)) {
            const label = `Preparing clip ${i + 1} of ${n} (first preview only)`;
            sendProgress((i / n) * share, label);
            try {
              const copy = ensureProxy(c.path, (f) => sendProgress(((i + f) / n) * share, label));
              path = await Promise.race([
                copy,
                new Promise<never>((_, rej) => signal.addEventListener('abort', () => rej(new Error('Cancelled.')))),
              ]);
            } catch (e) {
              if (signal.aborted) throw e;
              /* can't make a small copy: use the original for this clip */
            }
          } else path = await ensureProxy(c.path);
          fast.clips.push({ ...c, path });
        }
        return renderProject({
          project: fast, options: PREVIEW_QUALITY, outFile: file, signal,
          onProgress: (f) => sendProgress(share + (1 - share) * f, 'Making the preview'),
        });
      });
      return { ok: true, file, durationSec };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  ipcMain.handle('render:export', async (_e, project: Project, quality: Quality) => {
    const safe = project.title.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'My video';
    const r = await dialog.showSaveDialog(win!, {
      title: 'Save your finished video',
      defaultPath: join(app.getPath('videos'), `${safe}.mp4`),
      filters: [{ name: 'MP4 video', extensions: ['mp4'] }],
    });
    if (r.canceled || !r.filePath) return { ok: false, error: 'Cancelled.', cancelled: true };
    try {
      await guarded((signal) =>
        renderProject({ project, options: QUALITIES[quality], outFile: r.filePath!, onProgress: sendProgress, signal }),
      );
      return { ok: true, file: r.filePath };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      return { ok: false, error: message, cancelled: message === 'Cancelled.' };
    }
  });
  ipcMain.handle('render:cancel', () => activeRender?.abort());

  ipcMain.handle('shell:reveal', (_e, path: string) => {
    if (existsSync(path)) shell.showItemInFolder(path);
  });
}

app.whenReady().then(() => {
  protocol.handle('bsved-file', (req) => {
    const path = decodeURIComponent(new URL(req.url).pathname.slice(1));
    return net.fetch(pathToFileURL(path).toString(), { headers: req.headers });
  });
  registerIpc();
  createWindow();
  app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});

app.on('window-all-closed', () => app.quit());
