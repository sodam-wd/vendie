import { useCallback, useEffect } from 'react';
import { useSettings, type Lang } from '../settings/store';
import { DICTS, type DictKey } from './dict';

export type { DictKey };

export function translate(lang: Lang, key: DictKey, vars?: Record<string, string | number>): string {
  let s = DICTS[lang][key] ?? DICTS.ko[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

/** Returns t(key, vars) bound to the current language. */
export function useT() {
  const lang = useSettings((s) => s.lang);
  return useCallback((key: DictKey, vars?: Record<string, string | number>) => translate(lang, key, vars), [lang]);
}

/** Keeps <html lang> in sync for screen readers. */
export function useHtmlLang() {
  const lang = useSettings((s) => s.lang);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
}
