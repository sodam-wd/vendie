import { useEffect } from 'react';
import { create } from 'zustand';
import { useQueryClient } from '@tanstack/react-query';

export type ExternalChange = 'data' | 'reset';

/** Subscriptions to storage events, injected so tests can drive them. */
export interface StorageEvents {
  /** another tab opened a newer database version */
  onDatabaseVersionChange?: (listener: () => void) => () => void;
  /** another tab wrote data ('data') or replaced/cleared everything ('reset') */
  onExternalChange?: (listener: (kind: ExternalChange) => void) => () => void;
}

interface DbStatus {
  /** this tab should reload: newer database version opened elsewhere */
  versionChanged: boolean;
  /** this tab should reload: data was restored or deleted in another tab */
  resetElsewhere: boolean;
  setVersionChanged: (v: boolean) => void;
  setResetElsewhere: (v: boolean) => void;
}

export const useDbStatus = create<DbStatus>()((set) => ({
  versionChanged: false,
  resetElsewhere: false,
  setVersionChanged: (versionChanged) => set({ versionChanged }),
  setResetElsewhere: (resetElsewhere) => set({ resetElsewhere }),
}));

/** Keeps this tab in sync with changes made in other tabs. */
export function useStorageEvents(events: StorageEvents | undefined) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!events) return;
    const offs: (() => void)[] = [];
    if (events.onDatabaseVersionChange) offs.push(events.onDatabaseVersionChange(() => useDbStatus.getState().setVersionChanged(true)));
    if (events.onExternalChange)
      offs.push(
        events.onExternalChange((kind) => {
          if (kind === 'reset') {
            // image URLs of this tab were just revoked: reload everything now
            void qc.resetQueries();
            useDbStatus.getState().setResetElsewhere(true);
          } else {
            void qc.invalidateQueries();
          }
        }),
      );
    return () => offs.forEach((off) => off());
  }, [events, qc]);
}
