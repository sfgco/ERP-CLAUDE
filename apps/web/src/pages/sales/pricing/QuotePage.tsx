import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Paperclip } from 'lucide-react';
import { post } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import {
  Alert,
  Badge,
  Button,
  Card,
  Dialog,
  Field,
  Input,
  PageHeader,
  QueryError,
  Select,
  Spinner,
  Textarea,
  FormActions,
} from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { FileUploader, downloadAttachment } from '@/shared/files/FileUploader';
import { openSignedUrl } from '@/lib/download';
import { sar } from '../../hr/_data';
import { DiscountApprovalBlock } from './DiscountApprovalBlock';
import { CONTAINER_SPEC_FIELDS, quoteTone, useQuote } from './_data';
import { quoteLacksReason } from './_discount';
import { QuoteLinesTable } from './QuoteLinesTable';
import { TAP } from '../_mobile';

type Mode = 'send' | 'respond' | 'approve' | 'cancel' | null;

/** One quote [SAL §3 م2–م3, §7.2, §7.3]: lines (internal fields for Sales management and the owner), approval, send, customer reply, versions, order. */
export function QuotePage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { formatDate, formatDateTime } = usePrefs();
  const toast = useToast();
  const qc = useQueryClient();
  const nav = useNavigate();
  const q = useQuote(id);
  const [mode, setMode] = useState<Mode>(null);
  const [v, setV] = useState({
    to: '',
    cc: '',
    subject: '',
    body: '',
    response: 'accepted',
    reason: '',
    note: '',
    signed: '' as string,
    mailto: '',
  });
  const [error, setError] = useState<string>();
  // DECISIONS §52 أ: the reason of a discount priced before the rule, asked at «إرسال للاعتماد» or «نسخة جديدة»;
  // on a draft it may also be changed there (after a refusal). `null` until the user types.
  const [reasonDraft, setReasonDraft] = useState<string | null>(null);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['sales'] });
    qc.invalidateQueries({ queryKey: ['finance'] });
  };
  const act = useMutation({
    mutationFn: (p: { path: string; body?: Record<string, unknown> }) =>
      post<Record<string, unknown>>(`/sales/quotes/${id}/${p.path}`, p.body),
    onSuccess: (r) => {
      refresh();
      setError(undefined);
      if (typeof r.mailto === 'string' && r.emailState === 'draft_unsent') {
        setV((s) => ({ ...s, mailto: r.mailto as string }));
        toast(t('sales.quotes.draftSaved'));
      } else {
        setMode(null);
        toast(t('actions.save'));
      }
    },
    onError: (e) => setError(errorMessage(e)),
  });
  // «طلب فوترة» on the approved order [FIN §7; DECISIONS §30 Q3]: a notice to Finance and a mark, not a record.
  const billing = useMutation({
    mutationFn: (orderId: string) => post(`/sales/quotes/orders/${orderId}/billing-request`, {}),
    onSuccess: () => {
      refresh();
      toast(t('sales.billing.sent'));
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const revise = useMutation({
    mutationFn: (body?: { discountReason: string }) =>
      post<{ _id: string }>(`/sales/quotes/${id}/revise`, body),
    onSuccess: (r) => {
      refresh();
      nav(`/sales/quotes/${r._id}`);
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  const d = q.data;
  const internal = d.maxDiscountBp !== undefined;
  const hasDiscount = !!d.discountApproval?.hasDiscount;
  const reasonValue = reasonDraft ?? d.discountApproval?.reason ?? '';
  const lacksReason = quoteLacksReason(d.discountApproval);
  // The draft's reason is asked with the submit (and may be changed there); a new version's only when it has none.
  const askReason = (d.canSubmit && hasDiscount) || (d.canRevise && lacksReason);
  const reasonBody = hasDiscount && reasonValue.trim() ? { discountReason: reasonValue.trim() } : undefined;
  return (
    <>
      <PageHeader
        title={`${d.code ?? d.number}${d.version > 1 ? ` (v${d.version})` : ''}`}
        subtitle={[
          d.customerName,
          // The official code from the approval on; before it the record's number only (DECISIONS §47 NUM2).
          d.code
            ? t('sales.coding.internalRef', { number: d.number })
            : ['draft', 'pending_approval'].includes(d.state)
              ? t('sales.coding.pendingQuote')
              : '',
        ]
          .filter(Boolean)
          .join(' · ')}
        actions={
          <>
            <Badge tone={quoteTone[d.state]}>{d.stateAr}</Badge>
            {d.directSale && <Badge tone="brand">{t('sales.quotes.directSaleBadge')}</Badge>}
            {d.discountApproval?.state === 'awaiting_executive' && (
              <Badge tone="amber">{t('sales.discountApproval.awaitingShort')}</Badge>
            )}
          </>
        }
      />
      {d.approval?.approvedByName && (
        <Alert kind="success">
          {t('sales.quotes.approvedBy', {
            name: d.approval.approvedByName,
            at: formatDateTime(d.approval.approvedAt!),
          })}
          {d.approval.note ? ` — ${d.approval.note}` : ''}
        </Alert>
      )}
      {d.customerResponse?.state && (
        <Alert
          kind={
            d.customerResponse.state === 'accepted'
              ? 'success'
              : d.customerResponse.state === 'rejected'
                ? 'error'
                : 'info'
          }
        >
          {t('sales.quotes.customerSaid', {
            state: t(`sales.quoteStates.${d.customerResponse.state}`),
            at: formatDateTime(d.customerResponse.at),
          })}
          {d.customerResponse.reason ? ` — ${d.customerResponse.reason}` : ''}
          {d.customerResponse.note ? ` — ${d.customerResponse.note}` : ''}
        </Alert>
      )}
      {d.directSale && d.state !== 'accepted' && (
        <Alert kind="info">{t('sales.quotes.directSaleHint')}</Alert>
      )}
      {/* R6 (DECISIONS §42 Q14): the seller's lines Finance has not entered — named, and sending stays open. */}
      {!!d.sellerMissing?.length && (
        <Alert kind="warning">
          {t('sales.quotes.sellerIncomplete', {
            fields: d.sellerMissing
              .map((f) => t(`sales.quotes.sellerFields.${f}`))
              .join(t('common.listSeparator')),
          })}
        </Alert>
      )}
      {askReason && (
        <div className="mt-3 max-w-xl">
          {error && !mode && <Alert kind="error">{error}</Alert>}
          {lacksReason && <Alert kind="warning">{t('sales.discountApproval.reasonMissing')}</Alert>}
          <Field
            label={t('sales.discountApproval.reason')}
            required
            hint={t('sales.discountApproval.reasonHint')}
          >
            <Textarea
              rows={2}
              maxLength={500}
              value={reasonValue}
              onChange={(e) => setReasonDraft(e.target.value)}
            />
          </Field>
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {d.canSubmit && (
          <Button
            onClick={() => act.mutate({ path: 'submit', body: reasonBody })}
            loading={act.isPending}
            disabled={hasDiscount && !reasonValue.trim()}
          >
            {t('sales.quotes.submit')}
          </Button>
        )}
        {d.canApprove && <Button onClick={() => setMode('approve')}>{t('sales.quotes.approve')}</Button>}
        {d.canSend && <Button onClick={() => setMode('send')}>{t('sales.quotes.send')}</Button>}
        {/* A direct sale whose discount needed approval: completed by its owner once approved (Q17). */}
        {d.canCompleteDirectSale && (
          <Button
            onClick={() => act.mutate({ path: 'direct-sale/complete', body: {} })}
            loading={act.isPending}
          >
            {t('sales.quotes.completeDirectSale')}
          </Button>
        )}
        {d.canRespond && (
          <Button onClick={() => setMode('respond')}>{t('sales.quotes.recordResponse')}</Button>
        )}
        {d.canRevise && (
          <Button
            variant="secondary"
            onClick={() => revise.mutate(lacksReason ? reasonBody : undefined)}
            loading={revise.isPending}
            disabled={lacksReason && !reasonValue.trim()}
          >
            {t('sales.quotes.revise')}
          </Button>
        )}
        <Button
          variant="secondary"
          onClick={() => openSignedUrl(() => Promise.resolve(`/api/v1/sales/quotes/${id}/document`))}
        >
          {t('sales.quotes.customerDocument')}
        </Button>
        {!['accepted', 'cancelled'].includes(d.state) && (d.canEdit || d.canSend || d.canRespond) && (
          <Button variant="secondary" onClick={() => setMode('cancel')}>
            {t('sales.quotes.cancel')}
          </Button>
        )}
      </div>
      {d.containerSpec && CONTAINER_SPEC_FIELDS.some((k) => d.containerSpec?.[k] !== undefined) && (
        <Card title={t('sales.quotes.containerSpec')} className="mt-3">
          <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
            {CONTAINER_SPEC_FIELDS.filter((k) => d.containerSpec?.[k] !== undefined).map((k) => (
              <Row key={k} k={t(`sales.requestFields.${k}`)} v={String(d.containerSpec?.[k])} />
            ))}
          </dl>
          <p className="mt-2 text-xs text-slate-500">{t('sales.quotes.containerSpecHint')}</p>
        </Card>
      )}
      <Card title={t('sales.quotes.lines')} className="mt-3">
        <QuoteLinesTable lines={d.lines} totals={d} internal={internal} />
        {internal && !!d.discountTotalHalalas && (
          <p className="mt-1 text-xs text-slate-500">
            {t('sales.quotes.discountTotal')}: <span className="tabular">{sar(d.discountTotalHalalas)}</span>
          </p>
        )}
        <p className="mt-2 text-xs text-slate-500">{t('sales.quotes.netOnlyHint')}</p>
      </Card>
      {/* The discount-and-approval block [DECISIONS §52 a]: the discount, its reason, who approved it and when. */}
      <DiscountApprovalBlock approval={d.discountApproval} />
      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        <Card title={t('sales.quotes.details')}>
          <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
            <Row k={t('sales.customers.owner')} v={d.ownerName} />
            <Row
              k={t('sales.quotes.validUntil')}
              v={
                d.validUntil
                  ? formatDate(d.validUntil)
                  : t('sales.quotes.validityDays', { days: d.validityDays })
              }
            />
            <Row k={t('sales.quotes.sentAt')} v={d.sentAt ? formatDateTime(d.sentAt) : '—'} />
            {internal && d.approval && (
              <Row
                k={t('sales.quotes.requiredApproval')}
                v={
                  <span>
                    {t(`sales.quotes.levels.${d.approval.requiredLevel}`)}
                    {d.approval.escalatedFrom && (
                      <span className="block text-xs text-amber-700">
                        {t('sales.quotes.escalated', {
                          from: t(`sales.quotes.levels.${d.approval.escalatedFrom}`),
                        })}
                      </span>
                    )}
                    {d.approval.approvedLevel && d.approval.approvedByName && (
                      <span className="block text-xs text-slate-500">
                        {t('sales.quotes.approvedAtLevel', {
                          level: t(`sales.quotes.levels.${d.approval.approvedLevel}`),
                        })}
                      </span>
                    )}
                  </span>
                }
              />
            )}
            {d.notesForCustomer && <Row k={t('sales.quotes.notesForCustomer')} v={d.notesForCustomer} />}
            {internal && d.internalNotes && <Row k={t('sales.quotes.internalNotes')} v={d.internalNotes} />}
            {d.salesOrder && (
              <Row
                k={t('sales.quotes.salesOrder')}
                v={
                  <span>
                    {d.salesOrder.number} · {t(`sales.orderStates.${d.salesOrder.state}`)}
                    {d.salesOrder.invoiceIds.length > 0 && (
                      <>
                        {' · '}
                        <Link
                          to={`/finance/invoices?salesOrderId=${d.salesOrder._id}`}
                          className={`text-brand-700 hover:underline ${TAP}`}
                        >
                          {t('sales.invoices.title')}
                        </Link>
                      </>
                    )}
                    {d.salesOrder.billingRequest?.at && (
                      <span className="block text-xs text-amber-800">
                        {t('sales.billing.requested', { name: d.salesOrder.billingRequest.byName })}
                      </span>
                    )}
                    {d.salesOrder.canRequestBilling && (
                      <Button
                        variant="secondary"
                        className="mt-1"
                        loading={billing.isPending}
                        onClick={() => billing.mutate(d.salesOrder!._id)}
                      >
                        {t('sales.billing.request')}
                      </Button>
                    )}
                  </span>
                }
              />
            )}
          </dl>
          {!!d.files.length && (
            <div className="mt-3 flex flex-wrap gap-2">
              {d.files.map((f) => (
                <button
                  key={f._id}
                  type="button"
                  className={`inline-flex items-center gap-1 text-xs text-brand-700 hover:underline ${TAP}`}
                  onClick={() => downloadAttachment(f._id)}
                >
                  <Paperclip className="size-3" /> {f.originalName}
                </button>
              ))}
            </div>
          )}
        </Card>
        {internal && d.events && (
          <Card title={t('sales.quotes.history')}>
            <ol className="space-y-1 text-xs">
              {d.events.map((e) => (
                <li key={e._id} className="flex justify-between gap-2 rounded border border-slate-100 p-1.5">
                  <span>
                    {t(`sales.quotes.events.${e.type}`, { defaultValue: e.type })}
                    {e.note && <span className="text-slate-500"> ({e.note})</span>}
                  </span>
                  <span className="shrink-0 text-slate-500 tabular">
                    {e.byName} · {formatDateTime(e.at)}
                  </span>
                </li>
              ))}
            </ol>
          </Card>
        )}
      </div>

      <Dialog open={mode === 'approve'} onClose={() => setMode(null)} title={t('sales.quotes.approve')}>
        {error && <Alert kind="error">{error}</Alert>}
        {internal && (
          <p className="text-sm text-slate-700">
            {/* Two digits, so a 0.01% discount never reads 0.0% where the executive decides (DECISIONS §52 a). */}
            {t('sales.quotes.maxDiscount', {
              pct: ((d.maxDiscountBp ?? 0) / 100).toLocaleString('ar-SA-u-nu-latn', {
                maximumFractionDigits: 2,
              }),
            })}
            {d.discountApproval?.reason &&
              ` — ${t('sales.discountApproval.reason')}: ${d.discountApproval.reason}`}
          </p>
        )}
        <Field label={t('sales.requests.note')}>
          <Textarea rows={2} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} />
        </Field>
        <FormActions className="mt-3">
          <Button
            variant="secondary"
            onClick={() => act.mutate({ path: 'reject-approval', body: { note: v.note } })}
            disabled={!v.note.trim()}
          >
            {t('sales.quotes.refuseApproval')}
          </Button>
          <Button
            onClick={() => act.mutate({ path: 'approve', body: { note: v.note || undefined } })}
            loading={act.isPending}
          >
            {t('sales.quotes.approve')}
          </Button>
        </FormActions>
      </Dialog>

      <Dialog open={mode === 'send'} onClose={() => setMode(null)} title={t('sales.quotes.send')}>
        {error && <Alert kind="error">{error}</Alert>}
        {v.mailto ? (
          <div className="space-y-3 text-sm">
            <Alert kind="warning">{t('sales.quotes.mailboxDisabled')}</Alert>
            <a
              href={v.mailto}
              className="inline-flex min-h-11 items-center rounded-lg bg-brand-700 px-4 text-white"
              onClick={() => setTimeout(() => setMode(null), 500)}
            >
              {t('sales.quotes.openMailClient')}
            </a>
          </div>
        ) : (
          <div className="space-y-3">
            <Field label={t('sales.quotes.to')} required hint={t('sales.quotes.toHint')}>
              <Input value={v.to} onChange={(e) => setV({ ...v, to: e.target.value })} dir="ltr" />
            </Field>
            <Field label={t('sales.quotes.cc')}>
              <Input value={v.cc} onChange={(e) => setV({ ...v, cc: e.target.value })} dir="ltr" />
            </Field>
            <Field label={t('sales.quotes.subject')}>
              <Input value={v.subject} onChange={(e) => setV({ ...v, subject: e.target.value })} />
            </Field>
            <Field label={t('sales.quotes.body')}>
              <Textarea rows={4} value={v.body} onChange={(e) => setV({ ...v, body: e.target.value })} />
            </Field>
            <FormActions>
              <Button variant="secondary" onClick={() => setMode(null)}>
                {t('actions.cancel')}
              </Button>
              <Button
                onClick={() =>
                  act.mutate({
                    path: 'send',
                    body: {
                      to: v.to.split(/[,;\s]+/).filter(Boolean),
                      cc: v.cc.split(/[,;\s]+/).filter(Boolean),
                      subject: v.subject || undefined,
                      body: v.body || undefined,
                      attachmentIds: [],
                    },
                  })
                }
                loading={act.isPending}
                disabled={!v.to.trim()}
              >
                {t('actions.send')}
              </Button>
            </FormActions>
          </div>
        )}
      </Dialog>

      <Dialog
        open={mode === 'respond'}
        onClose={() => setMode(null)}
        title={t('sales.quotes.recordResponse')}
      >
        {error && <Alert kind="error">{error}</Alert>}
        <div className="space-y-3">
          <Field label={t('sales.quotes.response')}>
            <Select value={v.response} onChange={(e) => setV({ ...v, response: e.target.value })}>
              <option value="accepted">{t('sales.quoteStates.accepted')}</option>
              <option value="rejected">{t('sales.quoteStates.rejected')}</option>
              <option value="negotiating">{t('sales.quoteStates.negotiating')}</option>
            </Select>
          </Field>
          {v.response === 'rejected' && (
            <Field label={t('sales.quotes.rejectionReason')} required>
              <Select value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })}>
                <option value="">—</option>
                {d.rejectionReasons.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {v.response === 'accepted' && (
            <Field label={t('sales.quotes.signedFile')} hint={t('sales.quotes.signedFileHint')}>
              <FileUploader
                ownerType="quote"
                ownerId={id}
                onUploaded={(r) => setV({ ...v, signed: r.attachmentId })}
              />
            </Field>
          )}
          <Field label={t('sales.requests.note')}>
            <Textarea rows={2} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} />
          </Field>
          <FormActions>
            <Button variant="secondary" onClick={() => setMode(null)}>
              {t('actions.cancel')}
            </Button>
            <Button
              onClick={() =>
                act.mutate({
                  path: 'respond',
                  body: {
                    response: v.response,
                    reason: v.reason || undefined,
                    note: v.note || undefined,
                    signedFileAttachmentId: v.signed || undefined,
                  },
                })
              }
              loading={act.isPending}
              disabled={v.response === 'rejected' && !v.reason}
            >
              {t('actions.save')}
            </Button>
          </FormActions>
        </div>
      </Dialog>

      <Dialog open={mode === 'cancel'} onClose={() => setMode(null)} title={t('sales.quotes.cancel')}>
        {error && <Alert kind="error">{error}</Alert>}
        <Field label={t('sales.requests.reason')} required>
          <Textarea rows={2} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} />
        </Field>
        <FormActions className="mt-3">
          <Button variant="secondary" onClick={() => setMode(null)}>
            {t('actions.cancel')}
          </Button>
          <Button
            onClick={() => act.mutate({ path: 'cancel', body: { reason: v.note } })}
            disabled={v.note.trim().length < 2}
            loading={act.isPending}
          >
            {t('actions.confirm')}
          </Button>
        </FormActions>
      </Dialog>
    </>
  );
}
function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex gap-2">
      <dt className="shrink-0 text-slate-500">{k}:</dt>
      <dd className="min-w-0 break-words">{v}</dd>
    </div>
  );
}
