import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CS_IMPORTANCE_AR, CS_PRIORITIES, CS_TRANSFER_STATES, CS_TRANSFER_STATE_AR } from '@eayni/shared';
import { get, post } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { useAuth } from '@/lib/auth';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, Dialog, EmptyState, Field, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea, FormActions, activeFilterCount } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { PRIORITY_TONE, TRANSFER_TONE, query, useTransfersMeta, type ActionView, type ConversationFull, type TransferCard, type TransferFull } from './_data';
import { Attachments, FilesInput, LogList, Row, useFiles, TAP, TAP_ROW } from './_ui';
import { FilterBar } from '@/shared/ui/FilterBar';

/**
 * «نظام تحويل الطلبات إلى الأقسام المختصة» [CS §6.7, §6.13.7]. The same pages serve Customer Service («التحويلات») and
 * the receiving departments («الوارد من خدمة العملاء»): the API decides what each caller sees and may do. A department
 * sees the transfer only — never the conversation behind it.
 */
interface List {
  items: TransferCard[];
  total: number;
  page: number;
  limit: number;
}

function TransferBadges({ t: x }: { t: TransferCard }) {
  const { t } = useTranslation();
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge tone={TRANSFER_TONE[x.state]}>{x.stateAr}</Badge>
      {x.overdue && <Badge tone="red">{t('cs.transfer.late')}</Badge>}
      {x.misrouted && <Badge tone="amber">{t('cs.transfer.misrouted')}</Badge>}
    </span>
  );
}

