import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type Lang = 'ko' | 'en';

interface SettingsState {
  lang: Lang;
  sound: boolean;
  setLang: (l: Lang) => void;
  setSound: (on: boolean) => void;
}

/** Device-local UI preferences (localStorage key "vendie-settings"). No personal data. */
export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      lang: 'ko',
      sound: true,
      setLang: (lang) => set({ lang }),
      setSound: (sound) => set({ sound }),
    }),
    { name: 'vendie-settings' },
  ),
);
