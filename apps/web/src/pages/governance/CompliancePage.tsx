import { useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get } from '@/lib/api';
import { Card, EmptyState, Field, Input, PageHeader, QueryError, Spinner, Table, Td } from '@/shared/ui';
import { ReaderOnly } from './_ui';
import { EmployeesTable } from './HubPages';

/**
 * «لوحة تحكم شاملة لمتابعة التزام الإدارات والموظفين» [GOV §1.3; plan §9.2]: per department, then its employees — tasks
 * done and not done, late work, notes, notices and the count of warnings; no attendance (GOV-r (b), DECISIONS §34).
 */
export interface ComplianceRow {
  _id: string;
  code: string;
  nameAr: string;
  headcount: number;
  tasksOpen: number;
  tasksLate: number;
  tasksDone: number;
  govTasksOpen: number;
  govTasksLate: number;
  govTasksDone: number;
  actionsLate: number;
  notesOpen: number;
  unreadNotices: number;
  ticketsLate: number;
  warnings: number;
}
type Row = ComplianceRow;
const COLS: (keyof Row)[] = ['headcount', 'tasksDone', 'tasksOpen', 'tasksLate', 'govTasksDone', 'govTasksOpen', 'govTasksLate', 'actionsLate', 'notesOpen', 'unreadNotices', 'ticketsLate', 'warnings'];
/** What a reader should notice: late work, open notes and unread notices. */
export const alarming = (k: string) => /Late$/.test(k) || k === 'notesOpen' || k === 'unreadNotices';
/** A department's phone card: its name, its headcount, what a reader should notice and the warnings (DECISIONS §46 M8). */
export const complianceCardColumns = (cols: readonly string[]) => [0, ...cols.flatMap((c, i) => (c === 'headcount' || c === 'warnings' || alarming(c) ? [i + 1] : []))];
const nf = new Intl.NumberFormat('ar-SA');

export function GovCompliancePage() {
  const { t } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    setSp(n, { replace: true });
  };
  const from = sp.get('from') ?? '';
  const to = sp.get('to') ?? '';
  const chosen = sp.get('departmentId') ?? '';
  const q = useQuery({ queryKey: ['governance', 'compliance', from, to], queryFn: () => get<{ from: string; to: string; items: Row[] }>(`/governance/compliance?${new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString()}`) });
  const dept = q.data?.items.find((d) => d._id === chosen);
  return (
    <ReaderOnly>
      <div className="space-y-4">
        <PageHeader title={t('gov.compliance.title')} subtitle={t('gov.compliance.subtitle')} />
        <Card>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('gov.hub.from')}>
              <Input type="date" value={from} onChange={(e) => set('from', e.target.value)} />
            </Field>
            <Field label={t('gov.hub.to')}>
              <Input type="date" value={to} onChange={(e) => set('to', e.target.value)} />
            </Field>
          </div>
          {q.data && <p className="mt-2 text-sm text-slate-500">{t('gov.compliance.range', { from: q.data.from, to: q.data.to })}</p>}
        </Card>
        {q.isLoading ? (
          <Spinner />
        ) : q.error ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : !q.data?.items.length ? (
          <EmptyState title={t('gov.hub.empty')} />
        ) : (
          <Card>
            <Table primary={complianceCardColumns(COLS)} head={[t('gov.hub.department'), ...COLS.map((c) => t(`gov.compliance.cols.${c}`))]}>
              {q.data.items.map((d) => (
                <tr key={d._id} className={d._id === chosen ? 'bg-brand-50' : ''}>
                  <Td className="min-w-36">
                    <button type="button" className="min-h-11 text-start text-brand-700 hover:underline" onClick={() => set('departmentId', d._id === chosen ? '' : d._id)}>
                      {d.nameAr}
                    </button>
                  </Td>
                  {COLS.map((c) => (
                    <Td key={c} className={alarming(c) && Number(d[c]) ? 'font-semibold text-red-700' : ''}>
                      {nf.format(Number(d[c]))}
                    </Td>
                  ))}
                </tr>
              ))}
            </Table>
            <p className="mt-2 text-sm text-slate-500">{t('gov.compliance.pickHint')}</p>
          </Card>
        )}
        {dept && (
          <section className="space-y-2">
            <h2 className="text-lg font-semibold">{t('gov.compliance.employeesOf', { name: dept.nameAr })}</h2>
            <EmployeesTable departmentId={dept._id} from={q.data?.from} to={q.data?.to} />
          </section>
        )}
      </div>
    </ReaderOnly>
  );
}
