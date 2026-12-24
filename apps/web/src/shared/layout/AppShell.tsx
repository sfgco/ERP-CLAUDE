import { useEffect, useId, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Bell, ChevronDown, LogOut, Menu, X } from 'lucide-react';
import type { NewsNoticesPoll } from '@eayni/shared';
import { useAuth } from '@/lib/auth';
import { usePrefs } from '@/lib/preferences';
import { get } from '@/lib/api';
import { cx } from '@/shared/ui';
import { BrandLockup } from './BrandLockup';
import { HeaderSearch } from './HeaderSearch';
import { NewsNotices } from './NewsNotices';
import { CanOpenProvider } from './guards';
import {
  BOTTOM_BAR,
  activeAddress,
  sectionAddresses,
  visibleGroups,
  visibleSections,
  type GroupCode,
  type NavEntry,
} from './portalNav';
import { useNavContext } from './useNavContext';

const GROUPS_KEY = 'eayni.nav.groups';
type GroupState = Partial<Record<GroupCode, boolean>>;

const readGroups = (key: string): GroupState => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '{}') as GroupState;
  } catch {
    return {};
  }
};

/**
 * Which department groups the user opened or closed, kept in this browser for that user (DECISIONS §40 Q26): another
 * user signing in on the same browser starts with their own department open. Held by the shell, so the desktop column
 * and the phone drawer show the same state.
 */
function useGroupState(userId: string | undefined) {
  const key = `${GROUPS_KEY}.${userId ?? 'anonymous'}`;
  const [state, setState] = useState(() => ({ key, groups: readGroups(key) }));
  const groups = state.key === key ? state.groups : readGroups(key);
  useEffect(() => {
    // The first EP1 build kept one state for the whole browser; it is not anyone's choice.
    try {
      localStorage.removeItem(GROUPS_KEY);
    } catch {
      /* storage blocked: nothing to clean */
    }
  }, []);
  const set = (code: GroupCode, open: boolean) => {
    const next = { ...groups, [code]: open };
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* storage blocked or full: the choice still holds for this visit */
    }
    setState({ key, groups: next });
  };
  return [groups, set] as const;
}

const ITEM = 'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition';
const itemTone = (on: boolean) => (on ? 'bg-brand-50 text-brand-800' : 'text-slate-700 hover:bg-slate-100');

/**
 * RTL application shell [EP §4, §17; golden rule 9]: the menu on the start side — the seven basic sections on top, the
 * department groups below them, each collapsible (DECISIONS §40 Q26) — and on a phone a drawer plus a bottom bar
 * (Q28). Every entry comes from portalNav.ts.
 */
