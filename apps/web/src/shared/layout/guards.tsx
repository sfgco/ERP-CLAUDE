import { isValidElement, type ReactNode } from 'react';
import {
  Link,
  Navigate,
  Outlet,
  matchRoutes,
  useLocation,
  type LinkProps,
  type RouteObject,
} from 'react-router';
import { useQueries } from '@tanstack/react-query';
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

/** Matching walks the whole tree, so each page's guards are kept once found; a record id does not change the page. */
const guardsFound = new WeakMap<RouteObject[], Map<string, PageGuard[]>>();

/**
 * The guards on the way to a page (its path; the query and the hash do not change the page). Empty: the page sets none
 * of its own and its API decides per record — the record's module tells the page that links to it (e.g. `can.openJob`).
 */
export function pageGuards(to: string, routes: RouteObject[] = pageRoutes): PageGuard[] {
  const path = to.split(/[?#]/)[0].replace(/\/[0-9a-f]{24}(?=\/|$)/gi, '/0');
  let found = guardsFound.get(routes);
  if (!found) guardsFound.set(routes, (found = new Map()));
  const known = found.get(path);
  if (known) return known;
  const out: PageGuard[] = [];
  for (const m of matchRoutes(routes, path) ?? []) {
    const el = m.route.element;
    if (!isValidElement(el)) continue;
    if (el.type === RequirePermission) {
      const { resource, action } = el.props as { resource: string; action: string };
      out.push({ resource, action });
    } else if (el.type === RequireGate) out.push({ gate: (el.props as { gate: AccessGate }).gate });
  }
  found.set(path, out);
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

/**
 * «يفتح هذا الحساب الصفحة؟» for the links of a page [EP §4; HR §6]: the same grants `RequirePermission` reads (the
 * API's, golden rule 1) and the same `/meta` answers `RequireGate` reads — while a meta is still on its way the link
 * waits as text; if it failed, the link stays (the page shows its own error, as `RequireGate` lets it). The menu loads
 * these metas already, so nothing is asked twice.
 */
export function useCanOpen(): (to: string) => boolean {
  const { can } = useAuth();
  const metas = useQueries({
    queries: GATE_METAS.map((m) => ({
      queryKey: m.key,
      queryFn: () => get<Record<string, unknown>>(m.url),
      staleTime: 5 * 60_000,
    })),
  });
  const answer = (gate: AccessGate) => {
    const g = ACCESS_GATES[gate];
    const rows = g.metas.map((m) => metas[GATE_METAS.indexOf(m)]);
    if (rows.some((r) => r.isError)) return true;
    if (rows.some((r) => r.isPending)) return false;
    return g.allow(
      rows.map((r) => r.data ?? {}),
      can,
    );
  };
  return (to) => pageOpens(to, can, answer);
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
