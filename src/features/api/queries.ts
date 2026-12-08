import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Session } from '../../shared';
import { useApi } from './ApiContext';

/** TanStack Query keys (server state). */
export const qk = {
  session: ['session'] as const,
  assets: ['assets'] as const,
  goods: ['goods'] as const,
  machines: ['machines'] as const,
  listings: (machineId: string) => ['listings', machineId] as const,
  purchases: ['purchases'] as const,
  cabinets: ['cabinets'] as const,
  room: ['room'] as const,
  sharedMachine: (token: string) => ['sharedMachine', token] as const,
  openSession: (token: string) => ['openSession', token] as const,
  unclaimed: (sessionId: string) => ['unclaimed', sessionId] as const,
  sharedDisplay: (kind: string, token: string) => ['sharedDisplay', kind, token] as const,
  assetUrls: (ids: string[]) => ['assetUrls', ...ids] as const,
};

/** Current auth session. Kept in sync with api.onAuthChange. */
export function useSession() {
  const api = useApi();
  const qc = useQueryClient();
  const query = useQuery<Session | null>({
    queryKey: qk.session,
    queryFn: () => (api.isConfigured() ? api.getSession() : Promise.resolve(null)),
    staleTime: Infinity,
  });
  useEffect(() => {
    if (!api.isConfigured()) return;
    return api.onAuthChange((s) => {
      const prev = qc.getQueryData<Session | null>(qk.session);
      qc.setQueryData(qk.session, s);
      // user switched or logged out: drop all private cached data
      if ((prev?.user.id ?? null) !== (s?.user.id ?? null)) {
        qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'session' });
      }
    });
  }, [api, qc]);
  return query;
}
