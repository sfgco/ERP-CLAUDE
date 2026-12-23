import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get } from '@/lib/api';
import {
  Card,
  EmptyState,
  Field,
  Input,
  PageHeader,
  QueryError,
  Select,
  Spinner,
  Table,
  Td,
  activeFilterCount,
} from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { Kpi } from '../dashboards/_ui';
import { useGovMeta } from './_data';
import { alarming, complianceCardColumns, type ComplianceRow } from './CompliancePage';
import { FILTER_CARD } from './_ui';
import { EmployeesTable } from './HubPages';

/**
 * «لوحة تحكم الفريق» of a member of Governance and Oversight [GOV-r (a), (b), the reviewer's notes of 2026-12-20;
 * DECISIONS §34]: Governance has no team below it and its scope is the whole association, so «نظرة عامة» and «الفريق»
 * show every department and every employee — the tasks done and not done, the late ones, and the count of warnings —
 * through Governance's own API (`/governance/compliance`, `/governance/employees`), which leaves out attendance and every
 * personal field. His duties to his own direct reports stay in the section's other tabs.
 */
const COLS: (keyof ComplianceRow)[] = [
  'headcount',
  'tasksDone',
  'tasksOpen',
  'tasksLate',
  'govTasksDone',
  'govTasksOpen',
  'govTasksLate',
  'warnings',
];
const nf = new Intl.NumberFormat('ar-SA');
const sum = (rows: ComplianceRow[], k: keyof ComplianceRow) =>
  rows.reduce((s, r) => s + Number(r[k] ?? 0), 0);

/** The period of both tabs, kept in the address (`?from=&to=`); the API's default is the month so far. */
function usePeriod() {
  const [sp, setSp] = useSearchParams();
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    if (k !== 'page') n.delete('page');
    setSp(n, { replace: true });
  };
  return { sp, setSp, set, from: sp.get('from') ?? '', to: sp.get('to') ?? '' };
}

function PeriodFields({ from, to, set }: { from: string; to: string; set: (k: string, v: string) => void }) {
  const { t } = useTranslation();
  return (
    <>
      <Field label={t('gov.hub.from')}>
        <Input type="date" value={from} onChange={(e) => set('from', e.target.value)} />
      </Field>
      <Field label={t('gov.hub.to')}>
        <Input type="date" value={to} onChange={(e) => set('to', e.target.value)} />
      </Field>
    </>
  );
}

/** «نظرة عامة»: the organisation in figures, then one row per department. */
export function GovTeamOverview() {
  const { t } = useTranslation();
  const { from, to, set } = usePeriod();
  const qs = new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString();
  const q = useQuery({
    queryKey: ['governance', 'compliance', from, to],
    queryFn: () => get<{ from: string; to: string; items: ComplianceRow[] }>(`/governance/compliance?${qs}`),
  });
  const rows = q.data?.items ?? [];
  const members = (departmentId?: string) =>
    `/manager/team?${new URLSearchParams({ ...(departmentId ? { departmentId } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString()}`;
  return (
    <div className="space-y-4">
      <PageHeader title={t('gov.team.overviewTitle')} subtitle={t('gov.team.overviewSubtitle')} />
      <Card>
        <div className="grid gap-3 sm:grid-cols-2">
          <PeriodFields from={from} to={to} set={set} />
        </div>
        {q.data && (
          <p className="mt-2 text-sm text-slate-500">
            {t('gov.team.range', { from: q.data.from, to: q.data.to })}
          </p>
        )}
      </Card>
      {q.isLoading ? (
        <Spinner />
      ) : q.error ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : !rows.length ? (
        <EmptyState title={t('gov.team.empty')} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Kpi to={members()} label={t('gov.team.cards.departments')} value={nf.format(rows.length)} />
            <Kpi
              to={members()}
              label={t('gov.team.cards.employees')}
              value={nf.format(sum(rows, 'headcount'))}
            />
            <Kpi
              to={members()}
              label={t('gov.team.cards.done')}
              value={nf.format(sum(rows, 'tasksDone') + sum(rows, 'govTasksDone'))}
              tone="green"
            />
            <Kpi
              to={members()}
              label={t('gov.team.cards.open')}
              value={nf.format(sum(rows, 'tasksOpen') + sum(rows, 'govTasksOpen'))}
            />
            <Kpi
              to={members()}
              label={t('gov.team.cards.late')}
              value={nf.format(sum(rows, 'tasksLate') + sum(rows, 'govTasksLate'))}
              tone={sum(rows, 'tasksLate') + sum(rows, 'govTasksLate') ? 'red' : 'slate'}
            />
            <Kpi
              to={members()}
              label={t('gov.team.cards.warnings')}
              value={nf.format(sum(rows, 'warnings'))}
              tone={sum(rows, 'warnings') ? 'amber' : 'slate'}
            />
          </div>
          <Card>
            <Table
              primary={complianceCardColumns(COLS)}
              head={[t('gov.hub.department'), ...COLS.map((c) => t(`gov.compliance.cols.${c}`))]}
            >
              {rows.map((d) => (
                <tr key={d._id}>
                  <Td className="min-w-36">
                    <Link
                      to={members(d._id)}
                      className="inline-flex min-h-11 items-center text-brand-700 hover:underline"
                    >
                      {d.nameAr}
                    </Link>
                  </Td>
                  {COLS.map((c) => (
                    <Td key={c} className={alarming(c) && Number(d[c]) ? 'font-semibold text-red-700' : ''}>
                      {nf.format(Number(d[c] ?? 0))}
                    </Td>
                  ))}
                </tr>
              ))}
            </Table>
            <p className="mt-2 text-sm text-slate-500">{t('gov.team.note')}</p>
          </Card>
          <p className="text-sm text-slate-500">{t('gov.team.directReportsHint')}</p>
        </>
      )}
    </div>
  );
}

/** «الفريق»: every employee of the association, by department, with his tasks and the count of his warnings. */
export function GovTeamMembers() {
  const { t } = useTranslation();
  const meta = useGovMeta();
  const { sp, setSp, set, from, to } = usePeriod();
  const [text, setText] = useState(sp.get('q') ?? '');
  const page = Number(sp.get('page') ?? 1) || 1;
  return (
    <div className="space-y-4">
      <PageHeader title={t('gov.team.membersTitle')} subtitle={t('gov.team.membersSubtitle')} />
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
            <Select
              value={sp.get('departmentId') ?? ''}
              onChange={(e) => set('departmentId', e.target.value)}
            >
              <option value="">{t('gov.team.allDepartments')}</option>
              {(meta.data?.departments ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.nameAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('gov.hub.search')}>
            <Input
              value={text}
              onChange={(e) => setText(e.target.value)}
              onBlur={() => set('q', text.trim())}
              onKeyDown={(e) => e.key === 'Enter' && set('q', text.trim())}
            />
          </Field>
          <PeriodFields from={from} to={to} set={set} />
        </FilterBar>
      </Card>
      <EmployeesTable
        departmentId={sp.get('departmentId') ?? undefined}
        q={sp.get('q') ?? undefined}
        from={from || undefined}
        to={to || undefined}
        page={page}
        onPage={(p) => set('page', String(p))}
      />
      <p className="text-sm text-slate-500">{t('gov.team.directReportsHint')}</p>
    </div>
  );
}
