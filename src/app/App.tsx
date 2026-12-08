import { useEffect, useState } from 'react';
import type { VendieApi } from '../shared';
import { api as realApi } from '../api';
import { VendieApp } from './VendieApp';

/**
 * Picks the api implementation. The in-memory mock is only reachable in dev
 * (`npm run dev` + `?mock=1`); in production builds the branch is removed.
 */
function useApiImpl(): VendieApi | null {
  const wantsMock = import.meta.env.DEV && new URLSearchParams(window.location.search).get('mock') === '1';
  const [impl, setImpl] = useState<VendieApi | null>(wantsMock ? null : realApi);
  useEffect(() => {
    if (!import.meta.env.DEV || !wantsMock) return;
    let alive = true;
    void import('../api/mock').then((m) => {
      if (alive) setImpl(m.createMockApi({ latency: 150 }));
    });
    return () => {
      alive = false;
    };
  }, [wantsMock]);
  return impl;
}

export function App() {
  const impl = useApiImpl();
  if (!impl) return null;
  return <VendieApp api={impl} />;
}
