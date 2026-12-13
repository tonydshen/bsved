import { contextBridge, ipcRenderer } from 'electron';
import type { BsvedApi } from '../shared/api';

const call = (channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args);

const api: BsvedApi = {
  startup: () => call('app:startup'),
  auth: {
    current: () => call('auth:current'),
    login: (email, password) => call('auth:login', email, password),
    register: (info) => call('auth:register', info),
    logout: () => call('auth:logout'),
  },
  projects: {
    list: () => call('projects:list'),
    create: (title) => call('projects:create', title),
    open: (path) => call('projects:open', path),
    openDialog: () => call('projects:openDialog'),
    folder: () => call('projects:folder'),
    chooseFolder: () => call('projects:chooseFolder'),
    save: (path, project) => call('projects:save', path, project),
    remove: (path) => call('projects:remove', path),
  },
  pick: {
    videos: () => call('pick:videos'),
    audio: () => call('pick:audio'),
    image: () => call('pick:image'),
  },
  media: {
    probe: (path) => call('media:probe', path),
    thumbnail: (path) => call('media:thumbnail', path),
    prepare: (path) => call('media:prepare', path),
    onPreparing: (cb) => {
      const handler = (_: unknown, n: number) => cb(n);
      ipcRenderer.on('media:preparing', handler);
      return () => ipcRenderer.removeListener('media:preparing', handler);
    },
  },
  render: {
    preview: (project) => call('render:preview', project),
    export: (project, quality) => call('render:export', project, quality),
    cancel: () => call('render:cancel'),
    onProgress: (cb) => {
      const handler = (_: unknown, fraction: number, label?: string) => cb(fraction, label);
      ipcRenderer.on('render:progress', handler);
      return () => ipcRenderer.removeListener('render:progress', handler);
    },
  },
  reveal: (path) => call('shell:reveal', path),
};

contextBridge.exposeInMainWorld('bsved', api);
