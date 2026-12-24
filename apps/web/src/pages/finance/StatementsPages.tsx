import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { FIN_STATEMENT_PERIODS, FIN_STATEMENT_STATES, type FinStatementPeriod } from '@eayni/shared';
import { ApiError, del, get, patch, post } from '@/lib/api';
import { riyadhToday } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, DateInput, Dialog, EmptyState, Field, FormActions, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea, activeFilterCount } from '@/shared/ui';
import { PdfButton } from '@/shared/ui/PdfButton';
import { FilterBar } from '@/shared/ui/FilterBar';
import { TAP } from '../_phone';
import { useToast } from '@/shared/ui/Toast';
import { FileUploader, downloadAttachment } from '@/shared/files/FileUploader';
import { STATEMENT_TONE, STATE_TONE, conflictOf, finError, qs, useFinMeta, type DelegateRow, type DuplicateMatch, type StatementOverview, type StatementRow } from './_data';
import { MatchList, Money, ReasonDialog, Row } from './_ui';

/**
 * «كشف فواتير مجمع» [FIN §4 ب]: the invoices of one department over a week or a month. The count and the total are
 * computed from the invoices themselves — nobody types them. Finance sees who sent a statement and who did not.
 */
export function FinStatementsPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const nav = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const meta = useFinMeta();
  const [sp, setSp] = useSearchParams();
  const [open, setOpen] = useState(false);
  const [departmentId, setDepartmentId] = useState('');
  const [periodType, setPeriodType] = useState<FinStatementPeriod>('monthly');
  const [date, setDate] = useState(riyadhToday());
  const [file, setFile] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string>();
  const params = { departmentId: sp.get('departmentId'), state: sp.get('state'), periodType: sp.get('periodType') };
  const list = useQuery({
    queryKey: ['finance', 'statements', params],
    queryFn: () => get<{ items: StatementRow[]; total: number }>(`/finance/statements${qs({ ...params, limit: 100 })}`),
    enabled: !!meta.data && (meta.data.reader || meta.data.canRaise),
  });
  const set = (key: string, value: string) => {
    const next = new URLSearchParams(sp);
    if (value) next.set(key, value);
    else next.delete(key);
    setSp(next, { replace: true });
  };
  const create = useMutation({
    mutationFn: () => post<StatementRow>('/finance/statements', { departmentId: departmentId || meta.data?.departments[0]?._id, periodType, date, fileAttachmentId: file || undefined, notes: notes.trim() || undefined }),
    onSuccess: (s) => {
      toast(t('fin.statements.created', { number: s.number }));
      qc.invalidateQueries({ queryKey: ['finance', 'statements'] });
      nav(`/financial-requests/statements/${s._id}`);
    },
    onError: (e) => setError(finError(e)),
  });
  if (meta.isLoading) return <Spinner />;
  if (meta.isError) return <QueryError error={meta.error} onRetry={() => meta.refetch()} />;
  const m = meta.data!;
  if (!m.reader && !m.canRaise) return <EmptyState title={t('fin.requests.noReach')} hint={t('fin.requests.noReachHint')} />;
  return (
    <>
      <PageHeader
        title={t('fin.statements.title')}
        subtitle={m.reader ? t('fin.statements.subtitleFinance') : t('fin.statements.subtitleDepartment')}
        actions={
          <div className="flex flex-wrap gap-2">
            <Link to="/financial-requests">
              <Button variant="secondary">{t('fin.requests.title')}</Button>
            </Link>
            {m.canRaise && <Button onClick={() => setOpen(true)}>{t('fin.statements.new')}</Button>}
          </div>
        }
      />
      {m.reader && <StatementOverviewCard />}
      <Card>
        {/* On a phone the filters fold behind the filter button [DECISIONS §46 M9]. */}
        <FilterBar className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4" active={activeFilterCount(sp)} onClear={() => setSp(new URLSearchParams(), { replace: true })}>
          {m.reader && (
            <Select value={sp.get('departmentId') ?? ''} onChange={(e) => set('departmentId', e.target.value)} aria-label={t('fin.fields.department')}>
              <option value="">{t('fin.requests.allDepartments')}</option>
              {m.allDepartments.map((d) => (
                <option key={d._id} value={d._id}>
                  {d.nameAr}
                </option>
              ))}
            </Select>
          )}
          <Select value={sp.get('periodType') ?? ''} onChange={(e) => set('periodType', e.target.value)} aria-label={t('fin.statements.period')}>
            <option value="">{t('fin.statements.allPeriods')}</option>
            {FIN_STATEMENT_PERIODS.map((p) => (
              <option key={p} value={p}>
                {t(`fin.statements.periods.${p}`)}
              </option>
            ))}
          </Select>
          <Select value={sp.get('state') ?? ''} onChange={(e) => set('state', e.target.value)} aria-label={t('common.status')}>
            <option value="">{t('fin.requests.allStates')}</option>
            {FIN_STATEMENT_STATES.map((s) => (
              <option key={s} value={s}>
                {t(`fin.statements.states.${s}`)}
              </option>
            ))}
          </Select>
        </FilterBar>
        {list.isError ? (
          <QueryError error={list.error} onRetry={() => list.refetch()} />
        ) : list.isLoading ? (
          <Spinner />
        ) : !list.data?.items.length ? (
          <EmptyState title={t('fin.statements.empty')} />
        ) : (
          <Table
            head={[t('fin.statements.number'), t('fin.fields.department'), t('fin.statements.period'), t('fin.statements.from'), t('fin.statements.to'), t('fin.statements.count'), t('fin.statements.total'), t('fin.statements.uploader'), t('common.status')]}
            primary={[0, 1, 2, 6, 8]}
          >
            {list.data.items.map((s) => (
              <tr key={s._id}>
                <Td className="font-mono text-xs">
                  <Link className="text-brand-700 hover:underline" to={`/financial-requests/statements/${s._id}`} dir="ltr">
                    {s.number}
                  </Link>
                </Td>
                <Td>{s.departmentAr}</Td>
                <Td>{s.periodAr}</Td>
                <Td className="tabular text-xs">{formatDate(s.from)}</Td>
                <Td className="tabular text-xs">{formatDate(s.to)}</Td>
                <Td className="tabular">{s.count}</Td>
                <Td>
                  <Money halalas={s.totalHalalas} />
                </Td>
                <Td className="text-xs">{s.uploaderName}</Td>
                <Td>
                  <Badge tone={STATEMENT_TONE[s.state]}>{s.stateAr}</Badge>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Dialog open={open} onClose={() => setOpen(false)} title={t('fin.statements.new')}>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            setError(undefined);
            create.mutate();
          }}
        >
          {error && <Alert kind="error">{error}</Alert>}
          {m.departments.length > 1 && (
            <Field label={t('fin.fields.department')} required>
              <Select value={departmentId || m.departments[0]._id} onChange={(e) => setDepartmentId(e.target.value)}>
                {m.departments.map((d) => (
                  <option key={d._id} value={d._id}>
                    {d.nameAr}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label={t('fin.statements.period')} required>
            <Select value={periodType} onChange={(e) => setPeriodType(e.target.value as FinStatementPeriod)}>
              {FIN_STATEMENT_PERIODS.map((p) => (
                <option key={p} value={p}>
                  {t(`fin.statements.periods.${p}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('fin.statements.date')} hint={t('fin.statements.dateHint')} required>
            <DateInput value={date} onChange={(e) => setDate(e.target.value)} required />
          </Field>
          <Field label={t('fin.statements.file')} hint={t('fin.statements.fileHint')}>
            <FileUploader onUploaded={(a) => setFile(a.attachmentId)} />
          </Field>
          <Field label={t('fin.fields.notes')}>
            <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          <FormActions>
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              {t('actions.cancel')}
            </Button>
            <Button type="submit" loading={create.isPending}>
              {t('actions.create')}
            </Button>
          </FormActions>
        </form>
      </Dialog>
    </>
  );
}

/** One statement: its period, its invoices, and the manager's «إرسال» that sends the drafts with it. */
export function FinStatementPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const { formatDate, formatDateTime } = usePrefs();
  const q = useQuery({ queryKey: ['finance', 'statements', 'one', id], queryFn: () => get<StatementRow>(`/finance/statements/${id}`) });
  const [error, setError] = useState<string>();
  const [problems, setProblems] = useState<string[]>([]);
  const [declaredEmpty, setDeclaredEmpty] = useState(false);
  const [warning, setWarning] = useState<DuplicateMatch[] | null>(null);
  const [reasons, setReasons] = useState<{ duplicateConfirmReason?: string; lateReason?: string }>({});
  const [late, setLate] = useState(false);
  const [notes, setNotes] = useState<string>();
  const fail = (e: unknown) => {
    setError(finError(e));
    setProblems(e instanceof ApiError && Array.isArray(e.details) ? (e.details as { message?: string }[]).map((d) => d.message ?? '').filter(Boolean) : []);
  };
  const refresh = () => qc.invalidateQueries({ queryKey: ['finance'] });
  const send = useMutation({
    mutationFn: (extra: { duplicateConfirmReason?: string; lateReason?: string }) => post(`/finance/statements/${id}/send`, { ...(declaredEmpty ? { declaredEmpty: true } : {}), ...extra }),
    onMutate: () => {
      setError(undefined);
      setProblems([]);
    },
    onSuccess: () => {
      toast(t('fin.statements.sent'));
      setWarning(null);
      setLate(false);
      setReasons({});
      refresh();
    },
    onError: (e) => {
      const c = conflictOf<{ kind: string; matches?: DuplicateMatch[] }>(e);
      if (c?.kind === 'duplicate_amount' && c.matches) setWarning(c.matches);
      // «موعد إغلاق شهري» [FIN §4]: documents of a closed period are accepted with the sender's reason.
      else if (c?.kind === 'after_cutoff') {
        setWarning(null);
        setLate(true);
      } else {
        setWarning(null);
        setLate(false);
        fail(e);
      }
    },
  });
  const save = useMutation({
    mutationFn: (body: { notes?: string; fileAttachmentId?: string | null }) => patch(`/finance/statements/${id}`, body),
    onSuccess: () => {
      toast(t('actions.save'));
      setNotes(undefined);
      refresh();
    },
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: () => del(`/finance/statements/${id}`),
    onSuccess: () => {
      toast(t('fin.statements.removed'));
      refresh();
      nav('/financial-requests/statements');
    },
    onError: fail,
  });
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  const s = q.data!;
  return (
    <>
      <PageHeader
        title={`${t('fin.statements.one')} ${s.number}`}
        subtitle={`${s.departmentAr} — ${s.periodAr}`}
        actions={
          <div className="flex flex-wrap gap-2">
            <PdfButton kind="finance.statement" id={s._id} />
            {s.can.remove && (
              <Button
                variant="secondary"
                loading={remove.isPending}
                onClick={() => {
                  if (window.confirm(t('common.deleteConfirm'))) remove.mutate();
                }}
              >
                {t('actions.delete')}
              </Button>
            )}
            {s.can.send && (
              <Button loading={send.isPending} disabled={s.count === 0 && !declaredEmpty} onClick={() => send.mutate(reasons)}>
                {t('fin.statements.send')}
              </Button>
            )}
          </div>
        }
      />
      <div className="space-y-4">
        {error && (
          <Alert kind="error">
            {error}
            {problems.length > 0 && (
              <ul className="mt-1 list-disc ps-5">
                {problems.map((p, i) => (
                  <li key={i}>{p}</li>
                ))}
              </ul>
            )}
          </Alert>
        )}
        {s.state === 'draft' && !s.can.send && s.can.edit && <Alert kind="info">{t('fin.statements.delegateDraft')}</Alert>}
        {s.state === 'draft' && s.draftCount > 0 && <Alert kind="info">{t('fin.statements.draftsWillBeSent', { count: s.draftCount })}</Alert>}
        <Card title={t('fin.statements.one')} actions={<Badge tone={STATEMENT_TONE[s.state]}>{s.stateAr}</Badge>}>
          <Row label={t('fin.fields.department')}>{s.departmentAr}</Row>
          <Row label={t('fin.statements.period')}>{s.periodAr}</Row>
          <Row label={t('fin.statements.from')}>{formatDate(s.from)}</Row>
          <Row label={t('fin.statements.to')}>{formatDate(s.to)}</Row>
          <Row label={t('fin.statements.uploader')}>{s.uploaderName}</Row>
          <Row label={t('fin.statements.count')}>
            <span className="tabular">{s.count}</span>
          </Row>
          <Row label={t('fin.statements.total')}>
            <Money halalas={s.totalHalalas} strong />
          </Row>
          {s.sentAt && (
            <Row label={t('fin.fields.sentBy')}>
              {s.sentByName} — {formatDateTime(s.sentAt)}
            </Row>
          )}
          {s.declaredEmpty && <Row label={t('fin.statements.declaredEmpty')}>{t('common.yes')}</Row>}
          <Row label={t('fin.statements.file')}>
            {s.file ? (
              <button type="button" className={`text-brand-700 hover:underline ${TAP}`} onClick={() => downloadAttachment(s.file!.attachmentId)}>
                {s.file.fileName || t('fin.request.open')}
              </button>
            ) : (
              '—'
            )}
          </Row>
          {s.notes && notes === undefined && <Row label={t('fin.fields.notes')}>{s.notes}</Row>}
          {s.can.edit && (
            <div className="mt-3 space-y-2 border-t border-slate-100 pt-3">
              <FileUploader label={s.file ? t('fin.statements.replaceFile') : t('fin.statements.attachFile')} onUploaded={(a) => save.mutate({ fileAttachmentId: a.attachmentId })} />
              <Field label={t('fin.fields.notes')}>
                <Textarea rows={2} value={notes ?? s.notes} onChange={(e) => setNotes(e.target.value)} />
              </Field>
              {notes !== undefined && notes !== s.notes && (
                <Button variant="secondary" loading={save.isPending} onClick={() => save.mutate({ notes: notes.trim() })}>
                  {t('actions.save')}
                </Button>
              )}
            </div>
          )}
        </Card>
        <Card title={t('fin.statements.invoices')}>
          {!s.members?.length ? (
            <div className="space-y-2">
              <p className="text-sm text-slate-500">{t('fin.statements.noInvoices')}</p>
              {s.can.send && (
                <label className="flex items-center gap-2 text-sm max-md:min-h-11">
                  <input type="checkbox" checked={declaredEmpty} onChange={(e) => setDeclaredEmpty(e.target.checked)} /> {t('fin.statements.declareEmpty')}
                </label>
              )}
            </div>
          ) : (
            <Table primary={[0, 1, 4, 5]} head={[t('fin.requests.number'), t('fin.fields.supplier'), t('fin.fields.supplierInvoiceNumber'), t('fin.fields.invoiceDate'), t('fin.fields.total'), t('common.status')]}>
              {s.members.map((r) => (
                <tr key={r._id}>
                  <Td className="font-mono text-xs">
                    <Link className="text-brand-700 hover:underline" to={`/financial-requests/${r._id}`} dir="ltr">
                      {r.number}
                    </Link>
                  </Td>
                  <Td>{r.supplierName || '—'}</Td>
                  <Td className="text-xs">
                    <span dir="ltr">{r.supplierInvoiceNumber || '—'}</span>
                  </Td>
                  <Td className="tabular text-xs">{r.invoiceDate ? formatDate(r.invoiceDate) : '—'}</Td>
                  <Td>
                    <Money halalas={r.totalHalalas} />
                  </Td>
                  <Td>
                    <Badge tone={STATE_TONE[r.state]}>{t(`fin.states.${r.state}`)}</Badge>
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </div>
      <ReasonDialog
        key={warning ? 'w' : 'nw'}
        open={!!warning}
        title={t('fin.request.warnTitle')}
        label={t('fin.request.warnReason')}
        hint={t('fin.request.warnHint')}
        confirm={t('fin.request.warnConfirm')}
        loading={send.isPending}
        onClose={() => setWarning(null)}
        onSubmit={(reason) => {
          const next = { ...reasons, duplicateConfirmReason: reason };
          setReasons(next);
          send.mutate(next);
        }}
      >
        <MatchList matches={warning ?? []} />
      </ReasonDialog>
      <ReasonDialog
        key={late ? 'l' : 'nl'}
        open={late}
        title={t('fin.request.lateTitle')}
        label={t('fin.request.lateReasonLabel')}
        hint={t('fin.request.lateHint')}
        confirm={t('fin.statements.send')}
        loading={send.isPending}
        onClose={() => setLate(false)}
        onSubmit={(reason) => {
          const next = { ...reasons, lateReason: reason };
          setReasons(next);
          send.mutate(next);
        }}
      />
    </>
  );
}

/**
 * «الموظف المفوض» [FIN §12; DECISIONS §29 Q5]: the department manager names who prepares requests and uploads files
 * for the department. A delegate never sends — that stays the manager's step.
 */
export function FinDelegatesPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const toast = useToast();
  const qc = useQueryClient();
  const meta = useFinMeta();
  const [userId, setUserId] = useState('');
  const [until, setUntil] = useState('');
  const [error, setError] = useState<string>();
  const list = useQuery({
    queryKey: ['finance', 'delegates'],
    queryFn: () => get<{ items: DelegateRow[]; candidates: { userId: string; fullNameAr: string; departmentId: string }[] }>('/finance/delegates'),
    enabled: !!meta.data && (meta.data.canSend || meta.data.reader),
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['finance', 'delegates'] });
    setUserId('');
    setUntil('');
  };
  const name = useMutation({
    mutationFn: () => {
      const c = list.data?.candidates.find((x) => x.userId === userId);
      return post('/finance/delegates', { userId, departmentId: c?.departmentId, until: until || undefined });
    },
    onSuccess: () => {
      toast(t('fin.delegates.named'));
      refresh();
    },
    onError: (e) => setError(finError(e)),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => del(`/finance/delegates/${id}`),
    onSuccess: () => {
      toast(t('fin.delegates.revoked'));
      refresh();
    },
    onError: (e) => setError(finError(e)),
  });
  if (meta.isLoading) return <Spinner />;
  if (meta.isError) return <QueryError error={meta.error} onRetry={() => meta.refetch()} />;
  const m = meta.data!;
  if (!m.canSend && !m.reader) return <EmptyState title={t('fin.delegates.noReach')} />;
  const taken = new Set(list.data?.items.map((d) => `${d.departmentId}:${d.userId}`));
  const free = (list.data?.candidates ?? []).filter((c) => !taken.has(`${c.departmentId}:${c.userId}`));
  return (
    <>
      <PageHeader
        title={t('fin.delegates.title')}
        subtitle={t('fin.delegates.subtitle')}
        actions={
          // R6 (DECISIONS §42 Q26): the page is reached from «الطلبات المالية», and leads back to it.
          <Link to="/financial-requests">
            <Button variant="secondary">{t('fin.delegates.backToRequests')}</Button>
          </Link>
        }
      />
      <div className="space-y-4">
        {error && <Alert kind="error">{error}</Alert>}
        {m.canSend && (
          <Card title={t('fin.delegates.add')}>
            <form
              className="grid items-end gap-3 sm:grid-cols-3"
              onSubmit={(e) => {
                e.preventDefault();
                setError(undefined);
                name.mutate();
              }}
            >
              <Field label={t('fin.delegates.employee')} required>
                <Select value={userId} onChange={(e) => setUserId(e.target.value)} required>
                  <option value="">—</option>
                  {free.map((c) => (
                    <option key={`${c.departmentId}:${c.userId}`} value={c.userId}>
                      {c.fullNameAr}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('fin.delegates.until')} hint={t('fin.delegates.untilHint')}>
                <DateInput value={until} min={riyadhToday()} onChange={(e) => setUntil(e.target.value)} />
              </Field>
              <Button type="submit" loading={name.isPending} disabled={!userId}>
                {t('fin.delegates.name')}
              </Button>
            </form>
          </Card>
        )}
        <Card title={t('fin.delegates.current')}>
          {list.isError ? (
            <QueryError error={list.error} onRetry={() => list.refetch()} />
          ) : list.isLoading ? (
            <Spinner />
          ) : !list.data?.items.length ? (
            <EmptyState title={t('fin.delegates.empty')} />
          ) : (
            <Table head={[t('fin.delegates.employee'), t('fin.fields.department'), t('fin.delegates.by'), t('fin.delegates.from'), t('fin.delegates.until'), '']}>
              {list.data.items.map((d) => (
                <tr key={d._id}>
                  <Td>{d.fullNameAr}</Td>
                  <Td>{d.departmentAr}</Td>
                  <Td className="text-xs">{d.byName}</Td>
                  <Td className="tabular text-xs">{formatDate(d.from)}</Td>
                  <Td className="tabular text-xs">{d.until ? formatDate(d.until) : t('fin.delegates.open')}</Td>
                  <Td>
                    {d.canRevoke && (
                      <Button variant="secondary" loading={revoke.isPending} onClick={() => revoke.mutate(d._id)}>
                        {t('fin.delegates.revoke')}
                      </Button>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </div>
    </>
  );
}

/**
 * «معرفة الأقسام التي رفعت فواتيرها والأقسام التي لم ترسل كشفها» [FIN §4 آلية المتابعة]: one row per department for a
 * month. Nobody is «لم يرسل» until the owner says which departments owe a statement (DECISIONS §29 Q11).
 */
function StatementOverviewCard() {
  const { t } = useTranslation();
  const [month, setMonth] = useState(riyadhToday().slice(0, 7));
  const q = useQuery({ queryKey: ['finance', 'statements', 'overview', month], queryFn: () => get<StatementOverview>(`/finance/statements/overview?month=${month}`), enabled: /^\d{4}-\d{2}$/.test(month) });
  return (
    <div className="mb-4">
      <Card
        title={t('fin.statements.overviewTitle')}
        actions={<DateInput type="month" className="w-40" value={month} onChange={(e) => setMonth(e.target.value)} aria-label={t('fin.statements.month')} />}
      >
        {q.isError ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : q.isLoading || !q.data ? (
          <Spinner />
        ) : (
          <>
            {!q.data.ruleSet && <p className="mb-2 text-xs text-slate-500">{t('fin.statements.overviewNoRule')}</p>}
            <Table head={[t('fin.fields.department'), t('fin.statements.owes'), t('fin.statements.title'), t('fin.statements.monthInvoices'), t('fin.statements.total')]}>
              {q.data.items.map((d) => (
                <tr key={d.departmentId}>
                  <Td>{d.departmentAr}</Td>
                  <Td>{d.owesAr || '—'}</Td>
                  <Td>
                    {d.missing ? (
                      <Badge tone="red">{t('fin.statements.notSent')}</Badge>
                    ) : d.statements.length === 0 ? (
                      '—'
                    ) : (
                      <span className="flex flex-wrap gap-2">
                        {d.statements.map((s) => (
                          <Link key={s._id} className="text-brand-700 hover:underline" to={`/financial-requests/statements/${s._id}`}>
                            <span dir="ltr">{s.number}</span> <Badge tone={STATEMENT_TONE[s.state]}>{s.stateAr}</Badge>
                          </Link>
                        ))}
                      </span>
                    )}
                  </Td>
                  <Td>{d.invoiceCount}</Td>
                  <Td>
                    <Money halalas={d.totalHalalas} />
                  </Td>
                </tr>
              ))}
            </Table>
          </>
        )}
      </Card>
    </div>
  );
}
