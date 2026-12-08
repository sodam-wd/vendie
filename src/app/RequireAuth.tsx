import type { ReactNode } from 'react';
import { useLocation } from 'react-router';
import { useSession } from '../features/api/queries';
import { useT } from '../features/i18n';
import { EmptyState, ErrorState, LinkButton, Loading, Page } from '../features/common/ui';

/** Making/buying/collecting require login; guests only browse shared spaces. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const t = useT();
  const location = useLocation();
  const { data: session, isPending, error, refetch } = useSession();
  if (isPending) return <Loading />;
  if (error) return <ErrorState error={error} onRetry={() => refetch()} />;
  if (!session)
    return (
      <Page title={t('common.loginRequired')}>
        <EmptyState
          message={t('room.guest.body')}
          cta={
            <LinkButton to={`/login?next=${encodeURIComponent(location.pathname)}`} variant="primary">
              {t('nav.login')}
            </LinkButton>
          }
        />
      </Page>
    );
  return <>{children}</>;
}
