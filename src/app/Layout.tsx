import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useApi } from '../features/api/ApiContext';
import { qk, useSession } from '../features/api/queries';
import { useT, useHtmlLang, type DictKey } from '../features/i18n';
import { useSettings } from '../features/settings/store';
import { cx } from '../features/common/ui';
import { libraryUrl } from '../shared';

const TABS: { to: string; key: DictKey; tone: string; auth: boolean }[] = [
  { to: '/room', key: 'nav.room', tone: 'bg-pink', auth: false },
  { to: '/workshop', key: 'nav.workshop', tone: 'bg-butter', auth: true },
  { to: '/studio', key: 'nav.studio', tone: 'bg-lavender', auth: true },
  { to: '/manage', key: 'nav.manage', tone: 'bg-mint', auth: true },
  { to: '/collection', key: 'nav.collection', tone: 'bg-pink', auth: true },
  { to: '/cabinets', key: 'nav.cabinets', tone: 'bg-butter', auth: true },
  { to: '/settings', key: 'nav.settings', tone: 'bg-lavender', auth: false },
];

/** Diary shell: cover header + index tabs (side on desktop, drawer on mobile). */
export function Layout({ children }: { children?: ReactNode }) {
  const t = useT();
  useHtmlLang();
  const api = useApi();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const { data: session } = useSession();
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

  const logout = async () => {
    await api.logout().catch(() => undefined);
    qc.setQueryData(qk.session, null);
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'session' });
    navigate('/login');
  };

  const nav = (
    <nav aria-label={t('nav.index')}>
      <ul className="flex flex-col gap-1.5">
        {TABS.filter((tab) => !tab.auth || session).map((tab) => (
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
    <div className="flex min-h-full flex-col">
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
          {session ? (
            <>
              <span className="hidden max-w-32 truncate text-sm text-cocoa sm:inline">{session.user.nickname}</span>
              <button type="button" onClick={logout} className="min-h-11 rounded-full border-2 border-cocoa/30 bg-white px-3 text-xs font-bold">
                {t('nav.logout')}
              </button>
            </>
          ) : (
            <NavLink to="/login" className="inline-flex min-h-11 items-center rounded-full border-2 border-cocoa bg-cocoa px-4 text-xs font-bold text-cream">
              {t('nav.login')}
            </NavLink>
          )}
        </div>
      </header>
      <div className="flex flex-1">
        <aside
          id="diary-index"
          className={cx(
            'z-20 w-52 shrink-0 border-r-2 border-dashed border-cocoa/30 bg-cream py-4 pr-3',
            'md:sticky md:top-16 md:block md:h-[calc(100vh-4rem)]',
            menuOpen ? 'fixed inset-y-16 left-0 block shadow-xl' : 'hidden',
          )}
        >
          {nav}
        </aside>
        <main id="main" ref={mainRef} tabIndex={-1} className="min-w-0 flex-1 outline-none">
          {children ?? <Outlet />}
        </main>
      </div>
    </div>
  );
}
