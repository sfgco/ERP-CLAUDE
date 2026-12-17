import { useEffect, useRef } from 'react';
import { Link, Navigate, Outlet, useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Spinner, cx } from '@/shared/ui';
import { ForbiddenPage } from './StatusPages';
import { activeAddress, landingOf, sectionByKey, visibleTabs, type SectionKey } from './portalNav';
import { useNavContext } from './useNavContext';

/**
 * A basic section with tabs («الملف الشخصي», «مهامي», «لوحة تحكم الفريق» — DECISIONS §40): the tab bar over the
 * page of the open tab. One URL per tab, so links and the back button land on the same tab; on a phone the bar scrolls
 * sideways and keeps the open tab in view [EP §17]. A tab the user may not see is not drawn; its page still asks the
 * API, which decides (golden rule 1). With a single tab there is no bar.
 */
export function PortalSection({ section }: { section: SectionKey }) {
  const { t } = useTranslation();
  const c = useNavContext();
  const { pathname } = useLocation();
  const s = sectionByKey(section);
  const tabs = visibleTabs(s, c);
  const active = activeAddress(
    pathname,
    tabs.map((x) => x.to),
  );
  const activeRef = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [active]);
  return (
    <>
      {tabs.length > 1 && (
        // Sideways only: the baseline is a shadow inside the bar and the open tab's line covers it, so nothing hangs
        // below the bar to start a vertical scroll.
        <nav
          aria-label={t(s.label)}
          className="-mx-4 mb-5 overflow-x-auto overflow-y-hidden px-4 shadow-[inset_0_-1px_0_var(--color-slate-200)] sm:mx-0 sm:px-0"
        >
          <ul className="flex min-w-max gap-1">
            {tabs.map((tab) => {
              const on = tab.to === active;
              return (
                <li key={tab.to} className="flex">
                  <Link
                    ref={on ? activeRef : undefined}
                    to={tab.to}
                    aria-current={on ? 'page' : undefined}
                    className={cx(
                      'inline-flex min-h-11 items-center whitespace-nowrap border-b-2 px-3 text-sm font-medium transition',
                      on
                        ? 'border-brand-700 text-brand-800'
                        : 'border-transparent text-slate-600 hover:text-slate-900',
                    )}
                  >
                    {t(tab.label)}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      )}
      <Outlet />
    </>
  );
}

/** A section's own address: opens the first tab the user sees; none → the no-permission page. */
export function SectionIndex({ section }: { section: SectionKey }) {
  const { t } = useTranslation();
  const c = useNavContext();
  if (c.pending) return <Spinner label={t('common.loading')} />;
  const to = landingOf(sectionByKey(section), c);
  return to ? <Navigate to={to} replace /> : <ForbiddenPage />;
}

/**
 * An old menu address that became a tab (DECISIONS §40 «Nothing is deleted»): stored notification links, bookmarks and
 * other pages' links keep working. The address's own query and hash travel with it; the target's query wins on a clash.
 */
export function MovedTo({ to }: { to: string }) {
  const loc = useLocation();
  const [pathname, query = ''] = to.split('?');
  const search = new URLSearchParams(query);
  new URLSearchParams(loc.search).forEach((v, k) => {
    if (!search.has(k)) search.append(k, v);
  });
  const s = search.toString();
  return <Navigate to={{ pathname, search: s ? `?${s}` : '', hash: loc.hash }} replace />;
}
