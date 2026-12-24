import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { FIN_PROJECT_REF_TYPES, PRC_REQUEST_STATES, type PrcPriority } from '@eayni/shared';
import { del, get, patch, post, type Paged } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { riyadhToday } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, DateInput, Dialog, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Textarea, activeFilterCount } from '@/shared/ui';
import { PdfButton } from '@/shared/ui/PdfButton';
import { FilterBar } from '@/shared/ui/FilterBar';
import { useToast } from '@/shared/ui/Toast';
import { MoneyInput } from '../finance/_ui';
import { REQUEST_TONE, query, sar, usePrcMeta, type PrcRequestFull, type PrcRequestRow } from './_data';
import { Attachments, EventList, FilesInput, ItemsList, PriorityBadge, Row, TAP, type Picked } from './_ui';
import { OrderSummaryCard } from './SupplyPages';
import { DepartmentFigures } from './DashboardPages';

const LIMIT = 20;

/**
 * «طلبات الشراء» [PRC §2, §9; EP §9.1]: every request of a department for its manager and for his delegates (FLW-4: they
 * read them all, and act only on what they prepared or were asked to complete); for Procurement and the executive,
 * everything that was sent. One list — the server decides which rows each one receives.
 */
export function PurchaseRequestsPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const meta = usePrcMeta();
  const [sp, setSp] = useSearchParams();
  const [term, setTerm] = useState(sp.get('q') ?? '');
  const page = Number(sp.get('page') ?? '1') || 1;
  const params = { state: sp.get('state'), states: sp.get('states'), decision: sp.get('decision'), invoiced: sp.get('invoiced'), typeCode: sp.get('typeCode'), priority: sp.get('priority'), q: sp.get('q'), page, limit: LIMIT };
  const fromDashboard = !!(params.states || params.decision || params.invoiced);
  const list = useQuery({
    queryKey: ['procurement', 'requests', params],
    queryFn: () => get<Paged<PrcRequestRow>>(`/procurement/requests${query(params)}`),
    enabled: !!meta.data && (meta.data.reader || meta.data.canRaise),
  });
  const set = (key: string, value: string) => {
    const next = new URLSearchParams(sp);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== 'page') next.delete('page');
    setSp(next, { replace: true });
  };
  if (meta.isLoading) return <Spinner />;
  if (meta.isError) return <QueryError error={meta.error} onRetry={() => meta.refetch()} />;
  const m = meta.data!;
  if (!m.reader && !m.canRaise) return <EmptyState title={t('prc.requests.noReach')} hint={t('prc.requests.noReachHint')} />;
  const pages = Math.max(1, Math.ceil((list.data?.total ?? 0) / LIMIT));
  return (
    <>
      <PageHeader
        title={t('prc.requests.title')}
        subtitle={m.reader ? t('prc.requests.subtitleProcurement') : t('prc.requests.subtitleDepartment')}
        actions={
          m.canRaise ? (
            <Link to="/purchase-requests/new">
              <Button>{t('prc.requests.new')}</Button>
            </Link>
          ) : undefined
        }
      />
      {m.canSend && !m.reader && <DepartmentFigures />}
      <Card>
        {fromDashboard && (
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <Badge tone="blue">{t('prc.dashboard.filtered')}</Badge>
            <Button
              variant="secondary"
              onClick={() => {
                const next = new URLSearchParams(sp);
                ['states', 'decision', 'invoiced', 'page'].forEach((k) => next.delete(k));
                setSp(next, { replace: true });
              }}
            >
              {t('prc.dashboard.clearFilter')}
            </Button>
          </div>
        )}
        {/* On a phone the filters fold behind one filter button [DECISIONS §46 M1, M7]; from `md` up the row as it was. */}
        <FilterBar
          as="form"
          className="mb-3 grid grid-cols-2 gap-2 lg:grid-cols-5"
          active={activeFilterCount(sp)}
          onClear={() => {
            setTerm('');
            setSp(new URLSearchParams(), { replace: true });
          }}
          onSubmit={(e) => {
            e.preventDefault();
            set('q', term.trim());
          }}
        >
          <Input className="col-span-2" placeholder={t('prc.requests.search')} value={term} onChange={(e) => setTerm(e.target.value)} />
          <Select value={sp.get('state') ?? ''} onChange={(e) => set('state', e.target.value)} aria-label={t('common.status')}>
            <option value="">{t('prc.requests.allStates')}</option>
            {PRC_REQUEST_STATES.map((s) => (
              <option key={s} value={s}>
                {t(`prc.states.${s}`)}
              </option>
            ))}
          </Select>
          <Select value={sp.get('typeCode') ?? ''} onChange={(e) => set('typeCode', e.target.value)} aria-label={t('prc.fields.type')}>
            <option value="">{t('prc.requests.allTypes')}</option>
            {m.types.map((x) => (
              <option key={x.code} value={x.code}>
                {x.nameAr}
              </option>
            ))}
          </Select>
          <Button type="submit" variant="secondary">
            {t('actions.search')}
          </Button>
        </FilterBar>
        {list.isError ? (
          <QueryError error={list.error} onRetry={() => list.refetch()} />
        ) : list.isLoading ? (
          <Spinner />
        ) : !list.data?.items.length ? (
          <EmptyState title={t('prc.requests.empty')} hint={m.canRaise ? t('prc.requests.emptyHint') : undefined} />
        ) : (
          <div className="space-y-2">
            {list.data.items.map((r) => (
              <Link key={r._id} to={`/purchase-requests/${r._id}`} className="block rounded-lg border border-slate-200 p-3 hover:bg-slate-50">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-sm" dir="ltr">
                    {r.number}
                  </span>
                  <span className="flex flex-wrap gap-1">
                    <PriorityBadge priority={r.priority} label={r.priorityAr} />
                    <Badge tone={REQUEST_TONE[r.state]}>{r.stateAr}</Badge>
                  </span>
                </div>
                <div className="mt-1 text-sm font-medium text-slate-900">
                  {r.title || t('prc.requests.noTitle')}
                  {r.itemsCount > 1 && <span className="ms-2 text-xs font-normal text-slate-500">{t('prc.requests.moreItems', { n: r.itemsCount - 1 })}</span>}
                </div>
                <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-slate-500">
                  <span>{r.departmentAr}</span>
                  {r.typeAr && <span>{r.typeAr}</span>}
                  {r.neededBy && <span>{t('prc.fields.neededByShort', { date: formatDate(r.neededBy) })}</span>}
                  {r.buyerName && <span>{t('prc.fields.buyerShort', { name: r.buyerName })}</span>}
                </div>
              </Link>
            ))}
          </div>
        )}
        {pages > 1 && (
          <div className="mt-3 flex items-center justify-between text-sm">
            <Button variant="secondary" disabled={page <= 1} onClick={() => set('page', String(page - 1))}>
              {t('common.prev')}
            </Button>
            <span>{t('common.page', { page, pages })}</span>
            <Button variant="secondary" disabled={page >= pages} onClick={() => set('page', String(page + 1))}>
              {t('common.next')}
            </Button>
          </div>
        )}
      </Card>
    </>
  );
}

