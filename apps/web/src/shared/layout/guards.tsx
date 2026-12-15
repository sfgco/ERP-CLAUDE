import { Navigate, Outlet, useLocation } from 'react-router';
import { useQueries } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/lib/auth';
import { get } from '@/lib/api';
import { ACCESS_GATES, type AccessGate } from '@/lib/accessGates';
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
