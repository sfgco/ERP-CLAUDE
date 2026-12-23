import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api, get, post } from '@/lib/api';
import { usePrefs } from '@/lib/preferences';
import { Alert, Button, Card, EmptyState, Field, Input, PageHeader, QueryError, Select, Spinner, Table, Td, activeFilterCount } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { useGovMeta } from './_data';
import { FILTER_CARD, ReaderOnly, TAP, reason } from './_ui';

/**
 * The read-only hub «الاطلاع على الإدارات / الموظفين / التقارير» [GOV §1.1, §2; answer b; plan §10]. Everything here is
 * read: the API leaves out Legal's reports, the accounts and every personal-data column before anything reaches the page.
 */
interface Facts {
  headcount: number;
  hrRequestsOpen: number;
  hrRequestsLate: number;
  ticketsOpen: number;
  ticketsLate: number;
  tasksOpen: number;
  tasksLate: number;
  govTasksOpen: number;
  govTasksLate: number;
  notesOpen: number;
}
interface DeptRow extends Facts {
  _id: string;
  code: string;
  nameAr: string;
  reports: number;
}
export interface Report {
  resource: string;
  labelAr: string;
  departmentCode: string;
  departmentNameAr: string;
  fields: { key: string; labelAr: string }[];
  omitted: number;
}
interface Dept extends Facts {
  _id: string;
  code: string;
  nameAr: string;
  reports: Report[];
  noticeAr: string | null;
}
const nf = new Intl.NumberFormat('ar-SA');
export const FACTS: (keyof Facts)[] = ['headcount', 'tasksOpen', 'tasksLate', 'ticketsOpen', 'ticketsLate', 'hrRequestsOpen', 'hrRequestsLate', 'govTasksOpen', 'govTasksLate', 'notesOpen'];
export const lateKey = (k: string) => /Late$/.test(k);
/**
 * A phone card of a departments' board: the department, its headcount and the late counts (DECISIONS §46 M8); `first` is
 * the index of the first fact column (Business Development's board has its «البيانات» column before them).
 */
export const deptCardColumns = (first: number) => [0, ...FACTS.flatMap((f, i) => (f === 'headcount' || lateKey(f) ? [i + first] : []))];

