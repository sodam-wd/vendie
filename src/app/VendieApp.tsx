import { useState, type ReactNode } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { VendieApi } from '../shared';
import { ApiProvider, useApi } from '../features/api/ApiContext';
import { useT } from '../features/i18n';
import { EmptyState, LinkButton, Page } from '../features/common/ui';
import { errorCode } from '../features/common/errors';
import { LoginPage, RecoverPage, SignupPage } from '../features/auth/AuthPages';
import { RoomPage } from '../features/room/RoomPage';
import { WorkshopPage } from '../features/workshop/WorkshopPage';
import { GoodsWizard } from '../features/workshop/GoodsWizard';
import { StudioEditorPage, StudioListPage } from '../features/studio/StudioPage';
import { ManageListPage, ManageMachinePage } from '../features/manage/ManagePage';
import { BuyPage } from '../features/buy/BuyPage';
import { CollectionPage } from '../features/collection/CollectionPage';
import { CabinetEditorPage, CabinetsListPage } from '../features/cabinets/CabinetsPage';
import { SharedDisplayPage } from '../features/shared/SharedDisplayPage';
import { SettingsPage } from '../features/settings/SettingsPage';
import { Layout } from './Layout';
import { RequireAuth } from './RequireAuth';

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        refetchOnWindowFocus: false,
        // don't hammer the server on permanent errors
        retry: (count, err) => count < 2 && ['NETWORK', 'UNKNOWN', 'RATE_LIMITED'].includes(errorCode(err)),
      },
      mutations: { retry: false },
    },
  });
}

function NotConfigured() {
  const t = useT();
  return (
    <Page title={t('app.notConfigured.title')}>
      <div role="alert">
        <EmptyState message={t('app.notConfigured.body')} />
      </div>
    </Page>
  );
}

function NotFound() {
  const t = useT();
  return (
    <Page title={t('app.notFound')}>
      <EmptyState
        message={t('app.notFound')}
        cta={
          <LinkButton to="/room" variant="primary">
            {t('app.goHome')}
          </LinkButton>
        }
      />
    </Page>
  );
}

const auth = (el: ReactNode) => <RequireAuth>{el}</RequireAuth>;

/** Route table (HashRouter). Share links: #/m/:token, #/c/:token, #/r/:token. */
export function AppRoutes() {
  const api = useApi();
  if (!api.isConfigured())
    return (
      <Routes>
        <Route element={<Layout />}>
          <Route path="*" element={<NotConfigured />} />
        </Route>
      </Routes>
    );
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Navigate to="/room" replace />} />
        <Route path="login" element={<LoginPage />} />
        <Route path="signup" element={<SignupPage />} />
        <Route path="recover" element={<RecoverPage />} />
        <Route path="room" element={<RoomPage />} />
        <Route path="workshop" element={auth(<WorkshopPage />)} />
        <Route path="workshop/new" element={auth(<GoodsWizard key="new" />)} />
        <Route path="workshop/:goodsId" element={auth(<GoodsWizard />)} />
        <Route path="studio" element={auth(<StudioListPage />)} />
        <Route path="studio/:machineId" element={auth(<StudioEditorPage />)} />
        <Route path="manage" element={auth(<ManageListPage />)} />
        <Route path="manage/:machineId" element={auth(<ManageMachinePage />)} />
        <Route path="collection" element={auth(<CollectionPage />)} />
        <Route path="cabinets" element={auth(<CabinetsListPage />)} />
        <Route path="cabinets/:cabinetId" element={auth(<CabinetEditorPage />)} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="m/:token" element={<BuyPage />} />
        <Route path="c/:token" element={<SharedDisplayPage kind="cabinet" />} />
        <Route path="r/:token" element={<SharedDisplayPage kind="room" />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}

/** Providers without a router (tests wrap with MemoryRouter). */
export function AppProviders({ api, client, children }: { api: VendieApi; client?: QueryClient; children: ReactNode }) {
  const [qc] = useState(() => client ?? createQueryClient());
  return (
    <ApiProvider api={api}>
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    </ApiProvider>
  );
}

export function VendieApp({ api }: { api: VendieApi }) {
  return (
    <AppProviders api={api}>
      <HashRouter>
        <AppRoutes />
      </HashRouter>
    </AppProviders>
  );
}
