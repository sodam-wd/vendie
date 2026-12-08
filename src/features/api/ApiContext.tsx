import { createContext, useContext, type ReactNode } from 'react';
import type { VendieApi } from '../../shared';

const ApiContext = createContext<VendieApi | null>(null);

/** Injects the api implementation (real supabase api, or the in-memory mock in tests / dev ?mock=1). */
export function ApiProvider({ api, children }: { api: VendieApi; children: ReactNode }) {
  return <ApiContext.Provider value={api}>{children}</ApiContext.Provider>;
}

export function useApi(): VendieApi {
  const api = useContext(ApiContext);
  if (!api) throw new Error('ApiProvider missing');
  return api;
}
