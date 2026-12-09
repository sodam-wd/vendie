import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { useT, useHtmlLang, type DictKey } from '../features/i18n';
import { useSettings } from '../features/settings/store';
import { cx } from '../features/common/ui';
import { useProfile } from '../features/api/queries';
import { useDbStatus } from '../features/api/dbStatus';
import { ProfileGate } from '../features/profile/ProfilePages';
import { libraryUrl } from '../shared';

const TABS: { to: string; key: DictKey; tone: string }[] = [
  { to: '/room', key: 'nav.room', tone: 'bg-pink' },
  { to: '/workshop', key: 'nav.workshop', tone: 'bg-butter' },
  { to: '/studio', key: 'nav.studio', tone: 'bg-lavender' },
  { to: '/manage', key: 'nav.manage', tone: 'bg-mint' },
  { to: '/collection', key: 'nav.collection', tone: 'bg-pink' },
  { to: '/cabinets', key: 'nav.cabinets', tone: 'bg-butter' },
  { to: '/import', key: 'nav.import', tone: 'bg-mint' },
  { to: '/settings', key: 'nav.settings', tone: 'bg-lavender' },
];

/**
 * Pages that mark an element with `data-fit-screen` (editors) fill exactly the
 * viewport on desktop: the shell stops growing and the page scrolls only inside
 * its own panels.
 */
const FIT_SHELL = 'lg:has-[[data-fit-screen]]:h-full';
const FIT_ROW = 'lg:has-[[data-fit-screen]]:min-h-0 lg:has-[[data-fit-screen]]:overflow-hidden';
const FIT_MAIN = 'lg:has-[[data-fit-screen]]:flex lg:has-[[data-fit-screen]]:min-h-0 lg:has-[[data-fit-screen]]:flex-col';