export function AppShell() {
  const { t } = useTranslation();
  const { calendar, setCalendar } = usePrefs();
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [groupState, setGroup] = useGroupState(user?.id);
  // The page's one periodic request: the unread count, and (DECISIONS §52 ب) the news he has not seen.
  const unread = useQuery({
    queryKey: ['notifications', 'unread'],
    queryFn: () =>
      get<{ unread: number; news?: NewsNoticesPoll }>('/notifications?limit=1&with=news', { background: true }),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
  const unreadCount = unread.data?.unread ?? 0;
  const badge = (className: string) =>
    unreadCount > 0 && (
      <span
        className={cx(
          'absolute min-w-5 rounded-full bg-red-600 px-1 text-center text-[10px] font-bold leading-5 text-white',
          className,
        )}
      >
        {unreadCount > 99 ? '99+' : unreadCount}
      </span>
    );

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[260px_minmax(0,1fr)]">
      {/* Pinned to the screen's height: the page scrolls beside it, the menu scrolls inside it (walk 8). */}
      <aside className="sticky top-0 hidden h-dvh self-start border-e border-slate-200 bg-white lg:block">
        <Sidebar onNavigate={() => setOpen(false)} groupState={groupState} setGroup={setGroup} />
      </aside>
      {open && (
        <div className="fixed inset-0 z-40 bg-slate-900/40 lg:hidden" onClick={() => setOpen(false)}>
          <aside className="h-full w-72 max-w-[85vw] bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
            <Sidebar
              onNavigate={() => setOpen(false)}
              onClose={() => setOpen(false)}
              groupState={groupState}
              setGroup={setGroup}
            />
          </aside>
        </div>
      )}
      <div className="flex min-h-dvh min-w-0 flex-col">
        <header className="sticky top-0 z-30 flex items-center gap-2 border-b border-slate-200 bg-white/90 px-3 py-2 backdrop-blur sm:px-5">
          <button
            className="rounded-md p-2 text-slate-600 lg:hidden max-md:inline-flex max-md:size-11 max-md:shrink-0 max-md:items-center max-md:justify-center max-md:p-0"
            onClick={() => setOpen(true)}
            aria-label={t('nav.openMenu')}
          >
            <Menu className="size-5" />
          </button>
          <BrandLockup className="h-9 w-auto min-w-0 max-w-full object-contain lg:hidden" />
          <div className="ms-auto flex items-center gap-1 sm:gap-2">
            {/* The search by document number [DECISIONS §45 Q15–Q19]. */}
            <HeaderSearch />
            <div
              className="flex rounded-lg border border-slate-200 p-0.5 text-xs"
              role="group"
              aria-label={t('nav.calendarKind')}
            >
              {(['gregorian', 'hijri'] as const).map((c) => (
                <button
                  key={c}
                  onClick={() => setCalendar(c)}
                  className={cx(
                    // 44px on a phone (DECISIONS §46 M1); the desktop bar keeps its size.
                    'rounded-md px-2.5 py-1.5 max-md:min-h-11',
                    calendar === c ? 'bg-brand-700 text-white' : 'text-slate-600',
                  )}
                >
                  {c === 'gregorian' ? t('common.calendarG') : t('common.calendarH')}
                </button>
              ))}
            </div>
            <NavLink
              to="/notifications"
              className="relative rounded-md p-2 text-slate-600 hover:bg-slate-100 max-md:inline-flex max-md:size-11 max-md:items-center max-md:justify-center"
              aria-label={t('nav.notifications')}
            >
              <Bell className="size-5" />
              {badge('-top-0.5 -end-0.5')}
            </NavLink>
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-5 pb-24 sm:px-6 lg:pb-5">
          {/* QA-c: one answer to «may this reader open that page?» for every link of the pages (guards.tsx). */}
          <CanOpenProvider>
            <Outlet />
          </CanOpenProvider>
        </main>
      </div>
      <BottomBar onMenu={() => setOpen(true)} badge={badge} />
      {/* One store per signed-in user: another user on this browser starts with his own first-entry list. */}
      <NewsNotices key={user?.id ?? 'anonymous'} poll={unread.data?.news} />
    </div>
  );
}

/** The menu: the seven sections, then the department groups (portalNav.ts). Drawn twice: the desktop column and the phone drawer. */
function Sidebar({
  onNavigate,
  onClose,
  groupState,
  setGroup,
}: {
  onNavigate: () => void;
  onClose?: () => void;
  groupState: GroupState;
  setGroup: (code: GroupCode, open: boolean) => void;
}) {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const { pathname } = useLocation();
  const c = useNavContext();
  const id = useId();
  // The drawer (the one with «إغلاق») gives every row a 44px target on a phone (DECISIONS §46 M1); the rest keep theirs.
  const touch = onClose ? 'max-md:min-h-11' : '';
  const sections = visibleSections(c);
  const groups = visibleGroups(c);
  // One highlighted place: the longest address that holds the current page, across the sections and the groups.
  const current = activeAddress(pathname, [
    ...sections.flatMap(sectionAddresses),
    ...groups.flatMap((g) => g.items.flatMap((i) => [i.to, ...(i.also ?? [])])),
  ]);

  const link = (e: NavEntry, on: boolean) =>
    e.to.startsWith('/api/') ? (
      <a key={e.to} href={e.to} target="_blank" rel="noreferrer" className={cx(ITEM, itemTone(false), touch)}>
        <e.icon className="size-5 shrink-0" aria-hidden />
        <span>{t(e.label)}</span>
      </a>
    ) : (
      <Link
        key={e.to}
        to={e.to}
        onClick={onNavigate}
        aria-current={on ? 'page' : undefined}
        className={cx(ITEM, itemTone(on), touch)}
      >
        <e.icon className="size-5 shrink-0" aria-hidden />
        <span>{t(e.label)}</span>
      </Link>
    );

  // Three rows at the full height: the logo on top and the user with «تسجيل الخروج» at the bottom stay put; only the
  // links and groups between them scroll, without carrying the scroll on to the page behind (walk 8).
  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center justify-between px-5 pt-4 pb-3">
        <BrandLockup className="h-9 w-auto min-w-0 max-w-full object-contain" />
        {onClose && (
          <button
            className="rounded-md p-1 text-slate-500 lg:hidden max-md:inline-flex max-md:size-11 max-md:shrink-0 max-md:items-center max-md:justify-center max-md:p-0"
            onClick={onClose}
            aria-label={t('actions.close')}
          >
            <X className="size-5" />
          </button>
        )}
      </div>
      <nav
        className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain px-3 pb-3"
        aria-label={t('nav.mainMenu')}
      >
        {sections.map((s) => link(s, !!current && sectionAddresses(s).includes(current)))}
        {groups.length > 0 && <div className="my-2 border-t border-slate-200" role="separator" />}
        {groups.map((g) => {
          const holdsCurrent = g.items.some((i) => i.to === current);
          const isOpen = groupState[g.code] ?? (g.openFor(c) || holdsCurrent);
          const panel = `${id}-${g.code}`;
          return (
            <div key={g.code}>
              <button
                type="button"
                onClick={() => setGroup(g.code, !isOpen)}
                aria-expanded={isOpen}
                aria-controls={panel}
                className={cx(
                  'flex min-h-10 w-full items-center justify-between gap-2 rounded-lg px-3 text-start text-slate-500 transition hover:bg-slate-50',
                  touch,
                )}
              >
                {/* The size sits on the text: the global `button { font: inherit }` outranks a button's own text-* classes. */}
                <span className="text-xs font-semibold tracking-wide">{t(g.label)}</span>
                <ChevronDown
                  className={cx('size-4 shrink-0 transition-transform', isOpen && 'rotate-180')}
                  aria-hidden
                />
              </button>
              {isOpen && (
                <div id={panel} className="flex flex-col gap-1 pb-2">
                  {g.items.map((i) => link(i, i.to === current || (!!current && !!i.also?.includes(current))))}
                </div>
              )}
            </div>
          );
        })}
      </nav>
      <div className="shrink-0 border-t border-slate-200 p-3">
        <div className="truncate px-3 text-sm font-medium text-slate-800">{user?.displayNameAr}</div>
        <div className="truncate px-3 text-xs text-slate-500">{user?.email}</div>
        <button
          onClick={() => logout().then(() => nav('/login'))}
          className={cx(
            'mt-2 flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-slate-700 hover:bg-slate-100',
            touch,
          )}
        >
          <LogOut className="size-5" aria-hidden />
          {t('actions.logout')}
        </button>
      </div>
    </div>
  );
}

