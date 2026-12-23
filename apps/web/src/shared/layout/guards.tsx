import { createContext, isValidElement, useContext, useMemo, type ReactNode } from 'react';
import {
  Link,
  Navigate,
  Outlet,
  matchRoutes,
  useLocation,
  type LinkProps,
  type RouteObject,
} from 'react-router';
import { useQueries, type UseQueryResult } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/lib/auth';
import { get } from '@/lib/api';
import { ACCESS_GATES, GATE_METAS, type AccessGate } from '@/lib/accessGates';
import { ForbiddenPage } from './StatusPages';
import { Spinner } from '@/shared/ui';

/** Requires a verified session; routes the user through MFA / forced password change first. */
export function RequireAuth() {
  const { loading, user, mfa, mustChangePassword } = useAuth();
  const loc = useLocation();
  const { t } = useTranslation();
  if (loading) return <Spinner label={t('common.loading')} />;
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  if (mfa !== 'none' && loc.pathname !== '/mfa') return <Navigate to="/mfa" replace />;
  if (mfa === 'none' && mustChangePassword && loc.pathname !== '/change-password')
    return <Navigate to="/change-password" replace />;
  return <Outlet />;
}

export function RequireGuest() {
  const { loading, user, mfa } = useAuth();
  const { t } = useTranslation();
  if (loading) return <Spinner label={t('common.loading')} />;
  if (user) return <Navigate to={mfa === 'none' ? '/' : '/mfa'} replace />;
  return <Outlet />;
}

/** A page for one permission grant: without it, the no-permission page instead of a silent jump home (QA ERP-020). */
export function RequirePermission({ resource, action }: { resource: string; action: string }) {
  const { can } = useAuth();
  if (!can(resource, action)) return <ForbiddenPage />;
  return <Outlet />;
}

/**
 * A module page whose API admits by the module's own reach (lib/accessGates.ts): decided from the module's `/meta`
 * before the page loads, so a refused reader sees the no-permission page, not the page's frame and a late error
 * (QA ERP-020). If the meta itself fails, the page loads and shows its own error.
 */
export function RequireGate({ gate }: { gate: AccessGate }) {
  const { can } = useAuth();
  const { t } = useTranslation();
  const g = ACCESS_GATES[gate];
  const metas = useQueries({
    queries: g.metas.map((m) => ({ queryKey: m.key, queryFn: () => get<Record<string, unknown>>(m.url) })),
  });
  if (metas.some((m) => m.isPending)) return <Spinner label={t('common.loading')} />;
  if (metas.some((m) => m.isError)) return <Outlet />;
  if (
    !g.allow(
      metas.map((m) => m.data ?? {}),
      can,
    )
  )
    return <ForbiddenPage />;
  return <Outlet />;
}

// ------------------------------------------------------------------------------------------------
// May the reader open that page? (QA-c — «روابط تظهر لدور ما يقدر يفتح هدفها»)
// ------------------------------------------------------------------------------------------------

/** What a page's route asks before the page loads: a `RequirePermission` grant or a `RequireGate` gate. */
export type PageGuard = { resource: string; action: string } | { gate: AccessGate };

let pageRoutes: RouteObject[] = [];
/** router.tsx hands its route tree over once; a link reads the guards from it, so no rule is written twice. */
export function registerPageRoutes(routes: RouteObject[]): void {
  pageRoutes = routes;
}

/**
 * Matching walks and ranks the whole tree, so a page's guards are kept once found, under the path's shape: a segment no
 * route names (a record id, a source type, any value of a `:param`) can only meet a `:param` or a splat, so any value
 * matches the same route — it is read as one value. The shapes are as many as the routes, never one per record.
 */
const SOME_VALUE = ':';
const routeWords = new WeakMap<RouteObject[], Set<string>>();
const guardsFound = new WeakMap<RouteObject[], Map<string, PageGuard[]>>();
function wordsOf(routes: RouteObject[]): Set<string> {
  const known = routeWords.get(routes);
  if (known) return known;
  const words = new Set<string>();
  const walk = (rs: RouteObject[]) => {
    for (const r of rs) {
      for (const w of (r.path ?? '').split('/')) if (w && !w.startsWith(':') && w !== '*') words.add(w);
      if (r.children) walk(r.children);
    }
  };
  walk(routes);
  routeWords.set(routes, words);
  return words;
}

