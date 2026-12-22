import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get, type Paged } from '@/lib/api';
import { usePrefs } from '@/lib/preferences';
import { auditModuleOptions, auditResourceLabel, type LabelMap } from '@/lib/auditLabels';
import {
  Badge,
  Button,
  Card,
  Field,
  PageHeader,
  QueryError,
  Select,
  Spinner,
  Table,
  Td,
  activeFilterCount,
} from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';

interface Row {
  _id: string;
  at: string;
  actorEmail?: string;
  system: boolean;
  action: string;
  resource: string;
  resourceId?: string;
  changedFields: string[];
  sensitive: boolean;
}

/** The action filter's two broad choices; any other value is one action. */
const ALL_BUT_VIEWS = '';
const ALL_ACTIONS = '*';

/**
 * Audit log viewer (golden rule 4). Append-only on the server; read-only here. Views of sensitive data stay logged;
 * the screen names actions, resources and fields in Arabic and hides «اطلاع» entries until asked (QA ERP-017).
 */
export function AuditPage() {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const [modules, setModules] = useState('');
  const [action, setAction] = useState(ALL_BUT_VIEWS);
  const [page, setPage] = useState(1);
  const labels = useMemo(() => {
    const map = (key: string) => t(`admin.audit.${key}`, { returnObjects: true }) as LabelMap;
    return {
      actions: map('actions'),
      modules: map('modules'),
      resources: map('resourceNames'),
      fields: map('fieldNames'),
    };
  }, [t]);
  const moduleOptions = useMemo(() => auditModuleOptions(labels.modules), [labels.modules]);
  const params = new URLSearchParams({ limit: '50', page: String(page) });
  if (modules) params.set('module', modules);
  if (action === ALL_BUT_VIEWS) params.set('excludeAction', 'view');
  else if (action !== ALL_ACTIONS) params.set('action', action);
  const q = useQuery({
    queryKey: ['audit', modules, action, page],
    queryFn: () => get<Paged<Row>>(`/audit?${params.toString()}`),
  });
  const pages = Math.max(1, Math.ceil((q.data?.total ?? 0) / 50));
  const filter = (set: (v: string) => void) => (e: { target: { value: string } }) => {
    setPage(1);
    set(e.target.value);
  };
  return (
    <>
      <PageHeader title={t('admin.audit.title')} />
      <Card>
        {/* On a phone the two filters fold behind the filter button [DECISIONS §46 M9]; "all but views" is the default. */}
        <FilterBar
          className="mb-3 grid gap-3 sm:grid-cols-2 lg:max-w-2xl"
          // «كل الإجراءات» only widens the default (the views too), so it is not counted as a filter (M2's rule).
          active={activeFilterCount(
            { modules, action: action === ALL_ACTIONS ? '' : action },
            { defaults: { action: ALL_BUT_VIEWS } },
          )}
          onClear={() => {
            setPage(1);
            setModules('');
            setAction(ALL_BUT_VIEWS);
          }}
        >
          <Field label={t('admin.audit.module')}>
            <Select value={modules} onChange={filter(setModules)}>
              <option value="">{t('admin.audit.allModules')}</option>
              {moduleOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('admin.audit.actionFilter')}>
            <Select value={action} onChange={filter(setAction)}>
              <option value={ALL_BUT_VIEWS}>{t('admin.audit.allButViews')}</option>
              <option value={ALL_ACTIONS}>{t('admin.audit.allActions')}</option>
              {Object.entries(labels.actions).map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
        </FilterBar>
        {q.isError ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : q.isLoading ? (
          <Spinner />
        ) : (
          <Table
            head={[
              t('admin.audit.when'),
              t('admin.audit.who'),
              t('admin.audit.action'),
              t('admin.audit.resource'),
              t('admin.audit.changed'),
            ]}
          >
            {q.data?.items.map((r) => (
              <tr key={r._id}>
                <Td className="tabular text-xs">{formatDateTime(r.at)}</Td>
                <Td className="text-xs">
                  {r.system ? t('admin.audit.system') : <span dir="ltr">{r.actorEmail}</span>}
                </Td>
                <Td>
                  <Badge tone={r.action === 'delete' ? 'red' : r.action === 'create' ? 'green' : 'blue'}>
                    {labels.actions[r.action] ?? r.action}
                  </Badge>
                  {r.sensitive && <Badge tone="amber">{t('audit.sensitive')}</Badge>}
                </Td>
                {/* The stored code and the record id stay one hover away for whoever traces a record. */}
                <Td className="text-xs" title={[r.resource, r.resourceId].filter(Boolean).join(' · ')}>
                  {auditResourceLabel(r.resource, labels.resources, labels.modules)}
                </Td>
                <Td className="text-xs text-slate-600">
                  {r.changedFields.map((f, i) => (
                    <span key={f}>
                      {i > 0 && t('common.listSeparator')}
                      {labels.fields[f] ?? (
                        <code dir="ltr" className="text-slate-500">
                          {f}
                        </code>
                      )}
                    </span>
                  ))}
                </Td>
              </tr>
            ))}
          </Table>
        )}
        <div className="mt-3 flex items-center justify-between text-sm text-slate-600">
          <span>{t('common.page', { page, pages })}</span>
          <div className="flex gap-2">
            <Button variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              {t('common.prev')}
            </Button>
            <Button variant="secondary" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
              {t('common.next')}
            </Button>
          </div>
        </div>
      </Card>
    </>
  );
}
