import { useQuery } from '@tanstack/react-query';
import { useApi } from './ApiContext';

/** TanStack Query keys for data read through the api. */
export const qk = {
  assets: ['assets'] as const,
  goods: ['goods'] as const,
  machines: ['machines'] as const,
  listings: (machineId: string) => ['listings', machineId] as const,
  purchases: ['purchases'] as const,
  cabinets: ['cabinets'] as const,
  room: ['room'] as const,
  buyMachine: (machineId: string) => ['buyMachine', machineId] as const,
  openSession: (machineId: string) => ['openSession', machineId] as const,
  unclaimed: (sessionId: string) => ['unclaimed', sessionId] as const,
  assetUrls: (ids: string[]) => ['assetUrls', ...ids] as const,
  storageInfo: ['storageInfo'] as const,
  profile: ['profile'] as const,
};


/** The local nickname profile (null until the first-visit setup is done). */
export function useProfile() {
  const api = useApi();
  return useQuery({ queryKey: qk.profile, queryFn: () => api.getProfile(), staleTime: Infinity });
}