/**
 * The guards on the way to a page (its path; the query and the hash do not change the page). Empty: the page sets none
 * of its own and its API decides per record — the record's module tells the page that links to it (e.g. `can.openJob`).
 */
export function pageGuards(to: string, routes: RouteObject[] = pageRoutes): PageGuard[] {
  const words = wordsOf(routes);
  const shape = to
    .split(/[?#]/)[0]
    .split('/')
    .map((w) => (!w || words.has(w) ? w : SOME_VALUE))
    .join('/');
  let found = guardsFound.get(routes);
  if (!found) guardsFound.set(routes, (found = new Map()));
  const known = found.get(shape);
  if (known) return known;
  const out: PageGuard[] = [];
  for (const m of matchRoutes(routes, shape) ?? []) {
    const el = m.route.element;
    if (!isValidElement(el)) continue;
    if (el.type === RequirePermission) {
      const { resource, action } = el.props as { resource: string; action: string };
      out.push({ resource, action });
    } else if (el.type === RequireGate) out.push({ gate: (el.props as { gate: AccessGate }).gate });
  }
  found.set(shape, out);
  return out;
}

/** Whether every guard on the way to `to` lets the reader through; `gate` answers a module's reach from its `/meta`. */
export function pageOpens(
  to: string,
  can: (resource: string, action: string) => boolean,
  gate: (g: AccessGate) => boolean,
  routes: RouteObject[] = pageRoutes,
): boolean {
  return pageGuards(to, routes).every((g) => ('gate' in g ? gate(g.gate) : can(g.resource, g.action)));
}

/** A gate's `/meta`, as a link needs it: its answer, still on its way, or failed. */
type MetaAnswer = Record<string, unknown> | 'pending' | 'error';
const metaAnswers = (rows: UseQueryResult<Record<string, unknown>>[]): MetaAnswer[] =>
  rows.map((r) => (r.isError ? 'error' : r.isPending ? 'pending' : (r.data ?? {})));
const CanOpenContext = createContext<((to: string) => boolean) | null>(null);

/**
 * «يفتح هذا الحساب الصفحة؟» for every link of the shell's pages [EP §4; HR §6], answered once for all of them: the same
 * grants `RequirePermission` reads (the API's, golden rule 1) and the same `/meta` answers `RequireGate` reads — while a
 * meta is still on its way the link waits as text; if it failed, the link stays (the page shows its own error, as
 * `RequireGate` lets it). The menu loads these metas already, so nothing is asked twice; the answer changes only when
 * the grants or a meta do.
 */
export function CanOpenProvider({ children }: { children: ReactNode }) {
  const { can } = useAuth();
  const metas = useQueries({
    queries: GATE_METAS.map((m) => ({
      queryKey: m.key,
      queryFn: () => get<Record<string, unknown>>(m.url),
      staleTime: 5 * 60_000,
    })),
    combine: metaAnswers,
  });
  const canOpen = useMemo(() => {
    const gate = (g: AccessGate) => {
      const rows = ACCESS_GATES[g].metas.map((m) => metas[GATE_METAS.indexOf(m)]);
      if (rows.includes('error')) return true;
      if (rows.includes('pending')) return false;
      return ACCESS_GATES[g].allow(rows as Record<string, unknown>[], can);
    };
    return (to: string) => pageOpens(to, can, gate);
  }, [can, metas]);
  return <CanOpenContext.Provider value={canOpen}>{children}</CanOpenContext.Provider>;
}

/** The shell's one answer (`CanOpenProvider`): call it once per page or list, then ask it per link. */
export function useCanOpen(): (to: string) => boolean {
  const canOpen = useContext(CanOpenContext);
  if (!canOpen) throw new Error('useCanOpen outside CanOpenProvider');
  return canOpen;
}

/**
 * A link to another page, or the same words without a link for a reader that page refuses — never a link that ends on
 * «ليست لديك صلاحية لهذه الصفحة» (QA-c). `textClassName` styles the words when they are not a link.
 */
export function PageLink({
  to,
  children,
  textClassName,
  ...rest
}: Omit<LinkProps, 'to'> & { to: string; children: ReactNode; textClassName?: string }) {
  const canOpen = useCanOpen();
  if (!canOpen(to)) return <span className={textClassName}>{children}</span>;
  return (
    <Link to={to} {...rest}>
      {children}
    </Link>
  );
}
