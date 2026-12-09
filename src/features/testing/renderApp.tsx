import { configure, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient } from '@tanstack/react-query';
import type { Profile, VendieApi } from '../../shared';
import { AppProviders, AppRoutes } from '../../app/VendieApp';
import { qk } from '../api/queries';
import type { StorageEvents } from '../api/dbStatus';
import { useSettings } from '../settings/store';

// IndexedDB work (fake-indexeddb + ZIP) can be slow when many test files run at once
configure({ asyncUtilTimeout: 5000 });
vi.setConfig({ testTimeout: 20_000 });

export function testQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 }, mutations: { retry: false } } });
}

export const TEST_PROFILE: Profile = { nickname: '테스터', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };

interface RenderOptions {
  storageNoticeSeen?: boolean;
  /**
   * Profile to pre-load into the query cache so pages render past the nickname
   * setup. Pass false to read the profile from the api instead.
   */
  profile?: Profile | false;
  /** storage event subscriptions (other-tab changes) */
  events?: StorageEvents;
}

/** Render the full route table at `path` with an injected api (normally newTestApi()). */
export function renderApp(api: VendieApi, path = '/room', lang: 'ko' | 'en' = 'ko', { storageNoticeSeen = true, profile = TEST_PROFILE, events }: RenderOptions = {}) {
  useSettings.setState({ lang, sound: false, storageNoticeSeen });
  const client = testQueryClient();
  if (profile) client.setQueryData(qk.profile, profile);
  return render(
    <AppProviders api={api} client={client} events={events}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </AppProviders>,
  );
}