export function GovDepartmentsPage() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['governance', 'hub', 'departments'], queryFn: () => get<{ items: DeptRow[] }>('/governance/departments') });
  return (
    <ReaderOnly>
      <div className="space-y-4">
        <PageHeader title={t('gov.hub.title')} subtitle={t('gov.hub.subtitle')} />
        {q.isLoading ? (
          <Spinner />
        ) : q.error ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : !q.data?.items.length ? (
          <EmptyState title={t('gov.hub.empty')} />
        ) : (
          <Card>
            {/* On a phone the card shows the headcount and the four late counts (DECISIONS §46 M8). */}
            <Table primary={deptCardColumns(1)} head={[t('gov.hub.department'), ...FACTS.map((f) => t(`gov.hub.facts.${f}`)), t('gov.hub.reports')]}>
              {q.data.items.map((d) => (
                <tr key={d._id}>
                  <Td className="min-w-36">
                    <Link className="text-brand-700 hover:underline" to={`/governance/departments/${d.code}`}>
                      {d.nameAr}
                    </Link>
                  </Td>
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
    </ReaderOnly>
  );
}

export function GovDepartmentPage() {
  const { t } = useTranslation();
  const { code = '' } = useParams();
  const q = useQuery({ queryKey: ['governance', 'hub', 'department', code], queryFn: () => get<Dept>(`/governance/departments/${encodeURIComponent(code)}`) });
  return (
    <ReaderOnly>
      <div className="space-y-4">
        {q.isLoading ? (
          <Spinner />
        ) : q.error ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : (
          q.data && (
            <>
              <PageHeader title={q.data.nameAr} subtitle={t('gov.hub.departmentSubtitle')} />
              {q.data.noticeAr && <Alert kind="info">{q.data.noticeAr}</Alert>}
              <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
                {FACTS.map((f) => (
                  <Card key={f} className={lateKey(f) && q.data[f] ? 'border-red-300 bg-red-50' : ''}>
                    <p className="text-sm text-slate-600">{t(`gov.hub.facts.${f}`)}</p>
                    <p className="mt-1 text-2xl font-semibold">{nf.format(q.data[f])}</p>
                  </Card>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <Link className={`text-brand-700 hover:underline ${TAP}`} to={`/governance/employees?departmentId=${q.data._id}`}>
                  {t('gov.hub.openEmployees')}
                </Link>
                <span className="text-slate-300">·</span>
                <Link className={`text-brand-700 hover:underline ${TAP}`} to={`/governance/log?departmentId=${q.data._id}`}>
                  {t('gov.hub.openLog')}
                </Link>
              </div>
              <ReportRunner reports={q.data.reports} />
            </>
          )
        )}
      </div>
    </ReaderOnly>
  );
}

interface Preview {
  header: string[];
  columns: { key: string; labelAr: string; kind?: string }[];
  rows: unknown[][];
  total: number;
  omitted: number;
}

/**
 * «الاطلاع على التقارير» and «تصدير التقارير — Excel وPDF»: a department's own report, read-only, without personal data.
 * `base` is the door it runs through: Governance's, or Business Development's with its own reader rules (bd-b1, port P2).
 */
export function ReportRunner({ reports, base = '/governance' }: { reports: Report[]; base?: string }) {
  const { t } = useTranslation();
  const { formatDate, formatDateTime } = usePrefs();
  const [sp, setSp] = useSearchParams();
  const resource = sp.get('report') ?? '';
  const report = reports.find((r) => r.resource === resource);
  const [fields, setFields] = useState<string[]>([]);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    setFields(report ? report.fields.map((f) => f.key) : []);
  }, [report]);
  // A refused preview's message goes as soon as the fields or the period change (owner's walk 2026-12-09, point 4).
  useEffect(() => setError(''), [from, to, fields]);
  const body = (format: 'preview' | 'xlsx' | 'pdf') => ({ fields, filters: { ...(from ? { from } : {}), ...(to ? { to } : {}) }, format, limit: format === 'preview' ? 200 : 5000 });
  const preview = useMutation({ mutationFn: () => post<Preview>(`${base}/reports/${encodeURIComponent(resource)}`, body('preview')), onError: (e) => setError(reason(e)), onSuccess: () => setError('') });
  const download = async (format: 'xlsx' | 'pdf') => {
    try {
      const res = await api<Response>(`${base}/reports/${encodeURIComponent(resource)}`, { method: 'POST', body: body(format), raw: true });
      const blob = await res.blob();
      const url = URL.createObjectURL(format === 'pdf' ? new Blob([blob], { type: 'text/html' }) : blob);
      if (format === 'pdf') window.open(url, '_blank', 'noopener');
      else {
        const a = document.createElement('a');
        a.href = url;
        a.download = `${resource}.xlsx`;
        a.click();
      }
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setError('');
    } catch (e) {
      setError(reason(e));
    }
  };
  const show = (v: unknown, kind?: string) => {
    if (v === null || v === undefined || v === '') return '—';
    if (kind === 'date') return formatDate(String(v));
    if (kind === 'datetime') return formatDateTime(String(v));
    if (kind === 'money' && typeof v === 'number') return new Intl.NumberFormat('ar-SA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
    return typeof v === 'object' ? JSON.stringify(v) : String(v);
  };
  if (!reports.length) return <EmptyState title={t('gov.hub.noReports')} />;
  return (
    <Card>
      <h2 className="mb-3 text-lg font-semibold">{t('gov.hub.reportsTitle')}</h2>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t('gov.hub.report')}>
          <Select value={resource} onChange={(e) => setSp(e.target.value ? { report: e.target.value } : {}, { replace: true })}>
            <option value="">{t('gov.hub.chooseReport')}</option>
            {reports.map((r) => (
              <option key={r.resource} value={r.resource}>
                {r.labelAr}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('gov.hub.from')}>
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label={t('gov.hub.to')}>
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </div>
      {report && (
        <div className="mt-3 space-y-3">
          {report.omitted > 0 && <Alert kind="info">{t('gov.hub.omitted', { count: report.omitted, n: nf.format(report.omitted) })}</Alert>}
          <fieldset>
            <legend className="mb-1 text-sm font-medium text-slate-700">{t('gov.hub.fields')}</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {report.fields.map((f) => (
                <label key={f.key} className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" checked={fields.includes(f.key)} onChange={(e) => setFields((x) => (e.target.checked ? [...x, f.key] : x.filter((k) => k !== f.key)))} />
                  {f.labelAr}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => preview.mutate()} disabled={!fields.length || preview.isPending}>
              {t('gov.hub.preview')}
            </Button>
            <Button variant="secondary" onClick={() => void download('xlsx')} disabled={!fields.length}>
              {t('gov.hub.excel')}
            </Button>
            <Button variant="secondary" onClick={() => void download('pdf')} disabled={!fields.length}>
              {t('gov.hub.pdf')}
            </Button>
          </div>
          {error && <Alert kind="error">{error}</Alert>}
          {preview.data && preview.data.rows.length === 0 && <EmptyState title={t('gov.hub.noRows')} />}
          {preview.data && preview.data.rows.length > 0 && (
            <>
              <Table head={preview.data.header}>
                {preview.data.rows.map((row, i) => (
                  <tr key={i}>
                    {row.map((v, j) => (
                      <Td key={j}>{show(v, preview.data!.columns[j]?.kind)}</Td>
                    ))}
                  </tr>
                ))}
              </Table>
              <p className="text-sm text-slate-500">{t('gov.hub.rowsShown', { shown: preview.data.rows.length, total: preview.data.total })}</p>
            </>
          )}
        </div>
      )}
    </Card>
  );
}

// ---- Employees ---------------------------------------------------------------------------------------------------------
export interface EmployeeRow {
  _id: string;
  employeeNumber: string;
  fullNameAr: string;
  departmentNameAr: string;
  positionAr: string;
  statusAr: string;
  govTasksOpen: number;
  govTasksLate: number;
  govTasksDone: number;
  actionsOpen: number;
  actionsLate: number;
  tasksOpen: number;
  tasksLate: number;
  tasksDone: number;
  unreadNotices: number;
  /** Governance only: the count of warnings delivered, never their details (GOV-r (b)). */
  warnings?: number;
  /** Business Development only: Governance reads no attendance (GOV-r (b)). */
  lateDays?: number;
  absentDays?: number;
  missingPunchDays?: number;
}
interface EmployeesAnswer {
  items: EmployeeRow[];
  total: number;
  page: number;
  limit: number;
  from: string;
  to: string;
  attendance: boolean;
  warnings: boolean;
}
const EMP_TASKS: (keyof EmployeeRow)[] = ['govTasksOpen', 'govTasksLate', 'govTasksDone', 'actionsOpen', 'actionsLate', 'tasksOpen', 'tasksLate', 'tasksDone', 'unreadNotices'];
const EMP_ATTENDANCE: (keyof EmployeeRow)[] = ['lateDays', 'absentDays', 'missingPunchDays'];
/** The columns the API answered: the warnings count for Governance, the attendance counts for Business Development. */
export const employeeFacts = (d: Pick<EmployeesAnswer, 'attendance' | 'warnings'>): (keyof EmployeeRow)[] => [
  ...EMP_TASKS,
  ...(d.warnings ? (['warnings'] as const) : []),
  ...(d.attendance ? EMP_ATTENDANCE : []),
];

export function EmployeesTable({ departmentId, from, to, q, page = 1, base = '/governance', onPage }: { departmentId?: string; from?: string; to?: string; q?: string; page?: number; base?: string; onPage?: (page: number) => void }) {
  const { t } = useTranslation();
  const params = new URLSearchParams({ ...(departmentId ? { departmentId } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}), ...(q ? { q } : {}), page: String(page), limit: '50' });
  const list = useQuery({ queryKey: [base, 'hub', 'employees', params.toString()], queryFn: () => get<EmployeesAnswer>(`${base}/employees?${params.toString()}`) });
  if (list.isLoading) return <Spinner />;
  if (list.error) return <QueryError error={list.error} onRetry={() => list.refetch()} />;
  if (!list.data?.items.length) return <EmptyState title={t('gov.hub.noEmployees')} />;
  const EMP_FACTS = employeeFacts(list.data);
  const pages = Math.max(1, Math.ceil(list.data.total / (list.data.limit || 50)));
  return (
    <Card>
      <Table primary={[0, 1, 3, ...EMP_FACTS.flatMap((f, i) => (/Late|Days$/.test(f) ? [i + 4] : []))]} head={[t('gov.hub.employee'), t('gov.hub.department'), t('gov.hub.position'), t('gov.hub.status'), ...EMP_FACTS.map((f) => t(`gov.hub.empFacts.${f}`))]}>
        {list.data.items.map((e) => (
          <tr key={e._id}>
            <Td className="min-w-40">
              {e.fullNameAr}
              <bdi dir="ltr" className="block font-mono text-xs text-slate-500">
                {e.employeeNumber}
              </bdi>
            </Td>
            <Td>{e.departmentNameAr}</Td>
            <Td>{e.positionAr || '—'}</Td>
            <Td>{e.statusAr}</Td>
            {EMP_FACTS.map((f) => (
              <Td key={f} className={/Late|Days$/.test(f) && Number(e[f]) ? 'font-semibold text-red-700' : ''}>
                {nf.format(Number(e[f] ?? 0))}
              </Td>
            ))}
          </tr>
        ))}
      </Table>
      <p className="mt-2 text-sm text-slate-500">{t(list.data.attendance ? 'gov.hub.employeesNote' : 'gov.hub.employeesNoteNoAttendance', { total: list.data.total, from: list.data.from, to: list.data.to })}</p>
      {onPage && pages > 1 && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <Button variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>
            {t('approvedAttachments.prev')}
          </Button>
          <span className="text-slate-500">{t('approvedAttachments.pageOf', { page, pages })}</span>
          <Button variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>
            {t('approvedAttachments.next')}
          </Button>
        </div>
      )}
    </Card>
  );
}

/** «الاطلاع على الموظفين — متابعة المهام والأداء والالتزام» [GOV §2]. */
export function GovEmployeesPage() {
  const { t } = useTranslation();
  const meta = useGovMeta();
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
    <ReaderOnly>
      <div className="space-y-4">
        <PageHeader title={t('gov.hub.employeesTitle')} subtitle={t('gov.hub.employeesSubtitle')} />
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
            <Field label={t('gov.hub.department')}>
              <Select value={sp.get('departmentId') ?? ''} onChange={(e) => set('departmentId', e.target.value)}>
                <option value="">{t('gov.common.all')}</option>
                {(meta.data?.departments ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.nameAr}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('gov.hub.search')}>
              <Input value={text} onChange={(e) => setText(e.target.value)} onBlur={() => set('q', text.trim())} onKeyDown={(e) => e.key === 'Enter' && set('q', text.trim())} />
            </Field>
            <Field label={t('gov.hub.from')}>
              <Input type="date" value={sp.get('from') ?? ''} onChange={(e) => set('from', e.target.value)} />
            </Field>
            <Field label={t('gov.hub.to')}>
              <Input type="date" value={sp.get('to') ?? ''} onChange={(e) => set('to', e.target.value)} />
            </Field>
          </FilterBar>
        </Card>
        <EmployeesTable departmentId={sp.get('departmentId') ?? undefined} q={sp.get('q') ?? undefined} from={sp.get('from') ?? undefined} to={sp.get('to') ?? undefined} page={Number(sp.get('page') ?? 1)} />
      </div>
    </ReaderOnly>
  );
}
