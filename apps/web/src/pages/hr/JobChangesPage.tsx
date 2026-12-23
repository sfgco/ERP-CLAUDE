import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { HR_DASHBOARD_CHANGES_DAYS } from '@eayni/shared';
import { get } from '@/lib/api';
import { usePrefs } from '@/lib/preferences';
import { Badge, Card, EmptyState, PageHeader, QueryError, Spinner, Table, Td } from '@/shared/ui';
import { useHrLookups } from './_data';
import { TAP_PILL } from './_ui';

interface Row {
  _id: string;
  type: 'transfer' | 'promotion';
  at: string;
  effectiveDate?: string;
  employeeId: string;
  employee?: { fullNameAr: string; employeeNumber: string; departmentId?: string };
  reason?: string;
  actorName?: string;
}
const TYPES = ['', 'promotion', 'transfer'] as const;
const WINDOWS = [30, 90, 365];

/** «الترقيات والتغييرات الوظيفية» [HR §5 خامساً]: the job-history events behind the dashboard card, newest first. */
export function JobChangesPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const lk = useHrLookups();
  const [params, setParams] = useSearchParams();
  const type = (TYPES as readonly string[]).includes(params.get('type') ?? '') ? (params.get('type') ?? '') : '';
  const days = WINDOWS.includes(Number(params.get('days'))) ? Number(params.get('days')) : HR_DASHBOARD_CHANGES_DAYS;
  const q = useQuery({
    queryKey: ['hr', 'changes', type, days],
    queryFn: () => get<{ items: Row[]; total: number }>(`/hr/dashboard/changes?days=${days}${type ? `&type=${type}` : ''}`),
  });
  const set = (ty: string, d: number) => setParams({ ...(ty ? { type: ty } : {}), days: String(d) });
  const pill = (active: boolean) => `rounded-md px-2.5 py-1.5 ${TAP_PILL} ${active ? 'bg-brand-700 text-white' : 'text-slate-600'}`;
  return (
    <>
      <PageHeader
        title={t('hr.changes.title')}
        subtitle={t('hr.changes.hint')}
        actions={
          <>
            <div className="flex rounded-lg border border-slate-200 p-0.5 text-xs max-md:flex-wrap">
              {TYPES.map((ty) => (
                <button key={ty || 'all'} type="button" aria-pressed={type === ty} onClick={() => set(ty, days)} className={pill(type === ty)}>
                  {ty ? t(`hr.changes.types.${ty}`) : t('common.all')}
                </button>
              ))}
            </div>
            <div className="flex rounded-lg border border-slate-200 p-0.5 text-xs max-md:flex-wrap">
              {WINDOWS.map((w) => (
                <button key={w} type="button" aria-pressed={days === w} onClick={() => set(type, w)} className={`${pill(days === w)} tabular`}>
                  {t('hr.changes.lastDays', { days: w })}
                </button>
              ))}
            </div>
          </>
        }
      />
      <Card>
        {q.isError ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : q.isLoading ? (
          <Spinner />
        ) : !q.data?.items.length ? (
          <EmptyState title={t('hr.changes.empty')} />
        ) : (
          <Table head={[t('hr.employee'), t('admin.users.department'), t('hr.changes.type'), t('hr.changes.effectiveDate'), t('hr.changes.reason'), t('hr.changes.by')]}>
            {q.data.items.map((r) => (
              <tr key={r._id}>
                <Td>
                  <Link to={`/hr/employees/${r.employeeId}`} className="font-medium text-brand-800 hover:underline">
                    {r.employee?.fullNameAr ?? lk.employeeName(r.employeeId)}
                  </Link>
                  <div className="text-xs tabular text-slate-500">{r.employee?.employeeNumber}</div>
                </Td>
                <Td className="text-xs">{lk.deptName(r.employee?.departmentId)}</Td>
                <Td>
                  <Badge tone={r.type === 'promotion' ? 'green' : 'blue'}>{t(`hr.changes.types.${r.type}`)}</Badge>
                </Td>
                <Td className="tabular text-xs">{formatDate(r.effectiveDate ?? r.at)}</Td>
                <Td dir="auto" className="text-xs">
                  {r.reason ?? '—'}
                </Td>
                <Td className="text-xs">{r.actorName ?? '—'}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
