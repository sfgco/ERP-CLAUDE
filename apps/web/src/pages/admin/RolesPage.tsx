import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Card, PageHeader, Spinner, QueryError, TechCode } from '@/shared/ui';
import { auditResourceLabel, type LabelMap } from '@/lib/auditLabels';
import { useRoles } from './_shared';

/**
 * Read-only view of the permission matrix (resource × action × scope). Editing arrives with the HR admin screens. QA ADM-2
 * (owner 2026-12-24): every role, resource and action is named in Arabic — a resource by the audit log's names, so one
 * code reads the same on both screens — with its code beside it in small text.
 */
export function RolesPage() {
  const { t } = useTranslation();
  const roles = useRoles();
  const labels = useMemo(() => {
    const map = (key: string) => t(key, { returnObjects: true }) as LabelMap;
    return {
      resources: map('admin.audit.resourceNames'),
      modules: map('admin.audit.modules'),
      actions: map('admin.roles.actions'),
    };
  }, [t]);
  return (
    <>
      <PageHeader title={t('admin.roles.title')} />
      {roles.isError ? (
        <QueryError error={roles.error} onRetry={() => roles.refetch()} />
      ) : roles.isLoading ? (
        <Spinner />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {roles.data?.items.map((r) => (
            <Card
              key={r.code}
              title={
                <span>
                  {r.nameAr} <TechCode>{r.code}</TechCode>
                </span>
              }
              actions={r.system && <Badge>{t('admin.roles.system')}</Badge>}
            >
              {r.grants.length === 0 ? (
                <p className="text-sm text-slate-500">{t('common.empty')}</p>
              ) : (
                <ul className="space-y-1 text-sm">
                  {r.grants.map((g, i) => (
                    <li
                      key={i}
                      className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 py-1 last:border-0"
                    >
                      <span className="min-w-0">
                        <span className="text-slate-800">
                          {auditResourceLabel(g.resource, labels.resources, labels.modules)}
                        </span>{' '}
                        <TechCode>{g.resource}</TechCode>
                      </span>
                      <span className="flex flex-wrap gap-1">
                        {g.actions.map((a) => (
                          <Badge key={a} tone="blue">
                            <span className="flex items-center gap-1">
                              {labels.actions[a] ?? a}
                              <TechCode>{a}</TechCode>
                            </span>
                          </Badge>
                        ))}
                        <Badge tone="brand">{t(`admin.roles.scopes.${g.scope}`)}</Badge>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
