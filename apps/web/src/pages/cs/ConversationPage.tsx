import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CS_CONVERSATION_TYPES, CS_CONVERSATION_TYPE_AR, CS_PRIORITIES, CS_PRIORITY_AR } from '@eayni/shared';
import { get, patch, post } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { localInputToIso } from '@/lib/dates';
import { useAuth } from '@/lib/auth';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, Dialog, Field, Input, PageHeader, QueryError, Select, Spinner, Textarea } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { PRIORITY_TONE, TRANSFER_TONE, useCsMeta, type ActionView, type ConversationFull, type MessageRow } from './_data';
import { Attachments, FilesInput, LogList, Row, StateBadges, useFiles } from './_ui';
import { CustomerSearch, NewCustomerDialog } from './CustomerPicker';
import { NewTransferDialog } from './TransfersPages';
import { NewLeadDialog, leadStateAr } from './LeadsPage';

/**
 * صفحة المحادثة [CS §6.5]: the thread (messages, replies, calls, internal notes), the customer card, the state with its
 * result and rating, and the log. Replies are typed here and sent from the channel's own tool until a channel is
 * connected (DECISIONS §27 Q1); internal notes are marked and never leave the department.
 */
const KIND_STYLE: Record<MessageRow['kind'], string> = {
  inbound: 'border-slate-200 bg-white',
  outbound: 'border-brand-200 bg-brand-50',
  call: 'border-sky-200 bg-sky-50',
  internal_note: 'border-amber-200 bg-amber-50',
};

