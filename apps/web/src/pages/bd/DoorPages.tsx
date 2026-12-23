import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get } from '@/lib/api';
import { Alert, Card, EmptyState, Field, Input, PageHeader, QueryError, Select, Spinner, Table, Td, activeFilterCount } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { EmployeesTable, FACTS, ReportRunner, deptCardColumns, lateKey, type Report } from '../governance/HubPages';
import { useBdMeta } from './_data';
import { BdDoorOnly, FILTER_CARD, TAP } from './_ui';

/**
 * BD's door «صلاحية الاطلاع على الإدارات» [BD §1, §1.1, §2; answers b, c, f; plan §11]. Everything here is read: the API
 * shows only what §2 lists and leaves out personal data, salaries and Legal's requests before anything reaches the page.
 * Governance's report runner and employees table, through BD's door (`/bd`).
 */
type Facts = Record<(typeof FACTS)[number], number>;
interface DeptRow extends Facts {
  _id: string;
  code: string;
  nameAr: string;
  reports: number;
  dataAr: string | null;
}
interface Dept extends Facts {
  _id: string;
  code: string;
  nameAr: string;
  reports: Report[];
  noticeAr: string | null;
  dataAr: string | null;
}
const nf = new Intl.NumberFormat('ar-SA');

export function BdDepartmentsPage() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['bd', 'door', 'departments'], queryFn: () => get<{ items: DeptRow[] }>('/bd/departments') });
  return (
    <BdDoorOnly noAccessAr={t('bd.door.noAccess')}>
      <div className="space-y-4">
        <PageHeader title={t('bd.door.title')} subtitle={t('bd.door.subtitle')} />
        <Alert kind="info">{t('bd.door.rules')}</Alert>
        {q.isLoading ? (
          <Spinner />
        ) : q.error ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : !q.data?.items.length ? (
          <EmptyState title={t('bd.door.empty')} />
        ) : (
          <Card>
            {/* On a phone the card shows the headcount and the four late counts (DECISIONS §46 M8). */}
            <Table primary={deptCardColumns(2)} head={[t('bd.door.department'), t('bd.door.data'), ...FACTS.map((f) => t(`gov.hub.facts.${f}`)), t('bd.door.reports')]}>
              {q.data.items.map((d) => (
                <tr key={d._id}>
                  <Td className="min-w-36">
                    <Link className="text-brand-700 hover:underline" to={`/bd/departments/${d.code}`}>
                      {d.nameAr}
                    </Link>
                  </Td>
                  <Td className="min-w-48 text-sm text-slate-600">{d.dataAr ?? '—'}</Td>
                  {FACTS.map((f) => (
                    <Td key={f} className={lateKey(f) && d[f] ? 'font-semibold text-red-700' : ''}>
                      {nf.format(d[f])}
                    </Td>
                  ))}
                  <Td>{nf.format(d.reports)}</Td>
                </tr>
              ))}
            </Table>
          </Card>
        )}
      </div>
    </BdDoorOnly>
  );
}

export function BdDepartmentPage() {
  const { t } = useTranslation();
  const { code = '' } = useParams();
  const q = useQuery({ queryKey: ['bd', 'door', 'department', code], queryFn: () => get<Dept>(`/bd/departments/${encodeURIComponent(code)}`) });
  return (
    <BdDoorOnly noAccessAr={t('bd.door.noAccess')}>
      <div className="space-y-4">
        {q.isLoading ? (
          <Spinner />
        ) : q.error ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : (
          q.data && (
            <>
              <PageHeader title={q.data.nameAr} subtitle={q.data.dataAr ? t('bd.door.dataOf', { data: q.data.dataAr }) : t('bd.door.departmentSubtitle')} />
              {q.data.noticeAr && <Alert kind="info">{q.data.noticeAr}</Alert>}
              <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
                {FACTS.map((f) => (
                  <Card key={f} className={lateKey(f) && q.data[f] ? 'border-red-300 bg-red-50' : ''}>
                    <p className="text-sm text-slate-600">{t(`gov.hub.facts.${f}`)}</p>
                    <p className="mt-1 text-2xl font-semibold">{nf.format(q.data[f])}</p>
                  </Card>
                ))}
              </div>
              <Link className={`text-brand-700 hover:underline ${TAP}`} to={`/bd/employees?departmentId=${q.data._id}`}>
                {t('bd.door.openEmployees')}
              </Link>
              <ReportRunner reports={q.data.reports} base="/bd" />
            </>
          )
        )}
      </div>
    </BdDoorOnly>
  );
}

/** «الموارد البشرية — الهيكل التنظيمي، أداء الموظفين»: no salary, no contact data (answer c). */
export function BdEmployeesPage() {
  const { t } = useTranslation();
  const meta = useBdMeta();
  const [sp, setSp] = useSearchParams();
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    n.delete('page');
    setSp(n, { replace: true });
  };
  const [text, setText] = useState(sp.get('q') ?? '');
  return (
    <BdDoorOnly noAccessAr={t('bd.door.noAccess')}>
      <div className="space-y-4">
        <PageHeader title={t('bd.door.employeesTitle')} subtitle={t('bd.door.employeesSubtitle')} />
        {/* On a phone the filters fold behind the filter button (DECISIONS §46 M1, M8). */}
        <Card className={FILTER_CARD}>
          <FilterBar
            className="grid gap-3 sm:grid-cols-4"
            active={activeFilterCount(sp)}
            onClear={() => {
              setText('');
              setSp({}, { replace: true });
            }}
          >
            <Field label={t('bd.door.department')}>
              <Select value={sp.get('departmentId') ?? ''} onChange={(e) => set('departmentId', e.target.value)}>
                <option value="">{t('bd.common.all')}</option>
                {(meta.data?.departments ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.nameAr}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('bd.common.search')}>
              <Input value={text} onChange={(e) => setText(e.target.value)} onBlur={() => set('q', text.trim())} onKeyDown={(e) => e.key === 'Enter' && set('q', text.trim())} />
            </Field>
            <Field label={t('bd.common.from')}>
              <Input type="date" value={sp.get('from') ?? ''} onChange={(e) => set('from', e.target.value)} />
            </Field>
            <Field label={t('bd.common.to')}>
              <Input type="date" value={sp.get('to') ?? ''} onChange={(e) => set('to', e.target.value)} />
            </Field>
          </FilterBar>
        </Card>
        <EmployeesTable base="/bd" departmentId={sp.get('departmentId') ?? undefined} q={sp.get('q') ?? undefined} from={sp.get('from') ?? undefined} to={sp.get('to') ?? undefined} page={Number(sp.get('page') ?? 1)} />
      </div>
    </BdDoorOnly>
  );
}
