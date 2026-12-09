import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type Lang = 'ko' | 'en';

interface SettingsState {
  lang: Lang;
  sound: boolean;
  /** the one-time "data stays in this browser" notice was dismissed */
  storageNoticeSeen: boolean;
  setLang: (l: Lang) => void;
  setSound: (on: boolean) => void;
  dismissStorageNotice: () => void;
}

/** Device-local UI preferences (localStorage key "vendie-settings"). No personal data. */
export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      lang: 'ko',
      sound: true,
      storageNoticeSeen: false,
      setLang: (lang) => set({ lang }),
      setSound: (sound) => set({ sound }),
      dismissStorageNotice: () => set({ storageNoticeSeen: true }),
    }),
    { name: 'vendie-settings' },
  ),
);
