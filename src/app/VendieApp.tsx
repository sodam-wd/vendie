import { useState, type ReactNode } from 'react';
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { VendieApi } from '../shared';
import { ApiProvider } from '../features/api/ApiContext';
import { useStorageEvents, type StorageEvents } from '../features/api/dbStatus';
import { useT } from '../features/i18n';
import { EmptyState, LinkButton, Page } from '../features/common/ui';
import { isRetryable } from '../features/common/errors';
import { RoomPage } from '../features/room/RoomPage';
import { WorkshopPage } from '../features/workshop/WorkshopPage';
import { GoodsWizard } from '../features/workshop/GoodsWizard';
import { StudioEditorPage, StudioListPage } from '../features/studio/StudioPage';
import { ManageListPage, ManageMachinePage } from '../features/manage/ManagePage';
import { BuyPage } from '../features/buy/BuyPage';
import { CollectionPage } from '../features/collection/CollectionPage';
import { CabinetEditorPage, CabinetsListPage } from '../features/cabinets/CabinetsPage';
import { ImportPage } from '../features/shared/ImportPage';
import { SettingsPage } from '../features/settings/SettingsPage';
import { Layout } from './Layout';

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        // other tabs may have changed the local database
        refetchOnWindowFocus: true,
        retry: (count, err) => count < 1 && isRetryable(err),
      },
      mutations: { retry: false },
    },
  });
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

/** Each visit to #/import (including the side tab while already there) starts fresh. */
function ImportRoute() {
  const { key } = useLocation();
  return <ImportPage key={key} />;
}

/** Route table (HashRouter). Everything is local to this browser; no accounts. */
export function AppRoutes() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Navigate to="/room" replace />} />
        <Route path="room" element={<RoomPage />} />
        <Route path="workshop" element={<WorkshopPage />} />
        <Route path="workshop/new" element={<GoodsWizard key="new" />} />
        <Route path="workshop/:goodsId" element={<GoodsWizard />} />
        <Route path="studio" element={<StudioListPage />} />
        <Route path="studio/:machineId" element={<StudioEditorPage />} />
        <Route path="manage" element={<ManageListPage />} />
        <Route path="manage/:machineId" element={<ManageMachinePage />} />
        <Route path="buy/:machineId" element={<BuyPage />} />
        <Route path="collection" element={<CollectionPage />} />
        <Route path="cabinets" element={<CabinetsListPage />} />
        <Route path="cabinets/:cabinetId" element={<CabinetEditorPage />} />
        <Route path="import" element={<ImportRoute />} />
        <Route path="view" element={<Navigate to="/import" replace />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}

function StorageEventsBridge({ events }: { events?: StorageEvents }) {
  useStorageEvents(events);
  return null;
}

/** Providers without a router (tests wrap with MemoryRouter). */
export function AppProviders({ api, client, events, children }: { api: VendieApi; client?: QueryClient; events?: StorageEvents; children: ReactNode }) {
  const [qc] = useState(() => client ?? createQueryClient());
  return (
    <ApiProvider api={api}>
      <QueryClientProvider client={qc}>
        <StorageEventsBridge events={events} />
        {children}
      </QueryClientProvider>
    </ApiProvider>
  );
}

export function VendieApp({ api, events }: { api: VendieApi; events?: StorageEvents }) {
  return (
    <AppProviders api={api} events={events}>
      <HashRouter>
        <AppRoutes />
      </HashRouter>
    </AppProviders>
  );
}