function TransfersList({ incoming }: { incoming: boolean }) {
  const { t } = useTranslation();
  const { formatDate, formatDateTime } = usePrefs();
  const meta = useTransfersMeta();
  const routed = incoming && !!meta.data?.routed;
  const [sp, setSp] = useSearchParams();
  const f = { state: sp.get('state') ?? '', open: sp.get('open') ?? '', pending: sp.get('pending') ?? (incoming && !sp.get('state') && !sp.get('open') ? 'true' : ''), department: sp.get('department') ?? '', overdue: sp.get('overdue') ?? '', misrouted: sp.get('misrouted') ?? '', mine: sp.get('mine') ?? '', q: sp.get('q') ?? '', from: sp.get('from') ?? '', to: sp.get('to') ?? '' };
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(sp);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k === 'state') {
      next.delete('open');
      next.delete('pending');
      if (!v && incoming) next.set('open', 'all');
    }
    setSp(next, { replace: true });
  };
  const stateValue = f.state || (f.pending ? '__pending' : f.open === 'true' ? '__open' : '');
  const params = { view: incoming ? 'incoming' : 'cs', state: f.state, pending: !f.state && f.pending ? 'true' : undefined, open: !f.state && f.open === 'true' ? 'true' : undefined, department: incoming ? undefined : f.department, overdue: f.overdue, misrouted: f.misrouted, mine: f.mine, q: f.q, from: f.from, to: f.to, limit: 100 };
  const q = useQuery({ queryKey: ['cs', 'transfers', params], queryFn: () => get<List>(`/cs/transfers${query(params)}`) });
  return (
    <>
      <FilterBar
        className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4"
        active={activeFilterCount(sp, { defaults: { open: 'all' } })}
        onClear={() => setSp({}, { replace: true })}
      >
        <Input className="col-span-2 sm:col-span-1" placeholder={t('cs.transfer.search')} defaultValue={f.q} onBlur={(e) => set('q', e.target.value.trim())} onKeyDown={(e) => e.key === 'Enter' && set('q', (e.target as HTMLInputElement).value.trim())} />
        <Select
          value={stateValue}
          onChange={(e) => {
            const v = e.target.value;
            const next = new URLSearchParams(sp);
            for (const k of ['state', 'open', 'pending']) next.delete(k);
            if (v === '__pending') next.set('pending', 'true');
            else if (v === '__open') next.set('open', 'true');
            else if (v) next.set('state', v);
            else if (incoming) next.set('open', 'all');
            setSp(next, { replace: true });
          }}
          aria-label={t('cs.transfer.state')}
        >
          <option value="">{t('cs.inbox.allStates')}</option>
          <option value="__pending">{t('cs.transfer.pendingOnly')}</option>
          <option value="__open">{t('cs.inbox.openOnly')}</option>
          {CS_TRANSFER_STATES.map((s) => (
            <option key={s} value={s}>
              {CS_TRANSFER_STATE_AR[s]}
            </option>
          ))}
        </Select>
        {!incoming && (
          <Select value={f.department} onChange={(e) => set('department', e.target.value)} aria-label={t('cs.transfer.toDepartment')}>
            <option value="">{t('cs.transfer.allDepartments')}</option>
            {meta.data?.departments.map((d) => (
              <option key={d.code} value={d.code}>
                {d.nameAr}
              </option>
            ))}
          </Select>
        )}
        <div className="flex flex-wrap gap-2">
          <Button variant={f.overdue ? 'primary' : 'secondary'} aria-pressed={!!f.overdue} onClick={() => set('overdue', f.overdue ? '' : 'true')}>
            {t('cs.transfer.lateOnly')}
          </Button>
          {!routed && (
            <Button variant={f.mine ? 'primary' : 'secondary'} aria-pressed={!!f.mine} onClick={() => set('mine', f.mine ? '' : 'true')}>
              {t('cs.transfer.mineOnly')}
            </Button>
          )}
        </div>
      </FilterBar>
      {routed && <p className="mb-3 text-sm text-slate-600">{t('cs.transfer.routedHint')}</p>}
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t(routed ? 'cs.transfer.emptyRouted' : incoming ? 'cs.transfer.emptyIncoming' : 'cs.transfer.empty')} />
      ) : (
        <>
          <ul className="space-y-2 lg:hidden">
            {q.data.items.map((x) => (
              <li key={x._id}>
                <Link to={`/cs/transfers/${x._id}`} className="block rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
                  <div className="flex items-start justify-between gap-2">
                    <span className="min-w-0 font-medium text-slate-900">{x.topic}</span>
                    <TransferBadges t={x} />
                  </div>
                  <div className="mt-1 text-xs text-slate-600">
                    {x.customerName}
                    {x.customerNumber ? ` · ${x.customerNumber}` : ''}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                    <span className="tabular">{x.number}</span>
                    <span>{incoming ? x.fromDepartmentAr : x.toDepartmentAr}</span>
                    <Badge tone={PRIORITY_TONE[x.priority]}>{x.importanceAr}</Badge>
                    {x.targetDate && <span className="tabular">{formatDate(x.targetDate)}</span>}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
          <div className="hidden lg:block">
            <Table head={[t('cs.transfer.number'), t('cs.conv.customer'), t('cs.transfer.topic'), t(incoming ? 'cs.transfer.fromDepartment' : 'cs.transfer.toDepartment'), t('cs.transfer.importance'), t('cs.transfer.followUp'), t('cs.transfer.transferredAt'), t('cs.transfer.targetDate'), t('cs.transfer.state')]}>
              {q.data.items.map((x) => (
                <tr key={x._id}>
                  <Td>
                    <Link to={`/cs/transfers/${x._id}`} className="font-medium text-brand-700 hover:underline tabular">
                      {x.number}
                    </Link>
                  </Td>
                  <Td>
                    <div className="font-medium">{x.customerName}</div>
                    <div className="text-xs text-slate-500 tabular">{x.customerNumber ?? ''}</div>
                  </Td>
                  <Td>{x.topic}</Td>
                  <Td>
                    {incoming ? x.fromDepartmentAr : x.toDepartmentAr}
                    {x.assigneeName && <div className="text-xs text-slate-500">{x.assigneeName}</div>}
                  </Td>
                  <Td>
                    <Badge tone={PRIORITY_TONE[x.priority]}>{x.importanceAr}</Badge>
                  </Td>
                  <Td>{x.followUpName}</Td>
                  <Td className="tabular">{formatDateTime(x.transferredAt)}</Td>
                  <Td className="tabular">{x.targetDate ? formatDate(x.targetDate) : '—'}</Td>
                  <Td>
                    <TransferBadges t={x} />
                  </Td>
                </tr>
              ))}
            </Table>
          </div>
          <p className="mt-2 text-xs text-slate-500">{t('cs.inbox.total', { n: q.data.total })}</p>
        </>
      )}
    </>
  );
}

