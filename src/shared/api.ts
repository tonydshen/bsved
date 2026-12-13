/** The bridge between the window (renderer) and the main process. Types only. */
import type { MediaInfo, Project } from '../engine/types';

export interface ProjectEntry {
  title: string;
  path: string;
  modified: number;
  clipCount: number;
}

export interface Session {
  email: string;
  name: string;
  /** True while the sign-in server isn't built yet and any login is accepted. */
  dev: boolean;
  /** Server session token (never the password). */
  token?: string;
}

export interface RegisterInfo {
  firstName: string;
  /** Optional. */
  middleName: string;
  lastName: string;
  /** Optional: Sr., Jr., I, II, III … */
  suffix: string;
  email: string;
  phone: string;
  password: string;
}

export type Quality = 'final' | 'hd';

export interface BsvedApi {
  startup(): Promise<{ openPath: string | null; version: string; notice: string | null }>;
  auth: {
    current(): Promise<Session | null>;
    login(email: string, password: string): Promise<{ ok: true; session: Session } | { ok: false; error: string }>;
    register(info: RegisterInfo): Promise<{ ok: true; session: Session } | { ok: false; error: string }>;
    logout(): Promise<void>;
  };
  projects: {
    list(): Promise<ProjectEntry[]>;
    /** Opens the project with this name if it exists (names are unique), else creates it. */
    create(title: string): Promise<{ path: string; project: Project; existed: boolean }>;
    open(path: string): Promise<{ path: string; project: Project }>;
    openDialog(): Promise<{ path: string; project: Project } | null>;
    /** The folder projects are kept in. */
    folder(): Promise<string>;
    /** Lets the user pick or create the Projects folder; returns it, or null if cancelled. */
    chooseFolder(): Promise<string | null>;
    save(path: string, project: Project): Promise<void>;
    remove(path: string): Promise<void>;
  };
  pick: {
    videos(): Promise<string[]>;
    audio(): Promise<string | null>;
    /** A picture for a cover or ending background. */
    image(): Promise<string | null>;
  };
  media: {
    probe(path: string): Promise<{ ok: true; info: MediaInfo } | { ok: false; error: string }>;
    thumbnail(path: string): Promise<string | null>;
    /** Starts making the small preview copy of a clip in the background. */
    prepare(path: string): Promise<void>;
    /** How many preview copies are still being made. */
    onPreparing(cb: (pending: number) => void): () => void;
  };
  render: {
    preview(project: Project): Promise<{ ok: true; file: string; durationSec: number } | { ok: false; error: string }>;
    export(project: Project, quality: Quality): Promise<{ ok: true; file: string } | { ok: false; error: string; cancelled?: boolean }>;
    cancel(): Promise<void>;
    onProgress(cb: (fraction: number, label?: string) => void): () => void;
  };
  reveal(path: string): Promise<void>;
}

declare global {
  interface Window {
    bsved: BsvedApi;
  }
}
