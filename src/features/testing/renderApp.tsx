import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient } from '@tanstack/react-query';
import type { VendieApi } from '../../shared';
import { AppProviders, AppRoutes } from '../../app/VendieApp';
import { useSettings } from '../settings/store';

export function testQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 }, mutations: { retry: false } } });
}

/** Render the full route table at `path` with an injected api (normally createMockApi()). */
export function renderApp(api: VendieApi, path = '/room', lang: 'ko' | 'en' = 'ko') {
  useSettings.setState({ lang, sound: false });
  return render(
    <AppProviders api={api} client={testQueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </AppProviders>,
  );
}
