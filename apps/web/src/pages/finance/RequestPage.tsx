import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { FIN_ATTACHMENT_KINDS, type FinAttachmentKind } from '@eayni/shared';
import { ApiError, del, get, post } from '@/lib/api';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, Field, FormActions, PageHeader, QueryError, Select, Spinner, Textarea } from '@/shared/ui';
import { PdfButton } from '@/shared/ui/PdfButton';
import { TAP } from '../_phone';
import { useToast } from '@/shared/ui/Toast';
import { FileUploader, downloadAttachment } from '@/shared/files/FileUploader';
import { STATE_TONE, conflictOf, finError, type DuplicateMatch, type FinRequestFull } from './_data';
import { LogList, MatchList, Money, ReasonDialog, Row } from './_ui';
import { CompletionList } from './ReviewPage';

/**
 * One financial request [FIN §3, §5]: what the department sent, its files, its state and the log of every action.
 * The department manager sends and withdraws here and answers «طلب استكمال»; Finance reviews the same record from its
 * own file, and what it decided is shown here read-only.
 */
export function FinRequestPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const { formatDate, formatDateTime } = usePrefs();
  const q = useQuery({ queryKey: ['finance', 'request', id], queryFn: () => get<FinRequestFull>(`/finance/requests/${id}`) });
  const [error, setError] = useState<string>();
  const [problems, setProblems] = useState<string[]>([]);
  const [warning, setWarning] = useState<DuplicateMatch[] | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);
  // What the sender already answered: a duplicate warning and a late invoice may both ask for a sentence.
  const [reasons, setReasons] = useState<{ duplicateConfirmReason?: string; lateReason?: string }>({});
  const [late, setLate] = useState(false);
  const done = (message: string) => {
    toast(message);
    setWarning(null);
    setLate(false);
    setReasons({});
    setWithdrawing(false);
    qc.invalidateQueries({ queryKey: ['finance'] });
  };
  const fail = (e: unknown) => {
    setError(finError(e));
    setProblems(e instanceof ApiError && Array.isArray(e.details) ? (e.details as { message?: string }[]).map((d) => d.message ?? '').filter(Boolean) : []);
  };
  const send = useMutation({
    mutationFn: (extra: { duplicateConfirmReason?: string; lateReason?: string }) => post<FinRequestFull>(`/finance/requests/${id}/actions`, { action: 'send', ...extra }),
    onMutate: () => {
      setError(undefined);
      setProblems([]);
    },
    onSuccess: () => done(t('fin.request.sent')),
    onError: (e) => {
      // «نفس المورد ونفس المبلغ»: a warning the sender answers with a reason [FIN §13]; the same invoice number is a block.
      const c = conflictOf<{ kind: string; matches?: DuplicateMatch[] }>(e);
      if (c?.kind === 'duplicate_amount' && c.matches) setWarning(c.matches);
      // «موعد إغلاق شهري» [FIN §4]: a document of a closed period is accepted with the sender's reason.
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
  const withdraw = useMutation({
    mutationFn: (reason: string) => post(`/finance/requests/${id}/actions`, { action: 'withdraw', reason }),
    onSuccess: () => done(t('fin.request.withdrawn')),
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: () => del(`/finance/requests/${id}`),
    onSuccess: () => {
      toast(t('fin.request.removed'));
      qc.invalidateQueries({ queryKey: ['finance'] });
      nav('/financial-requests');
    },
    onError: fail,
  });

  if (q.isLoading) return <Spinner />;
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  const r = q.data!;
  const canWithdraw = r.actions.some((a) => a.code === 'withdraw');
  return (
    <>
      <PageHeader
        title={`${t('fin.request.title')} ${r.number}`}
        subtitle={`${r.typeAr || t('fin.requests.noType')} — ${r.departmentAr}`}
        actions={
          <div className="flex flex-wrap gap-2">
            <PdfButton kind="finance.request" id={r._id} />
            {r.can.edit && (
              <Link to={`/financial-requests/${r._id}/edit`}>
                <Button variant="secondary">{t('actions.edit')}</Button>
              </Link>
            )}
            {r.can.remove && (
              <Button
                variant="secondary"
                loading={remove.isPending}
                onClick={() => {
                  if (window.confirm(t('fin.request.removeConfirm'))) remove.mutate();
                }}
              >
                {t('actions.delete')}
              </Button>
            )}
            {(r.side === 'finance' || r.side === 'reader') && r.state !== 'draft' && (
              <Link to={`/finance/review/fin_request/${r._id}`}>
                <Button variant="secondary">{t('fin.request.reviewFile')}</Button>
              </Link>
            )}
            {canWithdraw && (
              <Button variant="secondary" onClick={() => setWithdrawing(true)}>
                {t('fin.request.withdraw')}
              </Button>
            )}
            {r.can.send && (
              <Button loading={send.isPending} onClick={() => send.mutate(reasons)}>
                {t('fin.request.send')}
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
        {r.state === 'draft' && !r.can.send && r.side === 'delegate' && <Alert kind="info">{t('fin.request.delegateDraft')}</Alert>}
        {r.withdrawal && (
          <Alert kind="warning">
            {t('fin.request.withdrawnOn', { date: formatDateTime(r.withdrawal.at) })} — {r.withdrawal.reason}
          </Alert>
        )}
        {(r.completions?.length ?? 0) > 0 && (
          <Card title={t('fin.review.completions')}>
            <CompletionList items={r.completions ?? []} />
            {r.can.answer && <AnswerForm id={r._id} onDone={() => done(t('fin.request.answered'))} />}
          </Card>
        )}
        <div className="grid gap-4 lg:grid-cols-2">
          <Card
            title={t('fin.form.sectionRequest')}
            actions={
              <span className="flex flex-wrap gap-1">
                {r.priority !== 'normal' && <Badge tone={r.priority === 'very_urgent' ? 'red' : 'amber'}>{r.priorityAr}</Badge>}
                <Badge tone={STATE_TONE[r.state]}>{r.stateAr}</Badge>
              </span>
            }
          >
            <Row label={t('fin.fields.department')}>{r.departmentAr}</Row>
            <Row label={t('fin.fields.requester')}>{r.requesterName}</Row>
            {r.sentAt && (
              <Row label={t('fin.fields.sentBy')}>
                {r.sentByName} — {formatDateTime(r.sentAt)}
              </Row>
            )}
            <Row label={t('fin.fields.type')}>{r.typeAr || '—'}</Row>
            <Row label={t('fin.fields.priority')}>{r.priorityAr}</Row>
            <Row label={t('fin.fields.description')}>{r.description || '—'}</Row>
            {r.projectRef && (
              <Row label={t('fin.fields.project')}>
                {r.projectRef.typeAr}: {r.projectRef.label || <span dir="ltr">{r.projectRef.id}</span>}
              </Row>
            )}
            {r.costCentreAr && <Row label={t('fin.fields.costCentre')}>{r.costCentreAr}</Row>}
            {r.statementNumber && r.statementId && (
              <Row label={t('fin.fields.statement')}>
                <Link className={`text-brand-700 hover:underline ${TAP}`} to={`/financial-requests/statements/${r.statementId}`} dir="ltr">
                  {r.statementNumber}
                </Link>
              </Row>
            )}
            {r.notes && <Row label={t('fin.fields.notes')}>{r.notes}</Row>}
            {r.lateReason && <Row label={t('fin.request.lateReasonLabel')}>{r.lateReason}</Row>}
          </Card>
          <Card title={r.payee.kind === 'employee' ? t('fin.form.sectionPayee') : t('fin.form.sectionInvoice')}>
            {r.payee.kind === 'employee' ? (
              <Row label={t('fin.fields.payeeEmployee')}>{r.payee.name || '—'}</Row>
            ) : (
              <>
                <Row label={t('fin.fields.supplier')}>
                  {r.supplier.name || '—'}
                  {r.supplier.proposed && !r.supplier.partyId && (
                    <Badge tone="amber">
                      <span className="ms-1">{t('fin.flags.supplier_proposed')}</span>
                    </Badge>
                  )}
                </Row>
                {r.supplier.proposed?.vatNumber && (
                  <Row label={t('fin.fields.vatNumber')}>
                    <span dir="ltr">{r.supplier.proposed.vatNumber}</span>
                  </Row>
                )}
                <Row label={t('fin.fields.supplierInvoiceNumber')}>
                  <span dir="ltr">{r.supplierInvoiceNumber || '—'}</span>
                </Row>
                <Row label={t('fin.fields.invoiceDate')}>{r.invoiceDate ? formatDate(r.invoiceDate) : '—'}</Row>
              </>
            )}
            <Row label={t('fin.fields.dueDate')}>{r.dueDate ? formatDate(r.dueDate) : '—'}</Row>
            <Row label={t('fin.fields.net')}>
              <Money halalas={r.claimed.netHalalas} />
            </Row>
            <Row label={t('fin.fields.vatRate')}>{r.claimed.vatRateBp === null ? '—' : <span dir="ltr">{r.claimed.vatRateBp / 100}%</span>}</Row>
            <Row label={t('fin.fields.vat')}>
              <Money halalas={r.claimed.vatHalalas} />
            </Row>
            <Row label={t('fin.fields.total')}>
              <Money halalas={r.claimed.totalHalalas} strong />
            </Row>
          </Card>
        </div>
        {r.finance && r.state !== 'draft' && (r.finance.reviewerName || typeof r.finance.totalHalalas === 'number') && (
          <Card title={t('fin.request.financeBlock')}>
            <p className="mb-2 text-xs text-slate-500">{t('fin.request.financeBlockHint')}</p>
            {r.finance.reviewerName && <Row label={t('fin.inbox.reviewer')}>{r.finance.reviewerName}</Row>}
            {typeof r.finance.totalHalalas === 'number' && (
              <Row label={t('fin.request.financeTotal')}>
                <Money halalas={r.finance.totalHalalas} />
              </Row>
            )}
            {typeof r.finance.approvedHalalas === 'number' && (
              <Row label={t('fin.review.approvedAmount')}>
                <Money halalas={r.finance.approvedHalalas} strong />
              </Row>
            )}
            {r.finance.approvedAt && <Row label={t('fin.review.approvedAt')}>{formatDateTime(r.finance.approvedAt)}</Row>}
            {r.finance.paymentState && (
              <>
                <Row label={t('fin.pay.state')}>{t(`fin.pay.states.${r.finance.paymentState}`)}</Row>
                <Row label={t('fin.pay.paid')}>
                  <Money halalas={r.finance.paidHalalas ?? 0} />
                </Row>
                <Row label={t('fin.pay.remaining')}>
                  <Money halalas={Math.max(0, (r.finance.approvedHalalas ?? 0) - (r.finance.paidHalalas ?? 0))} strong />
                </Row>
              </>
            )}
            {r.finance.lastPaidAt && <Row label={t('fin.pay.lastPaidAt')}>{formatDate(r.finance.lastPaidAt)}</Row>}
            {(r.finance.payments ?? []).length > 0 && (
              <ul className="mt-2 space-y-1 text-sm">
                {(r.finance.payments ?? []).map((p) => (
                  <li key={p.number} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-mono" dir="ltr">
                        {p.number}
                      </span>
                      <span className="text-xs text-slate-500">
                        {formatDate(p.paidAt)}
                        {p.methodAr && <> — {p.methodAr}</>}
                      </span>
                      {p.kind === 'reversal' && <Badge tone="red">{t('fin.pay.reversalOf', { number: p.reversesNumber })}</Badge>}
                      {p.reversed && <Badge tone="amber">{t('fin.pay.reversedShort')}</Badge>}
                    </span>
                    <span className={p.kind === 'reversal' || p.reversed ? 'text-slate-400 line-through' : ''}>
                      <Money halalas={p.amountHalalas} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}
        {(r.custody || r.openedCustody) && (
          <Card title={t('fin.custody.cardTitle')}>
            {r.custody && (
              <Row label={t('fin.fields.custody')}>
                <Link className={`text-brand-700 underline ${TAP}`} to={`/finance/custodies/${r.custody._id}`}>
                  <span dir="ltr">{r.custody.number}</span> — {r.custody.holderName}
                </Link>
              </Row>
            )}
            {r.openedCustody && (
              <>
                <Row label={t('fin.custody.opened')}>
                  <Link className={`text-brand-700 underline ${TAP}`} to={`/finance/custodies/${r.openedCustody._id}`}>
                    {t('fin.custody.open')}
                  </Link>
                </Row>
                <Row label={t('fin.custody.balance')}>
                  <Money halalas={r.openedCustody.balanceHalalas} strong />
                </Row>
              </>
            )}
          </Card>
        )}
        {r.duplicateMatches.length > 0 && (
          <Card title={t('fin.request.duplicateTitle')}>
            <MatchList matches={r.duplicateMatches} />
            {r.duplicate.confirmedReason && (
              <p className="mt-2 text-sm text-slate-700">
                {t('fin.request.duplicateReason')}: {r.duplicate.confirmedReason}
              </p>
            )}
          </Card>
        )}
        <Card title={t('fin.fields.attachments')}>
          {r.attachments.length === 0 ? (
            <p className="text-sm text-slate-500">{t('fin.request.noAttachments')}</p>
          ) : (
            <ul className="space-y-1">
              {r.attachments.map((a) => (
                <li key={a.attachmentId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm">
                  <span className="min-w-0 truncate">
                    <span className="me-2 text-xs text-slate-500">{a.kindAr}</span>
                    {a.fileName}
                  </span>
                  <Button variant="secondary" onClick={() => downloadAttachment(a.attachmentId)}>
                    {t('fin.request.open')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title={t('fin.request.log')}>
          <LogList items={r.log} />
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
        confirm={t('fin.request.send')}
        loading={send.isPending}
        onClose={() => setLate(false)}
        onSubmit={(reason) => {
          const next = { ...reasons, lateReason: reason };
          setReasons(next);
          send.mutate(next);
        }}
      />
      <ReasonDialog
        key={withdrawing ? 'x' : 'nx'}
        open={withdrawing}
        title={t('fin.request.withdraw')}
        label={t('fin.request.withdrawReason')}
        hint={t('fin.request.withdrawHint')}
        confirm={t('fin.request.withdraw')}
        loading={withdraw.isPending}
        error={withdrawing ? error : undefined}
        onClose={() => setWithdrawing(false)}
        onSubmit={(reason) => withdraw.mutate(reason)}
      />
    </>
  );
}

/** «الرد على طلبات الاستكمال» [FIN §12, §15 step 4]: the department's sentence and the files Finance asked for. */
function AnswerForm({ id, onDone }: { id: string; onDone: () => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [kind, setKind] = useState<FinAttachmentKind>('other');
  const [files, setFiles] = useState<{ attachmentId: string; fileName: string; kind: FinAttachmentKind }[]>([]);
  const [error, setError] = useState<string>();
  const [problems, setProblems] = useState<string[]>([]);
  const answer = useMutation({
    mutationFn: () => post(`/finance/requests/${id}/completion`, { text: text.trim(), attachments: files.map((f) => ({ attachmentId: f.attachmentId, kind: f.kind })) }),
    onSuccess: onDone,
    onError: (e) => {
      setError(finError(e));
      setProblems(e instanceof ApiError && Array.isArray(e.details) ? (e.details as { message?: string }[]).map((d) => d.message ?? '').filter(Boolean) : []);
    },
  });
  return (
    <form
      className="mt-3 space-y-3 border-t border-slate-100 pt-3"
      onSubmit={(e) => {
        e.preventDefault();
        setError(undefined);
        setProblems([]);
        answer.mutate();
      }}
    >
      <p className="text-sm text-slate-600">{t('fin.request.answerHint')}</p>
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
      <Field label={t('fin.request.answerText')} required>
        <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} required />
      </Field>
      <div className="flex flex-wrap items-end gap-2">
        <Field label={t('fin.request.answerFileKind')}>
          <Select value={kind} onChange={(e) => setKind(e.target.value as FinAttachmentKind)}>
            {FIN_ATTACHMENT_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`fin.attachmentKinds.${k}`)}
              </option>
            ))}
          </Select>
        </Field>
        <FileUploader onUploaded={(a) => setFiles((all) => [...all, { ...a, kind }])} />
      </div>
      {files.length > 0 && (
        <ul className="space-y-1 text-sm">
          {files.map((f) => (
            <li key={f.attachmentId} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2">
              <span className="min-w-0 truncate">
                <span className="me-2 text-xs text-slate-500">{t(`fin.attachmentKinds.${f.kind}`)}</span>
                {f.fileName}
              </span>
              <Button type="button" variant="secondary" onClick={() => setFiles((all) => all.filter((x) => x.attachmentId !== f.attachmentId))}>
                {t('actions.delete')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <FormActions>
        <Button type="submit" loading={answer.isPending} disabled={text.trim().length < 2}>
          {t('fin.request.answerSend')}
        </Button>
      </FormActions>
    </form>
  );
}
