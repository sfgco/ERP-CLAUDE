import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { LEAVE_TYPES } from '@eayni/shared';
import { api, get } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import {
  Alert,
  Badge,
  Button,
  Card,
  Field,
  Input,
  PageHeader,
  QueryError,
  Select,
  Spinner,
  Table,
  Td,
  DateInput,
} from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { PdfButton } from '@/shared/ui/PdfButton';
import { useHrLookups } from './_data';
import { useReportTypes } from '../reports/_data';
import { usePrefs } from '@/lib/preferences';
import { useExportResources } from '@/lib/exportResources';
import { TAP, TAP_ROW } from './_ui';

interface Resource {
  resource: string;
  labelAr: string;
  scope: string;
  fields: { key: string; labelAr: string; sensitive: boolean }[];
}

/** Field-picker export [HR §4]: resource → fields the viewer may see → filters → preview → Excel. Sensitive fields are flagged and audited. */
export function ExportPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const lk = useHrLookups();
  const reportTypes = useReportTypes();
  const { formatDate, formatDateTime } = usePrefs();
  const resources = useExportResources<Resource>();
  const [resource, setResource] = useState('');
  const [fields, setFields] = useState<string[]>([]);
  const [filters, setFilters] = useState<Record<string, string>>({});
  // «تحديد الموظفين المستهدفين» [HR §4 step 2]: chosen ids travel as `filters.employeeIds`; empty = everyone in scope.
  const [chosen, setChosen] = useState<{ _id: string; fullNameAr: string; employeeNumber: string }[]>([]);
  const [empSearch, setEmpSearch] = useState('');
  const empResults = useQuery({
    queryKey: ['export', 'employee-search', empSearch],
    queryFn: () =>
      get<{ items: { _id: string; fullNameAr: string; employeeNumber: string }[] }>(
        `/hr/employees?limit=10&q=${encodeURIComponent(empSearch)}`,
      ),
    enabled: empSearch.trim().length >= 2,
  });
  const ATTENDANCE_RESOURCES = ['hr.attendance_log', 'hr.lateness_log', 'hr.absence_log', 'hr.hours_overtime', 'hr.corrections', 'hr.attendance_monthly_employee', 'hr.attendance_totals', 'hr.leave_balances', 'hr.leave_taken'];
  const H3A_RESOURCES = ['hr.payroll_register', 'hr.appraisals', 'hr.goals', 'hr.trainings', 'hr.training_participants', 'hr.discipline'];
  const h3aResource = H3A_RESOURCES.includes(resource);
  const attendanceResource = ATTENDANCE_RESOURCES.includes(resource);
  const employeeAware = resource === 'employees' || resource === 'hr.documents_expiring' || attendanceResource || (h3aResource && resource !== 'hr.trainings');
  const current = useMemo(
    () => resources.data?.items.find((r) => r.resource === resource),
    [resources.data, resource],
  );
  useEffect(() => {
    if (!resource && resources.data?.items.length) setResource(resources.data.items[0].resource);
  }, [resources.data, resource]);
  useEffect(() => {
    setFields(
      current?.fields
        .filter((f) => !f.sensitive)
        .slice(0, 6)
        .map((f) => f.key) ?? [],
    );
    setFilters({});
    setChosen([]);
  }, [current]);
  const cleanFilters: Record<string, unknown> = Object.fromEntries(Object.entries(filters).filter(([, v]) => v));
  if (employeeAware && chosen.length) cleanFilters.employeeIds = chosen.map((c) => c._id);
  const preview = useMutation({
    mutationFn: () =>
      api<{
        header: string[];
        columns: { key: string; kind?: 'date' | 'datetime' | 'money' }[];
        rows: unknown[][];
        total: number;
      }>('/export', {
        method: 'POST',
        body: { resource, fields, filters: cleanFilters, format: 'preview' },
      }),
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const download = useMutation({
    mutationFn: async () => {
      const res = await api<Response>('/export', {
        method: 'POST',
        body: { resource, fields, filters: cleanFilters, format: 'xlsx', limit: 5000 },
        raw: true,
      });
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${resource}.xlsx`;
      a.click();
      // Revoke after the browser had time to start the download (review H1); Safari drops an instantly revoked URL.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  // The preview reads like the Excel file (review H7): labelled columns, Riyadh dates (Hijri when toggled), SAR money.
  const cell = (v: unknown, kind?: 'date' | 'datetime' | 'money') => {
    if (v === null || v === undefined || v === '') return '';
    if (kind === 'date') return formatDate(v as string);
    if (kind === 'datetime') return formatDateTime(v as string);
    if (kind === 'money' && typeof v === 'number')
      return `${v.toLocaleString('ar-SA-u-nu-latn')} ${t('common.currency')}`;
    if (typeof v === 'boolean') return v ? t('common.yes') : t('common.no');
    return String(v);
  };
  const toggle = (k: string) => setFields((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]));
  const hasSensitive = fields.some((k) => current?.fields.find((f) => f.key === k)?.sensitive);
  return (
    <>
      <PageHeader title={t('export.title')} subtitle={t('export.hint')} />
      {resources.isError ? (
        <QueryError error={resources.error} onRetry={() => resources.refetch()} />
      ) : resources.isLoading ? (
        <Spinner />
      ) : !resources.data?.items.length ? (
        <Alert kind="info">{t('export.none')}</Alert>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
          <div className="space-y-4">
            <Card title={t('export.resource')}>
              <Select value={resource} onChange={(e) => setResource(e.target.value)}>
                {resources.data.items.map((r) => (
                  <option key={r.resource} value={r.resource}>
                    {r.labelAr}
                  </option>
                ))}
              </Select>
              {current && (
                <p className="mt-2 text-xs text-slate-500">
                  {t(`export.scopes.${current.scope}`, current.scope)}
                </p>
              )}
            </Card>
            <Card title={t('export.fields')}>
              <ul className="space-y-1 text-sm">
                {current?.fields.map((f) => (
                  <li key={f.key}>
                    <label className={`flex items-center gap-2 ${TAP_ROW}`}>
                      <input
                        type="checkbox"
                        checked={fields.includes(f.key)}
                        onChange={() => toggle(f.key)}
                      />
                      <span>{f.labelAr}</span>
                      {f.sensitive && <Badge tone="amber">{t('export.sensitive')}</Badge>}
                    </label>
                  </li>
                ))}
              </ul>
              {hasSensitive && <Alert kind="warning">{t('export.sensitiveHint')}</Alert>}
            </Card>
            {employeeAware && (
              <Card title={t('export.employees')}>
                <p className="mb-2 text-xs text-slate-500">{t('export.employeesHint')}</p>
                <Input
                  value={empSearch}
                  onChange={(e) => setEmpSearch(e.target.value)}
                  placeholder={t('export.searchEmployee')}
                  aria-label={t('export.searchEmployee')}
                />
                {empSearch.trim().length >= 2 && (
                  <ul className="mt-1 max-h-40 divide-y divide-slate-100 overflow-auto rounded-lg border border-slate-200 text-sm">
                    {(empResults.data?.items ?? [])
                      .filter((x) => !chosen.some((c) => c._id === x._id))
                      .map((x) => (
                        <li key={x._id}>
                          <button
                            type="button"
                            className={`flex w-full items-center justify-between px-3 py-1.5 text-start hover:bg-slate-50 ${TAP_ROW}`}
                            onClick={() => {
                              setChosen((c) => [...c, x]);
                              setEmpSearch('');
                            }}
                          >
                            <span>{x.fullNameAr}</span>
                            <span dir="ltr" className="text-xs text-slate-500">
                              {x.employeeNumber}
                            </span>
                          </button>
                        </li>
                      ))}
                    {empResults.data && !empResults.data.items.length && (
                      <li className="px-3 py-1.5 text-xs text-slate-500">{t('common.empty')}</li>
                    )}
                  </ul>
                )}
                {chosen.length > 0 && (
                  <div className="mt-2 flex flex-wrap items-center gap-1">
                    {chosen.map((c) => (
                      <button
                        key={c._id}
                        type="button"
                        className={`rounded-full bg-brand-50 px-2 py-0.5 text-xs text-brand-700 hover:bg-brand-100 ${TAP} max-md:px-3`}
                        onClick={() => setChosen((s) => s.filter((x) => x._id !== c._id))}
                        aria-label={`${t('actions.delete')} ${c.fullNameAr}`}
                      >
                        {c.fullNameAr} ×
                      </button>
                    ))}
                    <span className="text-xs text-slate-500">{t('export.chosen', { count: chosen.length })}</span>
                    <button type="button" className={`text-xs text-slate-500 underline ${TAP}`} onClick={() => setChosen([])}>
                      {t('export.clearEmployees')}
                    </button>
                  </div>
                )}
              </Card>
            )}
            {resource === 'hr.documents_expiring' && (
              <Card title={t('export.filters')}>
                <div className="space-y-2">
                  <Field label={t('export.within')}>
                    <Select
                      value={filters.within ?? '90'}
                      onChange={(e) => setFilters((s) => ({ ...s, within: e.target.value }))}
                    >
                      {[30, 60, 90, 180, 365].map((n) => (
                        <option key={n} value={String(n)}>
                          {t('hr.expiring.withinDays', { days: n })}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label={t('export.kind')}>
                    <Select
                      value={filters.kind ?? ''}
                      onChange={(e) => setFilters((s) => ({ ...s, kind: e.target.value }))}
                    >
                      <option value="">{t('export.allKinds')}</option>
                      {(['contracts', 'identities', 'documents'] as const).map((k) => (
                        <option key={k} value={k}>
                          {t(`hr.expiring.kinds.${k}`)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label={t('hr.department')}>
                    <Select
                      value={filters.departmentId ?? ''}
                      onChange={(e) => setFilters((s) => ({ ...s, departmentId: e.target.value }))}
                    >
                      <option value="">{t('common.all')}</option>
                      {lk.departments.map((x) => (
                        <option key={x._id} value={x._id}>
                          {x.nameAr}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
              </Card>
            )}
            {resource === 'employees' && (
              <Card title={t('export.filters')}>
                <div className="space-y-2">
                  <Field label={t('hr.department')}>
                    <Select
                      value={filters.departmentId ?? ''}
                      onChange={(e) => setFilters((s) => ({ ...s, departmentId: e.target.value }))}
                    >
                      <option value="">{t('common.all')}</option>
                      {lk.departments.map((d) => (
                        <option key={d._id} value={d._id}>
                          {d.nameAr}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label={t('hr.branch')}>
                    <Select
                      value={filters.branchId ?? ''}
                      onChange={(e) => setFilters((s) => ({ ...s, branchId: e.target.value }))}
                    >
                      <option value="">{t('common.all')}</option>
                      {lk.branches.map((d) => (
                        <option key={d._id} value={d._id}>
                          {d.nameAr}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label={t('common.status')}>
                    <Select
                      value={filters.status ?? ''}
                      onChange={(e) => setFilters((s) => ({ ...s, status: e.target.value }))}
                    >
                      <option value="">{t('common.all')}</option>
                      {[
                        'active',
                        'on_leave',
                        'field_work',
                        'seconded',
                        'suspended',
                        'resigned',
                        'terminated',
                      ].map((s) => (
                        <option key={s} value={s}>
                          {t(`hr.status.${s}`)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label={t('hr.nationality')}>
                    <Input
                      value={filters.nationality ?? ''}
                      onChange={(e) => setFilters((s) => ({ ...s, nationality: e.target.value }))}
                    />
                  </Field>
                </div>
              </Card>
            )}
            {attendanceResource && (
              <Card title={t('export.filters')}>
                <div className="space-y-2">
                  {resource !== 'hr.leave_balances' && (
                    <div className="grid grid-cols-2 gap-2">
                      <Field label={t('export.from')}>
                        <DateInput value={filters.from ?? ''} onChange={(e) => setFilters((s) => ({ ...s, from: e.target.value }))} />
                      </Field>
                      <Field label={t('export.to')}>
                        <DateInput value={filters.to ?? ''} onChange={(e) => setFilters((s) => ({ ...s, to: e.target.value }))} />
                      </Field>
                    </div>
                  )}
                  {resource === 'hr.leave_balances' && (
                    <>
                      <Field label={t('leave.year')}>
                        <Input type="number" dir="ltr" value={filters.year ?? ''} onChange={(e) => setFilters((s) => ({ ...s, year: e.target.value }))} />
                      </Field>
                      <Field label={t('leave.type')}>
                        <Select value={filters.leaveType ?? ''} onChange={(e) => setFilters((s) => ({ ...s, leaveType: e.target.value }))}>
                          <option value="">{t('export.leaveDefaultTypes')}</option>
                          {LEAVE_TYPES.map((x) => (
                            <option key={x} value={x}>
                              {t(`requests.leaveTypes.${x}`)}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    </>
                  )}
                  {resource === 'hr.attendance_totals' && (
                    <Field label={t('export.groupBy')}>
                      <Select value={filters.groupBy ?? 'department'} onChange={(e) => setFilters((s) => ({ ...s, groupBy: e.target.value }))}>
                        <option value="department">{t('hr.department')}</option>
                        <option value="branch">{t('hr.branch')}</option>
                      </Select>
                    </Field>
                  )}
                  <Field label={t('hr.department')}>
                    <Select value={filters.departmentId ?? ''} onChange={(e) => setFilters((s) => ({ ...s, departmentId: e.target.value }))}>
                      <option value="">{t('common.all')}</option>
                      {lk.departments.map((x) => (
                        <option key={x._id} value={x._id}>
                          {x.nameAr}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label={t('hr.branch')}>
                    <Select value={filters.branchId ?? ''} onChange={(e) => setFilters((s) => ({ ...s, branchId: e.target.value }))}>
                      <option value="">{t('common.all')}</option>
                      {lk.branches.map((x) => (
                        <option key={x._id} value={x._id}>
                          {x.nameAr}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
              </Card>
            )}
            {h3aResource && (
              <Card title={t('export.filters')}>
                <div className="space-y-2">
                  {resource === 'hr.payroll_register' && (
                    <Field label={t('payroll.period')} hint={t('payroll.periodHint')}>
                      <Input dir="ltr" value={filters.period ?? ''} onChange={(e) => setFilters((s) => ({ ...s, period: e.target.value }))} />
                    </Field>
                  )}
                  {['hr.payroll_register', 'hr.trainings', 'hr.training_participants'].includes(resource) && (
                    <Field label={t('leave.year')}>
                      <Input type="number" dir="ltr" value={filters.year ?? ''} onChange={(e) => setFilters((s) => ({ ...s, year: e.target.value }))} />
                    </Field>
                  )}
                  {resource === 'hr.discipline' && (
                    <div className="grid grid-cols-2 gap-2">
                      <Field label={t('export.from')}>
                        <DateInput value={filters.from ?? ''} onChange={(e) => setFilters((s) => ({ ...s, from: e.target.value }))} />
                      </Field>
                      <Field label={t('export.to')}>
                        <DateInput value={filters.to ?? ''} onChange={(e) => setFilters((s) => ({ ...s, to: e.target.value }))} />
                      </Field>
                    </div>
                  )}
                  {resource !== 'hr.trainings' && (
                    <Field label={t('hr.department')}>
                      <Select value={filters.departmentId ?? ''} onChange={(e) => setFilters((s) => ({ ...s, departmentId: e.target.value }))}>
                        <option value="">{t('common.all')}</option>
                        {lk.departments.map((x) => (
                          <option key={x._id} value={x._id}>
                            {x.nameAr}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  )}
                </div>
              </Card>
            )}
            {resource === 'employee_reports' && (
              <Card title={t('export.filters')}>
                <Field label={t('reports.type')}>
                  <Select
                    value={filters.type ?? ''}
                    onChange={(e) => setFilters((s) => ({ ...s, type: e.target.value }))}
                  >
                    <option value="">{t('common.all')}</option>
                    {reportTypes.data?.items.map((x) => (
                      <option key={x.code} value={x.code}>
                        {x.labelAr}
                      </option>
                    ))}
                  </Select>
                </Field>
              </Card>
            )}
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => preview.mutate()} disabled={!fields.length} loading={preview.isPending}>
                {t('export.preview')}
              </Button>
              <Button
                variant="secondary"
                onClick={() => download.mutate()}
                disabled={!fields.length}
                loading={download.isPending}
              >
                {t('export.excel')}
              </Button>
              {/* The export builder's printable format, saved as PDF by the browser [HR §4; DECISIONS §52 ط]. */}
              <PdfButton
                disabled={!fields.length}
                load={async () =>
                  (
                    await api<Response>('/export', {
                      method: 'POST',
                      body: { resource, fields, filters: cleanFilters, format: 'pdf', limit: 5000 },
                      raw: true,
                    })
                  ).blob()
                }
              />
            </div>
          </div>
          <Card
            title={
              preview.data
                ? t('export.previewOf', { shown: preview.data.rows.length, total: preview.data.total })
                : t('export.preview')
            }
          >
            {preview.data ? (
              <Table head={preview.data.header}>
                {preview.data.rows.map((r, i) => (
                  <tr key={i}>
                    {r.map((v, j) => (
                      <Td key={j} className="text-xs">
                        {cell(v, preview.data!.columns[j]?.kind)}
                      </Td>
                    ))}
                  </tr>
                ))}
              </Table>
            ) : (
              <p className="text-sm text-slate-500">{t('export.previewHint')}</p>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