interface Line {
  description: string;
  quantity: string;
  unit: string;
  specifications: string;
}
const emptyLine: Line = { description: '', quantity: '', unit: '', specifications: '' };

/**
 * «طلب شراء جديد» [PRC §2; EP §9.1]: the department manager or his delegate describes the need line by line. Saved as a
 * draft; «إرسال» is the manager's step from the request page. While Procurement asks for completion, the same form
 * completes the request.
 */
export function PurchaseRequestFormPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const meta = usePrcMeta();
  const current = useQuery({ queryKey: ['procurement', 'request', id], queryFn: () => get<PrcRequestFull>(`/procurement/requests/${id}`), enabled: !!id });
  const [departmentId, setDepartmentId] = useState('');
  const [typeCode, setTypeCode] = useState('');
  const [lines, setLines] = useState<Line[]>([emptyLine]);
  const [neededBy, setNeededBy] = useState('');
  const [priority, setPriority] = useState<PrcPriority | ''>('');
  const [budget, setBudget] = useState<number | null>(null);
  const [refType, setRefType] = useState('');
  const [refId, setRefId] = useState('');
  const [notes, setNotes] = useState('');
  const [salesService, setSalesService] = useState('');
  const [salesRequestNumber, setSalesRequestNumber] = useState('');
  const [files, setFiles] = useState<Picked[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (loaded || !meta.data) return;
    if (!id) {
      setDepartmentId(meta.data.departments[0]?._id ?? '');
      setLoaded(true);
      return;
    }
    const r = current.data;
    if (!r) return;
    setTypeCode(r.typeCode ?? '');
    setLines(r.items.length ? r.items.map((i) => ({ description: i.description, quantity: String(i.quantity), unit: i.unit, specifications: i.specifications })) : [emptyLine]);
    setNeededBy(r.neededBy ?? '');
    setPriority(r.priority ?? '');
    setBudget(r.estimatedBudgetHalalas);
    setRefType(r.projectRef?.type ?? '');
    setRefId(r.projectRef?.id ?? '');
    setNotes(r.notes);
    setSalesService(r.salesServiceType ?? '');
    setSalesRequestNumber(r.salesRequest?.label.split(' — ')[0] ?? '');
    setLoaded(true);
  }, [id, loaded, meta.data, current.data]);

  const deptId = id ? current.data?.departmentId : departmentId;
  const dept = meta.data?.departments.find((d) => d._id === deptId);
  const save = useMutation({
    mutationFn: () => {
      const items = lines
        .filter((l) => l.description.trim() || l.quantity.trim())
        .map((l) => ({ description: l.description.trim(), quantity: l.quantity.trim() === '' ? NaN : Number(l.quantity), unit: l.unit.trim(), specifications: l.specifications.trim() || undefined }));
      const body = {
        ...(id ? {} : { departmentId: departmentId || undefined }),
        typeCode: typeCode || undefined,
        items,
        neededBy: neededBy || null,
        ...(priority ? { priority } : {}),
        estimatedBudgetHalalas: budget,
        projectRef: refType && refId.trim() ? { type: refType, id: refId.trim() } : null,
        notes: notes.trim(),
        ...(dept?.salesService ? { salesServiceType: salesService || null, salesRequestNumber: salesRequestNumber.trim() || null } : {}),
        attachmentIds: files.map((f) => f.attachmentId),
      };
      return id ? patch<PrcRequestFull>(`/procurement/requests/${id}`, body) : post<PrcRequestFull>('/procurement/requests', body);
    },
    onSuccess: (r) => {
      toast(t('prc.form.saved', { number: r.number }));
      qc.invalidateQueries({ queryKey: ['procurement'] });
      nav(`/purchase-requests/${r._id}`);
    },
  });
  const errors = fieldErrorsFrom(save.error);
  const lineError = (i: number, k: string) => errors[`items.${i}.${k}`];

  if (meta.isLoading || (id && current.isLoading)) return <Spinner />;
  if (meta.isError) return <QueryError error={meta.error} onRetry={() => meta.refetch()} />;
  if (id && current.isError) return <QueryError error={current.error} onRetry={() => current.refetch()} />;
  const m = meta.data!;
  if (!m.canRaise) return <EmptyState title={t('prc.requests.noReach')} hint={t('prc.requests.noReachHint')} />;
  if (id && current.data && !current.data.can.edit) return <EmptyState title={t('prc.form.notEditable')} />;
  const completing = current.data?.state === 'needs_info';
  // R7: only the types the department may ask for (a department with no rule asks for all).
  const types = m.types.filter((x) => (x.active && (!dept?.typeCodes || dept.typeCodes.includes(x.code))) || x.code === typeCode);

  return (
    <>
      <PageHeader title={id ? t('prc.form.editTitle', { number: current.data?.number ?? '' }) : t('prc.requests.new')} subtitle={t('prc.form.subtitle')} />
      <form
        className="space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        {save.isError && <Alert kind="error">{errorMessage(save.error)}</Alert>}
        {completing && current.data?.completion && (
          <Alert kind="warning">
            {t('prc.request.completionAsked', { name: current.data.completion.askedByName })}: {current.data.completion.reason}
          </Alert>
        )}
        <Card title={t('prc.form.sectionRequest')}>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {!id && m.departments.length > 1 && (
              <Field label={t('prc.fields.department')} required error={errors.departmentId}>
                <Select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
                  {m.departments.map((d) => (
                    <option key={d._id} value={d._id}>
                      {d.nameAr}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <Field label={t('prc.fields.type')} required error={errors.typeCode}>
              <Select value={typeCode} onChange={(e) => setTypeCode(e.target.value)}>
                <option value="">—</option>
                {types.map((x) => (
                  <option key={x.code} value={x.code}>
                    {x.nameAr}
                  </option>
                ))}
              </Select>
            </Field>
            {dept?.salesService && (
              <Field label={t('prc.fields.salesService')} required error={errors.salesServiceType} hint={t('prc.fields.salesServiceHint')}>
                <Select value={salesService} onChange={(e) => setSalesService(e.target.value)}>
                  <option value="">—</option>
                  {(m.salesServices ?? []).map((x) => (
                    <option key={x.code} value={x.code}>
                      {x.labelAr}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {dept?.salesService && (
              <Field label={t('prc.fields.salesRequest')} error={errors.salesRequestNumber} hint={t('prc.fields.salesRequestHint')}>
                <Input dir="ltr" value={salesRequestNumber} onChange={(e) => setSalesRequestNumber(e.target.value)} />
              </Field>
            )}
            <Field label={t('prc.fields.neededBy')} required error={errors.neededBy}>
              <DateInput min={riyadhToday()} value={neededBy} onChange={(e) => setNeededBy(e.target.value)} />
            </Field>
            <Field label={t('prc.fields.priority')} required error={errors.priority}>
              <Select value={priority} onChange={(e) => setPriority(e.target.value as PrcPriority | '')}>
                <option value="">—</option>
                {m.priorities.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.labelAr}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        </Card>

        <Card title={t('prc.form.sectionItems')}>
          <p className="mb-2 text-xs text-slate-500">{t('prc.form.itemsHint')}</p>
          {errors.items && <div className="mb-2 text-xs text-red-600">{errors.items}</div>}
          <datalist id="prc-units">
            {m.units.map((u) => (
              <option key={u} value={u} />
            ))}
          </datalist>
          <ol className="space-y-3">
            {lines.map((l, i) => {
              const upd = (next: Partial<Line>) => setLines(lines.map((x, j) => (j === i ? { ...x, ...next } : x)));
              return (
                <li key={i} className="rounded-lg border border-slate-200 p-3">
                  <div className="grid gap-2 sm:grid-cols-6">
                    <div className="sm:col-span-4">
                      <Field label={t('prc.fields.description')} required error={lineError(i, 'description')}>
                        <Input value={l.description} onChange={(e) => upd({ description: e.target.value })} />
                      </Field>
                    </div>
                    <Field label={t('prc.fields.quantity')} required error={lineError(i, 'quantity')}>
                      <Input dir="ltr" inputMode="decimal" value={l.quantity} onChange={(e) => upd({ quantity: e.target.value })} />
                    </Field>
                    <Field label={t('prc.fields.unit')} required error={lineError(i, 'unit')}>
                      <Input list="prc-units" value={l.unit} onChange={(e) => upd({ unit: e.target.value })} />
                    </Field>
                  </div>
                  <div className="mt-2">
                    <Field label={t('prc.fields.specifications')} error={lineError(i, 'specifications')}>
                      <Textarea rows={2} value={l.specifications} onChange={(e) => upd({ specifications: e.target.value })} />
                    </Field>
                  </div>
                  {lines.length > 1 && (
                    <button type="button" className={`mt-1 text-xs text-red-700 hover:underline ${TAP}`} onClick={() => setLines(lines.filter((_, j) => j !== i))}>
                      {t('prc.form.removeLine')}
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
          <Button type="button" variant="secondary" className="mt-3" onClick={() => setLines([...lines, emptyLine])}>
            {t('prc.form.addLine')}
          </Button>
        </Card>

        <Card title={t('prc.form.sectionMore')}>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t('prc.fields.estimatedBudget')} hint={t('prc.form.budgetHint')} error={errors.estimatedBudgetHalalas}>
              <MoneyInput value={budget} onChange={setBudget} invalid={!!errors.estimatedBudgetHalalas} />
            </Field>
            <Field label={t('prc.fields.projectType')}>
              <Select value={refType} onChange={(e) => setRefType(e.target.value)}>
                <option value="">{t('prc.form.noProject')}</option>
                {FIN_PROJECT_REF_TYPES.map((x) => (
                  <option key={x} value={x}>
                    {t(`fin.projectTypes.${x}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('prc.fields.projectNumber')} error={errors.projectRef ?? errors['projectRef.id']}>
              <Input dir="ltr" value={refId} onChange={(e) => setRefId(e.target.value)} disabled={!refType} />
            </Field>
          </div>
          <div className="mt-3">
            <Field label={t('prc.fields.attachments')} hint={t('prc.form.attachmentsHint')} error={errors.attachmentIds}>
              {!!current.data?.attachmentIds.length && (
                <div className="mb-2">
                  <Attachments ids={current.data.attachmentIds} />
                </div>
              )}
              <FilesInput files={files} onChange={setFiles} />
            </Field>
          </div>
          <div className="mt-3">
            <Field label={t('prc.fields.notes')} error={errors.notes}>
              <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </Field>
          </div>
        </Card>

        <FormActions className="flex-wrap">
          <Link to={id ? `/purchase-requests/${id}` : '/purchase-requests'}>
            <Button type="button" variant="secondary" className="max-md:w-full">
              {t('actions.cancel')}
            </Button>
          </Link>
          <Button type="submit" loading={save.isPending}>
            {completing ? t('actions.save') : t('prc.form.saveDraft')}
          </Button>
        </FormActions>
        <p className="text-end text-xs text-slate-500">{completing ? t('prc.form.completionHint') : m.canSend ? t('prc.form.sendHintManager') : t('prc.form.sendHintDelegate')}</p>
      </form>
    </>
  );
}

/**
 * One purchase request, as its department sees it [PRC §2–§4]: what was asked, its files, its state and the log of every
 * step. The manager sends and withdraws here; the manager or delegate answers «طلب استكمال». Procurement works the same
 * record from its own file.
 */
export function PurchaseRequestPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const { formatDate, formatDateTime } = usePrefs();
  const meta = usePrcMeta();
  const q = useQuery({ queryKey: ['procurement', 'request', id], queryFn: () => get<PrcRequestFull>(`/procurement/requests/${id}`) });
  const [dialog, setDialog] = useState<'answer' | 'withdraw' | null>(null);
  const done = (message: string) => {
    toast(message);
    setDialog(null);
    qc.invalidateQueries({ queryKey: ['procurement'] });
  };
  const send = useMutation({ mutationFn: () => post<PrcRequestFull>(`/procurement/requests/${id}/actions`, { action: 'send' }), onSuccess: () => done(t('prc.request.sent')) });
  const remove = useMutation({
    mutationFn: () => del(`/procurement/requests/${id}`),
    onSuccess: () => {
      toast(t('prc.request.removed'));
      qc.invalidateQueries({ queryKey: ['procurement'] });
      nav('/purchase-requests');
    },
  });
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  const r = q.data!;
  const has = (code: string) => r.actions.some((a) => a.code === code);
  const sendErrors = fieldErrorsFrom(send.error);
  return (
    <>
      <PageHeader
        title={`${t('prc.request.title')} ${r.number}`}
        subtitle={`${r.typeAr || t('prc.requests.noType')} — ${r.departmentAr}`}
        actions={
          <div className="flex flex-wrap gap-2">
            <PdfButton kind="procurement.request" id={r._id} />
            {r.can.edit && (
              <Link to={`/purchase-requests/${r._id}/edit`}>
                <Button variant="secondary">{r.state === 'needs_info' ? t('prc.request.complete') : t('actions.edit')}</Button>
              </Link>
            )}
            {r.can.delete && (
              <Button
                variant="secondary"
                loading={remove.isPending}
                onClick={() => {
                  if (window.confirm(t('prc.request.removeConfirm'))) remove.mutate();
                }}
              >
                {t('actions.delete')}
              </Button>
            )}
            {meta.data?.reader && r.state !== 'draft' && (
              <Link to={`/procurement/requests/prc_request/${r._id}`}>
                <Button variant="secondary">{t('prc.request.procurementFile')}</Button>
              </Link>
            )}
            {has('withdraw') && (
              <Button variant="secondary" onClick={() => setDialog('withdraw')}>
                {t('prc.request.withdraw')}
              </Button>
            )}
            {has('answer') && <Button onClick={() => setDialog('answer')}>{t('prc.request.answer')}</Button>}
            {has('send') && (
              <Button loading={send.isPending} onClick={() => send.mutate()}>
                {t('prc.request.send')}
              </Button>
            )}
          </div>
        }
      />
      {(send.isError || remove.isError) && (
        <Alert kind="error">
          {errorMessage(send.error ?? remove.error)}
          {Object.values(sendErrors).length > 0 && (
            <ul className="mt-1 list-disc ps-5">
              {Object.values(sendErrors).map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          )}
        </Alert>
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title={t('prc.request.state')}>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={REQUEST_TONE[r.state]}>{r.stateAr}</Badge>
              <PriorityBadge priority={r.priority} label={r.priorityAr} />
            </div>
            {r.state === 'draft' && r.missing.length > 0 && (
              <div className="mt-3 text-sm text-slate-600">
                {t('prc.request.missing')}
                <ul className="mt-1 list-disc ps-5">
                  {r.missing.map((x) => (
                    <li key={x.path}>{x.message}</li>
                  ))}
                </ul>
              </div>
            )}
            {r.state === 'draft' && r.side === 'delegate' && <p className="mt-2 text-sm text-slate-500">{t('prc.request.delegateDraft')}</p>}
            {/* FLW-4 [DECISIONS §50]: the department's delegate reads every request of his department; the server offers him no step. */}
            {r.departmentReader && <p className="mt-2 text-sm text-slate-500">{t('prc.request.delegateReadOnly')}</p>}
            {r.completion && (
              <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
                <div className="font-medium text-amber-900">{t('prc.request.completionAsked', { name: r.completion.askedByName })}</div>
                <div className="whitespace-pre-wrap text-amber-900">{r.completion.reason}</div>
                {r.completion.answeredAt && (
                  <div className="mt-2 text-slate-700">
                    {t('prc.request.completionAnswer')}: {r.completion.answerNote || '—'} <span className="text-xs text-slate-500">({formatDateTime(r.completion.answeredAt)})</span>
                  </div>
                )}
              </div>
            )}
            {r.rejection && (
              <Alert kind="error">
                {t('prc.request.rejectedBy', { name: r.rejection.byName })}: {r.rejection.reason}
              </Alert>
            )}
            {r.withdrawal && (
              <p className="mt-2 text-sm text-slate-600">
                {t('prc.request.withdrawnBy', { name: r.withdrawal.byName })}: {r.withdrawal.reason}
              </p>
            )}
          </Card>
          {r.order && <OrderSummaryCard order={r.order} />}
          <Card title={t('prc.form.sectionItems')}>
            <ItemsList items={r.items} />
          </Card>
          <Card title={t('prc.fields.attachments')}>
            <Attachments ids={r.attachmentIds} />
          </Card>
          <Card title={t('prc.request.log')}>
            <EventList items={r.log} />
          </Card>
        </div>
        <div className="space-y-4">
          <Card title={t('prc.request.data')}>
            <Row label={t('prc.fields.department')}>{r.departmentAr}</Row>
            <Row label={t('prc.fields.requester')}>{r.requesterName}</Row>
            {r.sentByName && <Row label={t('prc.fields.sentBy')}>{r.sentByName}</Row>}
            {r.sentAt && <Row label={t('prc.fields.sentAt')}>{formatDateTime(r.sentAt)}</Row>}
            <Row label={t('prc.fields.type')}>{r.typeAr || '—'}</Row>
            {r.salesServiceAr && <Row label={t('prc.fields.salesService')}>{r.salesServiceAr}</Row>}
            {r.salesRequest && (
              <Row label={t('prc.fields.salesRequest')}>
                <Link className={`text-brand-700 hover:underline ${TAP}`} to={`/sales/requests/${r.salesRequest.id}`}>
                  {r.salesRequest.label}
                </Link>
              </Row>
            )}
            <Row label={t('prc.fields.neededBy')}>{r.neededBy ? formatDate(r.neededBy) : '—'}</Row>
            <Row label={t('prc.fields.priority')}>{r.priorityAr || '—'}</Row>
            <Row label={t('prc.fields.estimatedBudget')}>{r.estimatedBudgetHalalas != null ? `${sar(r.estimatedBudgetHalalas)} ${t('common.currency')}` : '—'}</Row>
            {r.projectRef && (
              <Row label={r.projectRef.typeAr}>
                <span dir="ltr">{r.projectRef.label || r.projectRef.id}</span>
              </Row>
            )}
            <Row label={t('prc.fields.buyer')}>{r.buyerName || t('prc.case.unassigned')}</Row>
            {r.notes && <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{r.notes}</p>}
          </Card>
        </div>
      </div>
      {dialog === 'answer' && <AnswerDialog id={r._id} onClose={() => setDialog(null)} onDone={() => done(t('prc.request.answered'))} />}
      {dialog === 'withdraw' && <WithdrawDialog id={r._id} onClose={() => setDialog(null)} onDone={() => done(t('prc.request.withdrawn'))} />}
    </>
  );
}

function AnswerDialog({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const [note, setNote] = useState('');
  const [files, setFiles] = useState<Picked[]>([]);
  const m = useMutation({ mutationFn: () => post(`/procurement/requests/${id}/actions`, { action: 'answer', note: note.trim() || undefined, attachmentIds: files.map((f) => f.attachmentId) }), onSuccess: onDone });
  return (
    <Dialog open onClose={onClose} title={t('prc.request.answer')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <p className="text-xs text-slate-500">{t('prc.request.answerHint')}</p>
        <Field label={t('prc.request.answerNote')}>
          <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <FilesInput files={files} onChange={setFiles} />
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={m.isPending} disabled={!note.trim() && !files.length}>
            {t('prc.request.answerSend')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

function WithdrawDialog({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const m = useMutation({ mutationFn: () => post(`/procurement/requests/${id}/actions`, { action: 'withdraw', reason: reason.trim() }), onSuccess: onDone });
  return (
    <Dialog open onClose={onClose} title={t('prc.request.withdraw')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <Field label={t('prc.request.withdrawReason')} required>
          <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={m.isPending} disabled={reason.trim().length < 2}>
            {t('prc.request.withdrawConfirm')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}