export function TransfersPage() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={t('cs.transfer.title')} subtitle={t('cs.transfer.subtitle')} />
      <TransfersList incoming={false} />
    </>
  );
}
/** «الوارد من خدمة العملاء» — the queue of a receiving department [CS §6.12 «الأقسام المستلمة»]. */
export function IncomingTransfersPage() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={t('cs.transfer.incomingTitle')} subtitle={t('cs.transfer.incomingSubtitle')} />
      <TransfersList incoming />
    </>
  );
}

export function TransferPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { formatDate, formatDateTime } = usePrefs();
  const { user } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const key = ['cs', 'transfer', id];
  const q = useQuery({ queryKey: key, queryFn: () => get<TransferFull>(`/cs/transfers/${id}`) });
  const [action, setAction] = useState<ActionView>();
  const [assigning, setAssigning] = useState(false);
  const done = (x: TransferFull) => {
    qc.setQueryData(key, x);
    void qc.invalidateQueries({ queryKey: ['cs'], refetchType: 'none' });
    setAction(undefined);
    setAssigning(false);
  };
  const take = useMutation({ mutationFn: () => post<TransferFull>(`/cs/transfers/${id}/assign`, { assigneeUserId: user?.id }), onSuccess: done, onError: (e) => toast(errorMessage(e)) });
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  const x = q.data;
  return (
    <>
      <PageHeader
        title={x.topic}
        subtitle={`${x.number} · ${x.fromDepartmentAr} ← ${x.toDepartmentAr}`}
        actions={
          <>
            {x.can.take && (
              <Button loading={take.isPending} onClick={() => take.mutate()}>
                {t('cs.transfer.take')}
              </Button>
            )}
            {x.can.assign && (
              <Button variant="secondary" onClick={() => setAssigning(true)}>
                {t('cs.transfer.assign')}
              </Button>
            )}
          </>
        }
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title={t('cs.transfer.description')}>
            <p className="whitespace-pre-wrap break-words text-sm text-slate-900">{x.description}</p>
            <div className="mt-2">
              <Attachments ids={x.attachmentIds} />
            </div>
          </Card>
          {x.question && (
            <Card title={t('cs.transfer.question')}>
              <p className="whitespace-pre-wrap text-sm text-slate-900">{x.question}</p>
              {x.answer && (
                <p className="mt-2 whitespace-pre-wrap border-t border-slate-100 pt-2 text-sm text-slate-900">
                  <span className="block text-xs text-slate-500">{t('cs.transfer.answer')}</span>
                  {x.answer}
                </p>
              )}
            </Card>
          )}
          {x.misroutedInfo && (
            <Alert kind="warning">
              {t('cs.transfer.misroutedBy', { name: x.misroutedInfo.byName })}: {x.misroutedInfo.reason}
            </Alert>
          )}
          {x.result && (
            <Card title={t('cs.transfer.result')}>
              <p className="whitespace-pre-wrap break-words text-sm text-slate-900">{x.result}</p>
              <p className="mt-1 text-xs text-slate-500">
                {x.resultByName}
                {x.resultAt && ` · ${formatDateTime(x.resultAt)}`}
              </p>
              <div className="mt-2">
                <Attachments ids={x.resultAttachmentIds} />
              </div>
            </Card>
          )}
          <Card title={t('cs.conv.log')}>
            <LogList items={x.log} />
          </Card>
        </div>
        <div className="space-y-4">
          <Card title={t('cs.transfer.state')}>
            <div className="mb-3">
              <TransferBadges t={x} />
              {x.state === 'returned' && <p className="mt-1 text-xs text-amber-800">{t('cs.transfer.provisionalState')}</p>}
            </div>
            <Row label={t('cs.conv.customer')}>
              {x.customerId ? (
                <Link to={`/cs/customers/${x.customerId}`} className={`text-brand-700 hover:underline ${TAP}`}>
                  {x.customerName}
                </Link>
              ) : (
                x.customerName
              )}
            </Row>
            {x.customerNumber && (
              <Row label={t('cs.customer.number')}>
                <span className="tabular">{x.customerNumber}</span>
              </Row>
            )}
            {x.conversationId && (
              <Row label={t('cs.conv.number')}>
                <Link to={`/cs/conversations/${x.conversationId}`} className={`text-brand-700 hover:underline tabular ${TAP}`}>
                  {x.conversationNumber}
                </Link>
              </Row>
            )}
            <Row label={t('cs.transfer.fromDepartment')}>{x.fromDepartmentAr}</Row>
            <Row label={t('cs.transfer.toDepartment')}>{x.toDepartmentAr}</Row>
            <Row label={t('cs.transfer.importance')}>
              <Badge tone={PRIORITY_TONE[x.priority]}>{x.importanceAr}</Badge>
            </Row>
            <Row label={t('cs.transfer.followUp')}>{x.followUpName}</Row>
            <Row label={t('cs.transfer.assignee')}>{x.assigneeName || t('cs.transfer.unassigned')}</Row>
            <Row label={t('cs.transfer.transferredAt')}>
              <span className="tabular">{formatDateTime(x.transferredAt)}</span>
            </Row>
            <Row label={t('cs.transfer.targetDate')}>
              <span className="tabular">{x.targetDate ? formatDate(x.targetDate) : t('cs.transfer.noTargetDate')}</span>
            </Row>
            {!!x.actions.length && (
              <div className="mt-3 flex flex-wrap gap-2">
                {x.actions.map((a) => (
                  <Button key={a.code} variant={a.code === 'complete' || a.code === 'close' ? 'primary' : 'secondary'} onClick={() => setAction(a)}>
                    {a.labelAr}
                  </Button>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>
      {action && <TransferActionDialog id={id} action={action} onClose={() => setAction(undefined)} onDone={done} />}
      {assigning && <AssignTransferDialog id={id} current={x.assigneeUserId} onClose={() => setAssigning(false)} onDone={done} />}
    </>
  );
}

function TransferActionDialog({ id, action, onClose, onDone }: { id: string; action: ActionView; onClose: () => void; onDone: (x: TransferFull) => void }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [result, setResult] = useState('');
  const [misrouted, setMisrouted] = useState(false);
  const [files, setFiles] = useFiles();
  const complete = action.code === 'complete';
  const needsText = action.requireReason || action.code === 'answer';
  const m = useMutation({
    mutationFn: () =>
      post<TransferFull>(`/cs/transfers/${id}/actions`, {
        action: action.code,
        reason: reason.trim() || undefined,
        ...(complete ? { result: result.trim(), attachmentIds: files.map((f) => f.attachmentId) } : {}),
        ...(action.code === 'withdraw' && misrouted ? { misrouted: true } : {}),
      }),
    onSuccess: onDone,
  });
  return (
    <Dialog open onClose={onClose} title={action.labelAr}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        {complete ? (
          <>
            <Field label={t('cs.transfer.result')} required hint={t('cs.transfer.resultHint')}>
              <Textarea value={result} onChange={(e) => setResult(e.target.value)} rows={4} required />
            </Field>
            <FilesInput files={files} onChange={setFiles} label={t('cs.conv.attachments')} />
          </>
        ) : (
          <Field label={t(action.code === 'answer' ? 'cs.transfer.answer' : action.code === 'ask_cs' ? 'cs.transfer.question' : 'cs.common.reason')} required={needsText}>
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} required={needsText} />
          </Field>
        )}
        {action.code === 'withdraw' && (
          <label className={`flex items-center gap-2 text-sm ${TAP_ROW}`}>
            <input type="checkbox" checked={misrouted} onChange={(e) => setMisrouted(e.target.checked)} />
            {t('cs.transfer.withdrawMisrouted')}
          </label>
        )}
        {action.code === 'close' && <p className="text-sm text-slate-600">{t('cs.transfer.closeHint')}</p>}
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={m.isPending}>
            {t('actions.confirm')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

function AssignTransferDialog({ id, current, onClose, onDone }: { id: string; current: string | null; onClose: () => void; onDone: (x: TransferFull) => void }) {
  const { t } = useTranslation();
  const staff = useQuery({ queryKey: ['cs', 'transfers', 'staff'], queryFn: () => get<{ items: { userId: string; fullNameAr: string }[] }>('/cs/transfers/staff') });
  const [assignee, setAssignee] = useState('');
  const m = useMutation({ mutationFn: () => post<TransferFull>(`/cs/transfers/${id}/assign`, { assigneeUserId: assignee }), onSuccess: onDone });
  return (
    <Dialog open onClose={onClose} title={t('cs.transfer.assign')}>
      <div className="space-y-3">
        <Field label={t('cs.transfer.assignee')} required>
          <Select value={assignee} onChange={(e) => setAssignee(e.target.value)}>
            <option value="">{t('cs.common.choose')}</option>
            {staff.data?.items
              .filter((s) => s.userId !== current)
              .map((s) => (
                <option key={s.userId} value={s.userId}>
                  {s.fullNameAr}
                </option>
              ))}
          </Select>
        </Field>
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button loading={m.isPending} disabled={!assignee} onClick={() => m.mutate()}>
            {t('actions.confirm')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

/** «تحويل إلى قسم»: the data of CS §6.7 the agent gives; the rest is set by the system. */
export function NewTransferDialog({ conversation, onClose, onDone }: { conversation: ConversationFull; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const meta = useTransfersMeta();
  const [files, setFiles] = useFiles();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [f, setF] = useState({ toDepartment: '', topic: '', priority: conversation.priority, description: '', targetDate: '' });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value, ...(k === 'toDepartment' ? { topic: '' } : {}) }));
  const topics = meta.data?.departments.find((d) => d.code === f.toDepartment)?.topics ?? [];
  const m = useMutation({
    mutationFn: () => post<TransferFull>(`/cs/conversations/${conversation._id}/transfers`, { toDepartment: f.toDepartment, topic: f.topic.trim(), priority: f.priority, description: f.description.trim(), targetDate: f.targetDate || undefined, attachmentIds: files.map((x) => x.attachmentId) }),
    onSuccess: (x) => {
      toast(t('cs.transfer.created', { number: x.number, department: x.toDepartmentAr }));
      onDone();
    },
    onError: (e) => setErrors(fieldErrorsFrom(e)),
  });
  return (
    <Dialog open onClose={onClose} title={t('cs.transfer.new')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          setErrors({});
          m.mutate();
        }}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('cs.transfer.toDepartment')} required error={errors.toDepartment}>
            <Select value={f.toDepartment} onChange={set('toDepartment')} required>
              <option value="">{t('cs.common.choose')}</option>
              {meta.data?.departments.map((d) => (
                <option key={d.code} value={d.code}>
                  {d.nameAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('cs.transfer.topic')} required error={errors.topic}>
            {topics.length ? (
              <Select value={f.topic} onChange={set('topic')} required>
                <option value="">{t('cs.common.choose')}</option>
                {topics.map((x) => <option key={x}>{x}</option>)}
              </Select>
            ) : (
              <Input value={f.topic} onChange={set('topic')} required maxLength={80} />
            )}
          </Field>
          <Field label={t('cs.transfer.importance')} required>
            <Select value={f.priority} onChange={set('priority')}>
              {CS_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {CS_IMPORTANCE_AR[p]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('cs.transfer.targetDate')} error={errors.targetDate} hint={t('cs.transfer.targetDateHint')}>
            <Input type="date" value={f.targetDate} onChange={set('targetDate')} />
          </Field>
        </div>
        <Field label={t('cs.transfer.description')} required error={errors.description} hint={t('cs.transfer.descriptionHint')}>
          <Textarea value={f.description} onChange={set('description')} rows={4} required />
        </Field>
        <FilesInput files={files} onChange={setFiles} label={t('cs.conv.attachments')} />
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={m.isPending}>
            {t('cs.transfer.send')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}
