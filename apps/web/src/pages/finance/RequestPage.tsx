import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ApiError, del, get, post } from '@/lib/api';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, PageHeader, QueryError, Spinner } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { downloadAttachment } from '@/shared/files/FileUploader';
import { STATE_TONE, conflictOf, finError, type DuplicateMatch, type FinRequestFull } from './_data';
import { LogList, MatchList, Money, ReasonDialog, Row } from './_ui';

/**
 * One financial request [FIN §3, §5]: what the department sent, its files, its state and the log of every action.
 * The department manager sends and withdraws here; from the next slice Finance reviews on the same record.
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
  const done = (message: string) => {
    toast(message);
    setWarning(null);
    setWithdrawing(false);
    qc.invalidateQueries({ queryKey: ['finance'] });
  };
  const fail = (e: unknown) => {
    setError(finError(e));
    setProblems(e instanceof ApiError && Array.isArray(e.details) ? (e.details as { message?: string }[]).map((d) => d.message ?? '').filter(Boolean) : []);
  };
  const send = useMutation({
    mutationFn: (duplicateConfirmReason?: string) => post<FinRequestFull>(`/finance/requests/${id}/actions`, { action: 'send', ...(duplicateConfirmReason ? { duplicateConfirmReason } : {}) }),
    onMutate: () => {
      setError(undefined);
      setProblems([]);
    },
    onSuccess: () => done(t('fin.request.sent')),
    onError: (e) => {
      // «نفس المورد ونفس المبلغ»: a warning the sender answers with a reason [FIN §13]; the same invoice number is a block.
      const c = conflictOf<{ kind: string; matches?: DuplicateMatch[] }>(e);
      if (c?.kind === 'duplicate_amount' && c.matches) setWarning(c.matches);
      else {
        setWarning(null);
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
            {canWithdraw && (
              <Button variant="secondary" onClick={() => setWithdrawing(true)}>
                {t('fin.request.withdraw')}
              </Button>
            )}
            {r.can.send && (
              <Button loading={send.isPending} onClick={() => send.mutate(undefined)}>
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
                <Link className="text-brand-700 hover:underline" to={`/financial-requests/statements/${r.statementId}`} dir="ltr">
                  {r.statementNumber}
                </Link>
              </Row>
            )}
            {r.notes && <Row label={t('fin.fields.notes')}>{r.notes}</Row>}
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
        onSubmit={(reason) => send.mutate(reason)}
      >
        <MatchList matches={warning ?? []} />
      </ReasonDialog>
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