/** Diary shell: cover header + index tabs (side on desktop, drawer on mobile). */
export function Layout({ children }: { children?: ReactNode }) {
  const t = useT();
  useHtmlLang();
  const location = useLocation();
  const { data: profile } = useProfile();
  const [menuOpen, setMenuOpen] = useState(false);
  const sound = useSettings((s) => s.sound);
  const setSound = useSettings((s) => s.setSound);
  const lang = useSettings((s) => s.lang);
  const setLang = useSettings((s) => s.setLang);
  const mainRef = useRef<HTMLElement>(null);

  // close drawer + move focus to the page heading on navigation
  useEffect(() => {
    setMenuOpen(false);
    const h = document.getElementById('page-title');
    if (h && document.activeElement !== document.body) h.focus({ preventScroll: true });
  }, [location.pathname]);

  const nav = (
    <nav aria-label={t('nav.index')}>
      <ul className="flex flex-col gap-1.5">
        {TABS.map((tab) => (
          <li key={tab.to}>
            <NavLink
              to={tab.to}
              className={({ isActive }) =>
                cx(
                  'flex min-h-11 items-center gap-2 rounded-r-full border-2 border-l-0 border-cocoa/30 px-4 text-sm font-semibold text-ink transition-transform',
                  tab.tone,
                  isActive ? 'translate-x-2 border-cocoa shadow-[2px_2px_0_rgba(137,117,104,0.5)]' : 'opacity-80 hover:translate-x-1',
                )
              }
            >
              {({ isActive }) => (
                <>
                  <span aria-hidden>{isActive ? '✎' : '·'}</span>
                  {t(tab.key)}
                </>
              )}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );

  return (
    <div className={cx('flex min-h-full flex-col', FIT_SHELL)}>
      <a href="#main" onClick={(e) => { e.preventDefault(); mainRef.current?.focus(); }} className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-full focus:bg-cocoa focus:px-4 focus:py-2 focus:text-cream">
        {t('app.skip')}
      </a>
      <header className="sticky top-0 z-30 flex items-center gap-2 border-b-4 border-double border-cocoa/40 bg-cream/95 px-3 py-2 backdrop-blur sm:px-5">
        <button
          type="button"
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border-2 border-cocoa/40 bg-white md:hidden"
          aria-expanded={menuOpen}
          aria-controls="diary-index"
          onClick={() => setMenuOpen((v) => !v)}
        >
          <span aria-hidden>☰</span>
          <span className="sr-only">{t('nav.menu')}</span>
        </button>
        <NavLink to="/room" className="flex items-center gap-2">
          <img src={libraryUrl('logo-symbol.png')} alt="" className="h-10 w-10 object-contain" />
          <img src={libraryUrl('logo-wordmark.png')} alt="Vendie" className="hidden h-8 object-contain sm:block" />
          <span className="sr-only sm:hidden">Vendie</span>
        </NavLink>
        <span className="hidden font-display text-sm text-cocoa lg:inline">{t('app.tagline')}</span>
        <div className="ml-auto flex items-center gap-1.5">
          {profile && (
            <NavLink
              to="/settings"
              className="hidden max-w-36 items-center gap-1 truncate rounded-full border-2 border-cocoa/20 bg-white px-3 py-1.5 text-sm text-cocoa sm:inline-flex"
              aria-label={t('profile.headerLabel', { name: profile.nickname })}
            >
              <span aria-hidden>✿</span>
              <span className="truncate">{profile.nickname}</span>
            </NavLink>
          )}
          <button
            type="button"
            onClick={() => setLang(lang === 'ko' ? 'en' : 'ko')}
            className="min-h-11 min-w-11 rounded-full border-2 border-cocoa/30 bg-white px-3 text-xs font-bold"
            aria-label={`${t('settings.language')}: ${lang === 'ko' ? '한국어' : 'English'}`}
          >
            {lang === 'ko' ? 'EN' : '한'}
          </button>
          <button
            type="button"
            role="switch"
            aria-checked={sound}
            onClick={() => setSound(!sound)}
            className="min-h-11 min-w-11 rounded-full border-2 border-cocoa/30 bg-white px-3 text-xs font-bold"
          >
            <span aria-hidden>{sound ? '♪' : '♪̸'}</span>
            <span className="sr-only">{t('settings.sound')}</span>
          </button>
        </div>
      </header>
      <div className={cx('flex flex-1', FIT_ROW)}>
        <aside
          id="diary-index"
          className={cx(
            'z-20 w-52 shrink-0 border-r-2 border-dashed border-cocoa/30 bg-cream py-4 pr-3',
            'md:sticky md:top-16 md:block md:h-[calc(100vh-4rem)]',
            menuOpen ? 'fixed inset-y-16 left-0 block shadow-xl' : 'hidden',
          )}
        >
          {profile && (
            <p className="truncate px-4 pb-2 text-sm text-cocoa sm:hidden">
              <span aria-hidden>✿ </span>
              {profile.nickname}
            </p>
          )}
          {nav}
        </aside>
        <main id="main" ref={mainRef} tabIndex={-1} className={cx('min-w-0 flex-1 outline-none', FIT_MAIN)}>
          <VersionChangeNotice />
          <ProfileGate>
            <StorageNotice />
            {children ?? <Outlet />}
          </ProfileGate>
        </main>
      </div>
    </div>
  );
}

/** One-time notice that everything is saved only in this browser. */
function StorageNotice() {
  const t = useT();
  const seen = useSettings((s) => s.storageNoticeSeen);
  const dismiss = useSettings((s) => s.dismissStorageNotice);
  if (seen) return null;
  return (
    <section
      aria-label={t('notice.storage.title')}
      className="mx-3 mt-3 flex flex-wrap items-center gap-2 rounded-diary border-2 border-cocoa/30 bg-butter/60 px-4 py-3 text-sm sm:mx-6"
    >
      <p className="min-w-0 flex-1">
        <strong className="font-display text-cocoa">{t('notice.storage.title')}</strong> {t('notice.storage.body')}{' '}
        <Link to="/settings" className="font-semibold underline">
          {t('notice.storage.more')}
        </Link>
      </p>
      <button type="button" onClick={dismiss} className="min-h-11 rounded-full border-2 border-cocoa/30 bg-white px-4 text-xs font-bold">
        {t('notice.storage.ok')}
      </button>
    </section>
  );
}

/** Another tab upgraded the database or replaced all data: ask to reload this tab. */
function VersionChangeNotice() {
  const t = useT();
  const changed = useDbStatus((s) => s.versionChanged);
  const reset = useDbStatus((s) => s.resetElsewhere);
  if (!changed && !reset) return null;
  return (
    <div role="alert" className="mx-3 mt-3 flex flex-wrap items-center gap-2 rounded-diary border-2 border-red-800/40 bg-red-50 px-4 py-3 text-sm text-red-900 sm:mx-6">
      <p className="min-w-0 flex-1">{changed ? t('notice.dbVersion') : t('notice.resetElsewhere')}</p>
      <button type="button" onClick={() => window.location.reload()} className="min-h-11 rounded-full border-2 border-red-800/60 bg-white px-4 text-xs font-bold">
        {t('common.reload')}
      </button>
    </div>
  );
}