export function ConversationPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const { user } = useAuth();
  const meta = useCsMeta();
  const qc = useQueryClient();
  const toast = useToast();
  const key = ['cs', 'conversation', id];
  const q = useQuery({ queryKey: key, queryFn: () => get<ConversationFull>(`/cs/conversations/${id}`) });
  const [action, setAction] = useState<ActionView>();
  const [dialog, setDialog] = useState<'edit' | 'assign' | 'link' | 'newCustomer' | 'rate' | 'transfer' | 'lead' | 'email'>();
  const done = (c: ConversationFull) => {
    qc.setQueryData(key, c);
    void qc.invalidateQueries({ queryKey: ['cs'], refetchType: 'none' });
    setAction(undefined);
    setDialog(undefined);
  };
  const take = useMutation({ mutationFn: () => post<ConversationFull>(`/cs/conversations/${id}/assign`, { assigneeUserId: user?.id }), onSuccess: done, onError: (e) => toast(errorMessage(e)) });
  const link = useMutation({ mutationFn: (customerId: string) => post<ConversationFull>(`/cs/conversations/${id}/customer`, { customerId }), onSuccess: done, onError: (e) => toast(errorMessage(e)) });
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  const c = q.data;
  return (
    <>
      <PageHeader
        title={c.subject}
        subtitle={`${c.number} · ${c.channelAr}${c.platform ? ` · ${c.platform}` : ''} · ${c.typeAr}`}
        actions={
          <>
            {c.can.take && (
              <Button loading={take.isPending} onClick={() => take.mutate()}>
                {t('cs.conv.take')}
              </Button>
            )}
            {c.can.assign && (
              <Button variant="secondary" onClick={() => setDialog('assign')}>
                {t('cs.conv.assign')}
              </Button>
            )}
            {c.can.message && (
              <Button variant="secondary" onClick={() => setDialog('email')}>
                {t('cs.email.compose')}
              </Button>
            )}
            {c.can.transfer && (
              <Button variant="secondary" onClick={() => setDialog('transfer')}>
                {t('cs.transfer.new')}
              </Button>
            )}
            {c.can.lead && (
              <Button variant="secondary" onClick={() => setDialog('lead')}>
                {t('cs.lead.new')}
              </Button>
            )}
            {c.can.edit && (
              <Button variant="secondary" onClick={() => setDialog('edit')}>
                {t('actions.edit')}
              </Button>
            )}
          </>
        }
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title={t('cs.conv.thread')}>
            <ol className="space-y-2">
              {c.messages.map((m) => (
                <li key={m._id} className={`rounded-lg border px-3 py-2 text-sm ${KIND_STYLE[m.kind]}`}>
                  <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                    <span className="font-medium text-slate-700">
                      {t(`cs.msg.kind.${m.kind}`)}
                      {m.call && ` — ${t(`cs.msg.direction.${m.call.direction}`)}`}
                      {m.authorName && ` · ${m.authorName}`}
                    </span>
                    <span className="tabular">{formatDateTime(m.occurredAt)}</span>
                  </div>
                  <p className="whitespace-pre-wrap break-words text-slate-900">{m.body}</p>
                  {m.call?.outcome && (
                    <p className="mt-1 text-xs text-slate-600">
                      {t('cs.msg.outcome')}: {m.call.outcome}
                    </p>
                  )}
                  {m.call?.followUpTaskId && (
                    <Link to={`/tasks/${m.call.followUpTaskId}`} className="mt-1 inline-block text-xs text-brand-700 hover:underline">
                      {t('cs.msg.followUpTask', { number: m.call.followUpTaskNumber })}
                    </Link>
                  )}
                  {m.kind === 'outbound' && m.delivery === 'recorded' && <p className="mt-1 text-xs text-slate-500">{t('cs.msg.sentOutside')}</p>}
                  {m.kind === 'internal_note' && <p className="mt-1 text-xs text-amber-800">{t('cs.msg.internalHint')}</p>}
                  <div className="mt-1">
                    <Attachments ids={m.attachmentIds} />
                  </div>
                </li>
              ))}
            </ol>
            {c.can.message ? <Composer id={id} onDone={done} /> : <p className="mt-3 text-xs text-slate-500">{t(c.state === 'closed' ? 'cs.conv.closedReadOnly' : 'cs.conv.viewOnly')}</p>}
          </Card>
          {(c.resolution || c.rating) && (
            <Card title={t('cs.conv.resolution')}>
              {c.resolution && <p className="whitespace-pre-wrap text-sm text-slate-900">{c.resolution}</p>}
              {c.rating && (
                <p className="mt-2 text-sm text-slate-700">
                  {t('cs.conv.rating')}: <span className="font-semibold tabular">{t('cs.conv.ratingOf', { score: c.rating.score })}</span>
                  {c.rating.comment && ` — ${c.rating.comment}`} <Badge tone="slate">{t(`cs.conv.ratingSource.${c.rating.source}`, { defaultValue: c.rating.source })}</Badge>
                </p>
              )}
            </Card>
          )}
          <Card title={t('cs.conv.log')}>
            <LogList items={c.log} />
          </Card>
        </div>
        <div className="space-y-4">
          <Card title={t('cs.conv.state')}>
            <div className="mb-3">
              <StateBadges c={c} />
            </div>
            <Row label={t('cs.conv.assignee')}>{c.assigneeName || t('cs.inbox.unassigned')}</Row>
            <Row label={t('cs.conv.priority')}>
              <Badge tone={PRIORITY_TONE[c.priority]}>{c.priorityAr}</Badge>
            </Row>
            <Row label={t('cs.conv.receivedAt')}>
              <span className="tabular">{formatDateTime(c.receivedAt)}</span>
            </Row>
            <Row label={t('cs.conv.firstResponseAt')}>
              <span className="tabular">{c.firstResponseAt ? formatDateTime(c.firstResponseAt) : '—'}</span>
            </Row>
            <Row label={t('cs.conv.responseDue')}>
              <span className="tabular">{c.responseDueAt ? formatDateTime(c.responseDueAt) : t('cs.conv.noTarget')}</span>
            </Row>
            <Row label={t('cs.conv.resolveDue')}>
              <span className="tabular">{c.resolveDueAt ? formatDateTime(c.resolveDueAt) : c.targetsSet.resolution ? t('cs.conv.clockPaused') : t('cs.conv.noTarget')}</span>
            </Row>
            {c.waitedMinutes > 0 && <Row label={t('cs.conv.waited')}>{t('cs.conv.minutes', { n: c.waitedMinutes })}</Row>}
            {c.previous && (
              <Row label={t('cs.conv.previous')}>
                <Link to={`/cs/conversations/${c.previous._id}`} className="text-brand-700 hover:underline tabular">
                  {c.previous.number}
                </Link>
              </Row>
            )}
            {(!!c.actions.length || c.can.rate) && (
              <div className="mt-3 flex flex-wrap gap-2">
                {c.actions.map((a) => (
                  <Button key={a.code} variant={a.code === 'complete' || a.code === 'close' ? 'primary' : 'secondary'} onClick={() => setAction(a)}>
                    {a.labelAr}
                  </Button>
                ))}
                {c.can.rate && c.state === 'closed' && (
                  <Button variant="secondary" onClick={() => setDialog('rate')}>
                    {t('cs.conv.recordRating')}
                  </Button>
                )}
              </div>
            )}
          </Card>
          <Card title={t('cs.conv.customer')}>
            {c.customer ? (
              <>
                <Link to={`/cs/customers/${c.customer._id}`} className="font-medium text-brand-700 hover:underline">
                  {c.customer.nameAr}
                </Link>
                <Row label={t('cs.customer.number')}>
                  <span className="tabular">{c.customer.number}</span>
                </Row>
                <Row label={t('cs.customer.kindLabel')}>{t(`cs.customer.kind.${c.customer.kind}`)}</Row>
                <Row label={t('cs.customer.phone')}>
                  <span className="tabular" dir="ltr">{c.customer.phone ?? '—'}</span>
                </Row>
                {c.customer.city && <Row label={t('cs.customer.city')}>{c.customer.city}</Row>}
              </>
            ) : (
              <>
                <div className="font-medium text-slate-900">{c.contact?.name}</div>
                <Row label={t('cs.customer.phone')}>
                  <span className="tabular" dir="ltr">{c.contact?.phone ?? '—'}</span>
                </Row>
                {c.contact?.organizationName && <Row label={t('cs.customer.organization')}>{c.contact.organizationName}</Row>}
                <Alert kind="info">{t('cs.customer.notLinked')}</Alert>
                {c.can.link && (
                  <div className="mt-2 space-y-2">
                    {c.suggestedCustomers.map((s) => (
                      <Button key={s._id} variant="secondary" className="w-full" loading={link.isPending} onClick={() => link.mutate(s._id)}>
                        {t('cs.customer.linkTo', { name: s.nameAr, number: s.number })}
                      </Button>
                    ))}
                    <div className="flex flex-wrap gap-2">
                      <Button variant="secondary" onClick={() => setDialog('link')}>
                        {t('cs.customer.link')}
                      </Button>
                      {meta.data?.can.createCustomer && (
                        <Button variant="secondary" onClick={() => setDialog('newCustomer')}>
                          {t('cs.customer.new')}
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </Card>
          {!!c.transfers.length && (
            <Card title={t('cs.transfer.title')}>
              <ul className="divide-y divide-slate-100 text-sm">
                {c.transfers.map((x) => (
                  <li key={x._id} className="py-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Link to={`/cs/transfers/${x._id}`} className="font-medium text-brand-700 hover:underline">
                        {x.toDepartmentAr} — {x.topic}
                      </Link>
                      <Badge tone={x.overdue ? 'red' : TRANSFER_TONE[x.state]}>{x.stateAr}</Badge>
                    </div>
                    <div className="text-xs text-slate-500">
                      <span className="tabular">{x.number}</span> · {x.followUpName}
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {c.lead && (
            <Card title={t('cs.lead.card')}>
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="font-medium tabular">{c.lead.number}</span>
                <Badge tone={c.lead.converted ? 'green' : 'blue'}>{leadStateAr(c.lead.state)}</Badge>
              </div>
              <Row label={t('cs.lead.target')}>{t(`cs.referLead.targets.${c.lead.targetDepartment}`, { defaultValue: c.lead.targetDepartment })}</Row>
              <Row label={t('cs.lead.assignee')}>{c.lead.assigneeName || '—'}</Row>
              <Row label={t('cs.lead.outcome')}>{c.lead.outcome || '—'}</Row>
            </Card>
          )}
          {!!c.earlier.length && (
            <Card title={t('cs.conv.earlier')}>
              <ul className="divide-y divide-slate-100 text-sm">
                {c.earlier.map((e) => (
                  <li key={e._id} className="py-1.5">
                    <Link to={`/cs/conversations/${e._id}`} className="font-medium text-brand-700 hover:underline">
                      {e.subject}
                    </Link>
                    <div className="text-xs text-slate-500">
                      <span className="tabular">{e.number}</span> · {e.typeAr} · {e.stateAr} · <span className="tabular">{formatDateTime(e.receivedAt)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {!!c.attachmentIds.length && (
            <Card title={t('cs.conv.attachments')}>
              <Attachments ids={c.attachmentIds} />
            </Card>
          )}
        </div>
      </div>
      {action && <ActionDialog id={id} action={action} onClose={() => setAction(undefined)} onDone={done} />}
      {dialog === 'edit' && <EditDialog c={c} onClose={() => setDialog(undefined)} onDone={done} />}
      {dialog === 'assign' && <AssignDialog c={c} onClose={() => setDialog(undefined)} onDone={done} />}
      {dialog === 'transfer' && <NewTransferDialog conversation={c} onClose={() => setDialog(undefined)} onDone={() => (setDialog(undefined), void q.refetch(), void qc.invalidateQueries({ queryKey: ['cs', 'transfers'] }))} />}
      {dialog === 'lead' && <NewLeadDialog conversation={c} types={meta.data?.leadEntityTypes ?? []} onClose={() => setDialog(undefined)} onDone={() => (setDialog(undefined), void q.refetch(), void qc.invalidateQueries({ queryKey: ['cs', 'leads'] }))} />}
      {dialog === 'email' && <EmailDialog c={c} onClose={() => setDialog(undefined)} onDone={() => void q.refetch()} />}
      {dialog === 'rate' && <RatingDialog id={id} onClose={() => setDialog(undefined)} onDone={done} />}
      {dialog === 'link' && (
        <Dialog open onClose={() => setDialog(undefined)} title={t('cs.customer.link')}>
          <CustomerSearch initial={c.contact?.phone ?? ''} onPick={(x) => link.mutate(x._id)} />
        </Dialog>
      )}
      {dialog === 'newCustomer' && <NewCustomerDialog initial={{ nameAr: c.contact?.name, phone: c.contact?.phone ?? '' }} onClose={() => setDialog(undefined)} onCreated={(x) => link.mutate(x._id)} />}
    </>
  );
}

/** Reply, customer message, call or internal note — appended to the thread; nothing is ever edited or removed. */
function Composer({ id, onDone }: { id: string; onDone: (c: ConversationFull) => void }) {
  const { t } = useTranslation();
  const [kind, setKind] = useState<MessageRow['kind']>('outbound');
  const [body, setBody] = useState('');
  const [direction, setDirection] = useState('incoming');
  const [outcome, setOutcome] = useState('');
  const [followUp, setFollowUp] = useState(false);
  const [followTitle, setFollowTitle] = useState('');
  const [followDue, setFollowDue] = useState('');
  const [files, setFiles] = useFiles();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const m = useMutation({
    mutationFn: () =>
      post<ConversationFull>(`/cs/conversations/${id}/messages`, {
        kind,
        body: body.trim(),
        attachmentIds: files.map((x) => x.attachmentId),
        ...(kind === 'call' ? { call: { direction, outcome: outcome.trim() || undefined, ...(followUp ? { followUp: { title: followTitle.trim(), dueAt: localInputToIso(followDue) } } : {}) } } : {}),
      }),
    onSuccess: (c) => {
      setBody('');
      setOutcome('');
      setFollowUp(false);
      setFollowTitle('');
      setFollowDue('');
      setFiles([]);
      setErrors({});
      onDone(c);
    },
    onError: (e) => setErrors(fieldErrorsFrom(e)),
  });
  return (
    <form
      className="mt-4 space-y-3 border-t border-slate-100 pt-3"
      onSubmit={(e) => {
        e.preventDefault();
        m.mutate();
      }}
    >
      <div className="flex flex-wrap gap-2" role="tablist">
        {(['outbound', 'inbound', 'call', 'internal_note'] as const).map((k) => (
          <Button key={k} type="button" variant={k === kind ? 'primary' : 'secondary'} role="tab" aria-selected={k === kind} onClick={() => setKind(k)}>
            {t(`cs.msg.add.${k}`)}
          </Button>
        ))}
      </div>
      {kind === 'call' && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('cs.msg.directionLabel')}>
            <Select value={direction} onChange={(e) => setDirection(e.target.value)}>
              <option value="incoming">{t('cs.msg.direction.incoming')}</option>
              <option value="outgoing">{t('cs.msg.direction.outgoing')}</option>
            </Select>
          </Field>
          <Field label={t('cs.msg.outcome')}>
            <Input value={outcome} onChange={(e) => setOutcome(e.target.value)} />
          </Field>
        </div>
      )}
      <Field label={t(`cs.msg.body.${kind}`)} required error={errors.body}>
        <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} required />
      </Field>
      {kind === 'call' && (
        <div className="space-y-3 rounded-lg border border-slate-200 p-3">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={followUp} onChange={(e) => setFollowUp(e.target.checked)} />
            {t('cs.msg.followUp')}
          </label>
          {followUp && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label={t('cs.msg.followUpTitle')} required error={errors['call.followUp.title'] ?? errors['call.followUp']}>
                <Input value={followTitle} onChange={(e) => setFollowTitle(e.target.value)} required />
              </Field>
              <Field label={t('cs.msg.followUpDue')} required error={errors['call.followUp.dueAt']}>
                <Input type="datetime-local" value={followDue} onChange={(e) => setFollowDue(e.target.value)} required />
              </Field>
            </div>
          )}
        </div>
      )}
      {kind === 'outbound' && <p className="text-xs text-slate-500">{t('cs.msg.sentOutsideHint')}</p>}
      {kind === 'internal_note' && <p className="text-xs text-amber-800">{t('cs.msg.internalHint')}</p>}
      <FilesInput files={files} onChange={setFiles} label={t('cs.conv.attachments')} />
      {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
      <div className="flex justify-end">
        <Button type="submit" loading={m.isPending}>
          {t('cs.msg.save')}
        </Button>
      </div>
    </form>
  );
}

function ActionDialog({ id, action, onClose, onDone }: { id: string; action: ActionView; onClose: () => void; onDone: (c: ConversationFull) => void }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [resolution, setResolution] = useState('');
  const [score, setScore] = useState('');
  const [comment, setComment] = useState('');
  const m = useMutation({
    mutationFn: () =>
      post<ConversationFull>(`/cs/conversations/${id}/actions`, {
        action: action.code,
        reason: reason.trim() || undefined,
        ...(action.code === 'complete' ? { resolution: resolution.trim() } : {}),
        ...(action.code === 'close' && score ? { rating: { score: Number(score), comment: comment.trim() || undefined } } : {}),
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
        {action.code === 'complete' && (
          <Field label={t('cs.conv.resolution')} required hint={t('cs.conv.resolutionHint')}>
            <Textarea value={resolution} onChange={(e) => setResolution(e.target.value)} rows={4} required />
          </Field>
        )}
        {action.code === 'close' && (
          <>
            <p className="text-sm text-slate-600">{t('cs.conv.closeHint')}</p>
            <Field label={t('cs.conv.rating')} hint={t('cs.conv.ratingHint')}>
              <Select value={score} onChange={(e) => setScore(e.target.value)}>
                <option value="">{t('cs.conv.noRating')}</option>
                {[5, 4, 3, 2, 1].map((n) => (
                  <option key={n} value={n}>
                    {t('cs.conv.ratingOf', { score: n })}
                  </option>
                ))}
              </Select>
            </Field>
            {score && (
              <Field label={t('cs.conv.ratingComment')}>
                <Input value={comment} onChange={(e) => setComment(e.target.value)} />
              </Field>
            )}
          </>
        )}
        {(action.requireReason || !['complete', 'close'].includes(action.code)) && (
          <Field label={t('cs.common.reason')} required={action.requireReason}>
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} required={action.requireReason} />
          </Field>
        )}
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={m.isPending}>
            {t('actions.confirm')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function RatingDialog({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: (c: ConversationFull) => void }) {
  const { t } = useTranslation();
  const [score, setScore] = useState('5');
  const [comment, setComment] = useState('');
  const m = useMutation({ mutationFn: () => post<ConversationFull>(`/cs/conversations/${id}/rating`, { score: Number(score), comment: comment.trim() || undefined }), onSuccess: onDone });
  return (
    <Dialog open onClose={onClose} title={t('cs.conv.recordRating')}>
      <div className="space-y-3">
        <Field label={t('cs.conv.rating')} hint={t('cs.conv.ratingHint')}>
          <Select value={score} onChange={(e) => setScore(e.target.value)}>
            {[5, 4, 3, 2, 1].map((n) => (
              <option key={n} value={n}>
                {t('cs.conv.ratingOf', { score: n })}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('cs.conv.ratingComment')}>
          <Input value={comment} onChange={(e) => setComment(e.target.value)} />
        </Field>
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button loading={m.isPending} onClick={() => m.mutate()}>
            {t('actions.save')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function AssignDialog({ c, onClose, onDone }: { c: ConversationFull; onClose: () => void; onDone: (c: ConversationFull) => void }) {
  const { t } = useTranslation();
  const meta = useCsMeta();
  const [assignee, setAssignee] = useState('');
  const [reason, setReason] = useState('');
  const m = useMutation({ mutationFn: () => post<ConversationFull>(`/cs/conversations/${c._id}/assign`, { assigneeUserId: assignee, reason: reason.trim() || undefined }), onSuccess: onDone });
  return (
    <Dialog open onClose={onClose} title={t('cs.conv.assign')}>
      <div className="space-y-3">
        <Field label={t('cs.conv.assignee')} required>
          <Select value={assignee} onChange={(e) => setAssignee(e.target.value)}>
            <option value="">{t('cs.common.choose')}</option>
            {meta.data?.agents
              .filter((a) => a.userId !== c.assigneeUserId)
              .map((a) => (
                <option key={a.userId} value={a.userId}>
                  {a.fullNameAr}
                </option>
              ))}
          </Select>
        </Field>
        {c.assigneeUserId && (
          <Field label={t('cs.conv.reassignReason')} required>
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} />
          </Field>
        )}
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button loading={m.isPending} disabled={!assignee} onClick={() => m.mutate()}>
            {t('actions.confirm')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function EditDialog({ c, onClose, onDone }: { c: ConversationFull; onClose: () => void; onDone: (c: ConversationFull) => void }) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const [f, setF] = useState({ subject: c.subject, type: c.type, priority: c.priority, previousConversationId: c.previous?._id ?? '' });
  const [files, setFiles] = useFiles();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));
  const m = useMutation({
    mutationFn: () =>
      patch<ConversationFull>(`/cs/conversations/${c._id}`, {
        ...(f.subject.trim() !== c.subject ? { subject: f.subject.trim() } : {}),
        ...(f.type !== c.type ? { type: f.type } : {}),
        ...(f.priority !== c.priority ? { priority: f.priority } : {}),
        ...(f.previousConversationId !== (c.previous?._id ?? '') ? { previousConversationId: f.previousConversationId || null } : {}),
        ...(files.length ? { addAttachmentIds: files.map((x) => x.attachmentId) } : {}),
      }),
    onSuccess: onDone,
  });
  return (
    <Dialog open onClose={onClose} title={t('cs.conv.edit')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        <Field label={t('cs.conv.subject')} required>
          <Input value={f.subject} onChange={set('subject')} required maxLength={200} />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('cs.conv.type')}>
            <Select value={f.type} onChange={set('type')}>
              {CS_CONVERSATION_TYPES.map((s) => (
                <option key={s} value={s}>
                  {CS_CONVERSATION_TYPE_AR[s]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('cs.conv.priority')}>
            <Select value={f.priority} onChange={set('priority')}>
              {CS_PRIORITIES.map((s) => (
                <option key={s} value={s}>
                  {CS_PRIORITY_AR[s]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {!!c.earlier.length && (
          <Field label={t('cs.conv.previous')} hint={t('cs.conv.previousHint')}>
            <Select value={f.previousConversationId} onChange={set('previousConversationId')}>
              <option value="">{t('cs.common.none')}</option>
              {c.earlier.map((e) => (
                <option key={e._id} value={e._id}>
                  {`${e.number} — ${e.typeAr} — ${e.subject} (${formatDateTime(e.receivedAt)})`}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <FilesInput files={files} onChange={setFiles} label={t('cs.conv.attachments')} />
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={m.isPending}>
            {t('actions.save')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/**
 * «إمكانية الرد وإرسال البريد الإلكتروني من داخل النظام» [CS §6.4, §6.9]: composed here and kept in the thread and in
 * the customer's correspondence; while the mailbox provider is not connected the message is a draft opened in the
 * agent's own mail client, then marked «أُرسلت خارج النظام».
 */
function EmailDialog({ c, onClose, onDone }: { c: ConversationFull; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const files = [...new Set([...c.attachmentIds, ...c.messages.flatMap((m) => m.attachmentIds)])];
  const [f, setF] = useState({ to: c.customer?.email ?? c.contact?.email ?? '', cc: '', subject: c.subject, body: '' });
  const [picked, setPicked] = useState<string[]>([]);
  const [draft, setDraft] = useState<{ emailMessageId: string; mailto: string; state: string }>();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));
  const list = (v: string) => v.split(/[;,\s]+/).map((x) => x.trim()).filter(Boolean);
  const m = useMutation({
    mutationFn: () => post<{ emailMessageId: string; mailto: string; state: string }>(`/cs/conversations/${c._id}/email`, { to: list(f.to), cc: list(f.cc), subject: f.subject.trim(), body: f.body.trim(), attachmentIds: picked }),
    onSuccess: (r) => {
      onDone();
      if (r.state === 'sent') {
        toast(t('cs.email.sent'));
        onClose();
      } else setDraft(r);
    },
  });
  const mark = useMutation({
    mutationFn: () => post(`/cs/emails/${draft?.emailMessageId}/sent`),
    onSuccess: () => {
      onDone();
      toast(t('cs.email.markedSent'));
      onClose();
    },
  });
  return (
    <Dialog open onClose={onClose} title={t('cs.email.compose')}>
      {draft ? (
        <div className="space-y-3">
          <Alert kind="info">{t('cs.email.draftHint')}</Alert>
          <a href={draft.mailto} className="inline-flex min-h-11 items-center rounded-lg bg-brand-700 px-4 text-sm font-medium text-white">
            {t('cs.share.openMail')}
          </a>
          {mark.isError && <Alert kind="error">{errorMessage(mark.error)}</Alert>}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>
              {t('actions.close')}
            </Button>
            <Button loading={mark.isPending} onClick={() => mark.mutate()}>
              {t('cs.email.markSent')}
            </Button>
          </div>
        </div>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            m.mutate();
          }}
        >
          <Field label={t('cs.email.to')} required hint={t('cs.email.toHint')}>
            <Input value={f.to} onChange={set('to')} dir="ltr" required />
          </Field>
          <Field label={t('cs.email.cc')}>
            <Input value={f.cc} onChange={set('cc')} dir="ltr" />
          </Field>
          <Field label={t('cs.email.subject')} required>
            <Input value={f.subject} onChange={set('subject')} required maxLength={200} />
          </Field>
          <Field label={t('cs.email.body')} required>
            <Textarea value={f.body} onChange={set('body')} rows={6} required />
          </Field>
          {!!files.length && (
            <div className="space-y-1">
              <div className="text-sm font-medium text-slate-700">{t('cs.email.attachFromConversation')}</div>
              {files.map((a, i) => (
                <label key={a} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={picked.includes(a)} onChange={(e) => setPicked(e.target.checked ? [...picked, a] : picked.filter((x) => x !== a))} />
                  {t('cs.common.attachment', { n: i + 1 })}
                </label>
              ))}
            </div>
          )}
          <p className="text-xs text-slate-500">{t('cs.email.policyHint')}</p>
          {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              {t('actions.cancel')}
            </Button>
            <Button type="submit" loading={m.isPending}>
              {t('actions.send')}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
