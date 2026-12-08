import type { VendieApi } from '../shared';
import { createSupabaseApi, createUnconfiguredApi } from './client';
import { createMockApi } from './mock';

function wantsMock(): boolean {
  if (typeof window === 'undefined') return false;
  const { search, hash } = window.location;
  return /[?&]mock=1\b/.test(search) || /[?&]mock=1\b/.test(hash);
}

function build(): VendieApi {
  // `import.meta.env.DEV` is statically false in production builds, so this branch
  // (and the mock module) is removed from the bundle.
  if (import.meta.env.DEV && wantsMock()) return createMockApi({ latency: 150 });
  const url = import.meta.env.VITE_SUPABASE_URL;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
  return url && key ? createSupabaseApi(url, key) : createUnconfiguredApi();
}

export const api: VendieApi = build();
