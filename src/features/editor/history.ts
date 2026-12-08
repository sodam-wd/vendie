import { create, type StoreApi, type UseBoundStore } from 'zustand';

export interface HistoryState<T> {
  present: T | null;
  past: T[];
  future: T[];
  /** increments on every edit; autosave compares with savedRevision */
  revision: number;
  savedRevision: number;
  lastKey: string | null;
  lastAt: number;
  /** load a fresh document (clears history) */
  reset: (value: T | null) => void;
  /**
   * Apply an edit. Edits with the same coalesceKey within 600ms are merged into
   * one undo step (e.g. dragging a slider).
   */
  edit: (updater: (draft: T) => T, coalesceKey?: string) => void;
  undo: () => void;
  redo: () => void;
  markSaved: (revision: number) => void;
  canUndo: () => boolean;
  canRedo: () => boolean;
}

const LIMIT = 100;
const COALESCE_MS = 600;

export function createHistoryStore<T>(): UseBoundStore<StoreApi<HistoryState<T>>> {
  return create<HistoryState<T>>()((set, get) => ({
    present: null,
    past: [],
    future: [],
    revision: 0,
    savedRevision: 0,
    lastKey: null,
    lastAt: 0,
    reset: (value) =>
      set({ present: value, past: [], future: [], revision: 0, savedRevision: 0, lastKey: null, lastAt: 0 }),
    edit: (updater, coalesceKey) => {
      const s = get();
      if (s.present === null) return;
      const next = updater(s.present);
      if (next === s.present) return;
      const now = Date.now();
      const merge = coalesceKey != null && coalesceKey === s.lastKey && now - s.lastAt < COALESCE_MS;
      set({
        present: next,
        past: merge ? s.past : [...s.past, s.present].slice(-LIMIT),
        future: [],
        revision: s.revision + 1,
        lastKey: coalesceKey ?? null,
        lastAt: now,
      });
    },
    undo: () => {
      const s = get();
      if (!s.past.length || s.present === null) return;
      const prev = s.past[s.past.length - 1];
      set({
        present: prev,
        past: s.past.slice(0, -1),
        future: [s.present, ...s.future],
        revision: s.revision + 1,
        lastKey: null,
      });
    },
    redo: () => {
      const s = get();
      if (!s.future.length || s.present === null) return;
      const [next, ...rest] = s.future;
      set({
        present: next,
        past: [...s.past, s.present],
        future: rest,
        revision: s.revision + 1,
        lastKey: null,
      });
    },
    markSaved: (revision) => set({ savedRevision: revision }),
    canUndo: () => get().past.length > 0,
    canRedo: () => get().future.length > 0,
  }));
}

/** Immutable deep update helper: setIn(obj, ['a','b'], v) */
export function setIn<T>(obj: T, path: (string | number)[], value: unknown): T {
  if (!path.length) return value as T;
  const [head, ...rest] = path;
  const src = obj as unknown as Record<string | number, unknown>;
  const copy = (Array.isArray(obj) ? [...(obj as unknown[])] : { ...src }) as Record<string | number, unknown>;
  copy[head] = setIn(src?.[head], rest, value);
  return copy as unknown as T;
}
