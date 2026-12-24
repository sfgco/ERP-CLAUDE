import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get, type Paged } from '@/lib/api';
import { usePrefs } from '@/lib/preferences';
import { auditModuleOptions, auditRecordRef, auditResourceLabel, type LabelMap } from '@/lib/auditLabels';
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
  TechCode,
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
  /** The record's reference number, found by the API (QA ADM-1); null when it has none. */
  documentNumber?: string | null;
  changedFields: string[];
  sensitive: boolean;
}

/** The action filter's two broad choices; any other value is one action. */
const ALL_BUT_VIEWS = '';
const ALL_ACTIONS = '*';

/**
 * Audit log viewer (golden rule 4). Append-only on the server; read-only here. Views of sensitive data stay logged;
 * the screen names actions, resources and fields in Arabic and hides «اطلاع» entries until asked (QA ERP-017). QA ADM-1
 * (owner 2026-12-24): each row also names its document by number (else a short internal id), and the stored codes of
 * the action and the resource stay beside their names in small text.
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
            // On a phone card the document's number shows without opening the details (QA ADM-1).
            primary={[0, 1, 2, 3, 4]}
            head={[
              t('admin.audit.when'),
              t('admin.audit.who'),
              t('admin.audit.action'),
              t('admin.audit.resource'),
              t('admin.audit.document'),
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
                  <div className="flex flex-wrap items-center gap-1">
                    <Badge tone={r.action === 'delete' ? 'red' : r.action === 'create' ? 'green' : 'blue'}>
                      {labels.actions[r.action] ?? r.action}
                    </Badge>
                    {r.sensitive && <Badge tone="amber">{t('audit.sensitive')}</Badge>}
                  </div>
                  <div className="mt-0.5">
                    <TechCode>{r.action}</TechCode>
                  </div>
                </Td>
                <Td className="text-xs">
                  <div>{auditResourceLabel(r.resource, labels.resources, labels.modules)}</div>
                  <div className="mt-0.5">
                    <TechCode>{r.resource}</TechCode>
                  </div>
                </Td>
                <Td className="text-xs">
                  <AuditRecordRef row={r} />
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

/** The document an entry is about: its number, else the short internal id in small text (QA ADM-1). */
function AuditRecordRef({ row }: { row: Row }) {
  const { t } = useTranslation();
  const ref = auditRecordRef(row);
  if (!ref) return <span className="text-slate-400">{t('admin.audit.noDocument')}</span>;
  if (ref.kind === 'number')
    return (
      <span dir="ltr" className="tabular break-all font-medium text-slate-800">
        {ref.text}
      </span>
    );
  return (
    <span className="text-slate-500">
      {t('admin.audit.internalId')} <TechCode title={row.resourceId}>{ref.text}</TechCode>
    </span>
  );
}
