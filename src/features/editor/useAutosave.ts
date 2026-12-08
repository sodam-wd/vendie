import { useCallback, useEffect, useRef, useState } from 'react';
import type { StoreApi, UseBoundStore } from 'zustand';
import { LIMITS } from '../../shared';
import type { HistoryState } from './history';

export type SaveStatus = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';

/**
 * Debounced autosave + manual save for a history store.
 * save() receives the current document; on success the revision is marked saved.
 */
export function useAutosave<T>(
  store: UseBoundStore<StoreApi<HistoryState<T>>>,
  save: (value: T) => Promise<void>,
  { enabled = true, delay = LIMITS.autosaveDebounceMs }: { enabled?: boolean; delay?: number } = {},
) {
  const revision = store((s) => s.revision);
  const savedRevision = store((s) => s.savedRevision);
  const [status, setStatus] = useState<SaveStatus>('idle');
  const [error, setError] = useState<unknown>(null);
  const saving = useRef(false);
  const saveRef = useRef(save);
  saveRef.current = save;

  const saveNow = useCallback(async () => {
    const s = store.getState();
    if (s.present === null || saving.current) return;
    if (s.revision === s.savedRevision) {
      setStatus('saved');
      return;
    }
    const rev = s.revision;
    saving.current = true;
    setStatus('saving');
    try {
      await saveRef.current(s.present);
      store.getState().markSaved(rev);
      setError(null);
      setStatus(store.getState().revision === rev ? 'saved' : 'dirty');
    } catch (e) {
      setError(e);
      setStatus('error');
    } finally {
      saving.current = false;
    }
  }, [store]);

  useEffect(() => {
    if (revision === savedRevision) return;
    setStatus((st) => (st === 'saving' ? st : 'dirty'));
    if (!enabled) return;
    const id = setTimeout(() => void saveNow(), delay);
    return () => clearTimeout(id);
  }, [revision, savedRevision, enabled, delay, saveNow]);

  // warn before leaving with unsaved edits
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      const s = store.getState();
      if (s.revision !== s.savedRevision) e.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [store]);

  return { status, error, saveNow, dirty: revision !== savedRevision };
}

/** Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z or Ctrl+Y redo, Ctrl/Cmd+S save. Text fields keep native undo. */
export function useEditorShortcuts(handlers: { undo: () => void; redo: () => void; save: () => void }) {
  const ref = useRef(handlers);
  ref.current = handlers;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      const target = e.target as HTMLElement | null;
      const isText =
        !!target &&
        (target.tagName === 'TEXTAREA' ||
          (target.tagName === 'INPUT' && ['text', 'search', 'number', 'password'].includes((target as HTMLInputElement).type)));
      if (key === 's') {
        e.preventDefault();
        ref.current.save();
      } else if (!isText && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) ref.current.redo();
        else ref.current.undo();
      } else if (!isText && key === 'y') {
        e.preventDefault();
        ref.current.redo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