/** The phone's bottom bar under the `lg` width (DECISIONS §40 Q28): الرئيسية · مهامي · التقويم · الإشعارات · القائمة. */
function BottomBar({ onMenu, badge }: { onMenu: () => void; badge: (className: string) => ReactNode }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const c = useNavContext();
  const entries = BOTTOM_BAR.filter((e) => e.show(c));
  const current = activeAddress(
    pathname,
    entries.map((e) => e.to),
  );
  // The bar's «مهامي» and «التقويم» also stay lit on their tabs and detail pages.
  const cell = 'flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 px-1';
  // On the labels, not the cells: the global `button { font: inherit }` outranks the «القائمة» button's own classes.
  const caption = 'truncate text-[11px] font-medium';
  return (
    <nav
      aria-label={t('nav.bottomBar')}
      className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
    >
      <ul className="flex">
        {entries.map((e) => {
          const on = e.to === current;
          return (
            <li key={e.to} className="flex flex-1">
              <Link
                to={e.to}
                aria-current={on ? 'page' : undefined}
                className={cx(cell, on ? 'text-brand-800' : 'text-slate-600')}
              >
                <span className="relative">
                  <e.icon className="size-5" aria-hidden />
                  {e.to === '/notifications' && badge('-top-2 -end-3')}
                </span>
                <span className={caption}>{t(e.label)}</span>
              </Link>
            </li>
          );
        })}
        <li className="flex flex-1">
          <button type="button" onClick={onMenu} className={cx(cell, 'text-slate-600')}>
            <Menu className="size-5" aria-hidden />
            <span className={caption}>{t('nav.menu')}</span>
          </button>
        </li>
      </ul>
    </nav>
  );
}
