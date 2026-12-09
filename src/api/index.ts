import type { VendieApi } from '../shared';
import { createLocalApi, type ExternalChangeKind } from './local';

export { createLocalApi } from './local';
export type { ExternalChangeKind, LocalApiOptions } from './local';

const versionListeners = new Set<() => void>();

/**
 * Called when another tab opens a newer version of the local database.
 * The UI should ask the user to reload this tab. Returns an unsubscribe function.
 */
export function onDatabaseVersionChange(listener: () => void): () => void {
  versionListeners.add(listener);
  return () => {
    versionListeners.delete(listener);
  };
}

const changeListeners = new Set<(kind: ExternalChangeKind) => void>();

/**
 * Called when another tab changes the local data. 'data': something was
 * written (refresh queries). 'reset': all data was replaced or cleared by a
 * backup restore or "delete all" (ask the user to reload). Changes made by
 * this tab are not reported. Returns an unsubscribe function.
 */
export function onExternalChange(listener: (kind: ExternalChangeKind) => void): () => void {
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}

/** The app's single api instance: all data is stored in this browser (IndexedDB). */
export const api: VendieApi = createLocalApi({
  onVersionChange: () => versionListeners.forEach((l) => l()),
  onExternalChange: (kind) => changeListeners.forEach((l) => l(kind)),
});
