import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CS_CHANNELS, CS_CHANNEL_AR } from '@eayni/shared';
import { get, patch, post } from '@/lib/api';
import { openSignedUrl } from '@/lib/download';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, Dialog, EmptyState, Field, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea, FormActions, activeFilterCount } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { PdfButton } from '@/shared/ui/PdfButton';
import { kg, query, sar, useCsMeta, type CustomerFile, type ShareFileKind } from './_data';
import { ConversationItem, Row, Stat, TAP } from './_ui';
import { CustomerSearch, NewCustomerDialog } from './CustomerPicker';
import { NewConversationDialog } from './InboxPage';
import { FilterBar } from '@/shared/ui/FilterBar';

/** «ملف موحد للعميل مرتبط بنظام CRM» [CS §6.13.3]: search, and the list of every file — individuals and organizations. */
export function CsCustomersPage() {
  return <CsCustomersKindPage kind="all" />;
}

/**
 * The customer file as Customer Service sees it [CS §6.6, §6.13.3]: basic data and contacts, the customer's
 * conversations, and one section per kind of data the policy lets the caller see. A section the policy does not allow
 * is absent from the API's answer; the page names it under «بيانات غير متاحة لك».
 */
export function CsCustomerPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { formatDate, formatDateTime } = usePrefs();
  const meta = useCsMeta();
  const qc = useQueryClient();
  const toast = useToast();
  const [talking, setTalking] = useState(false);
  const [sending, setSending] = useState<{ kind: ShareFileKind; recordId: string; attachmentId: string; label: string }>();
  const [listing, setListing] = useState<{ kind: ShareFileKind; recordId: string; label: string }>();
  const [addingContact, setAddingContact] = useState(false);
  const key = ['cs', 'customer', id];
  const q = useQuery({ queryKey: key, queryFn: () => get<CustomerFile>(`/cs/customers/${id}`) });
  const segment = useMutation({ mutationFn: (v: string) => patch<CustomerFile>(`/cs/customers/${id}/segment`, { segment: v || null }), onSuccess: (d) => qc.setQueryData(key, d), onError: (e) => toast(errorMessage(e)) });
  const download = (kind: ShareFileKind, recordId: string, attachmentId: string) => openSignedUrl(() => post<{ url: string }>(`/cs/customers/${id}/download`, { kind, recordId, attachmentId }).then((r) => r.url));
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  const { customer: c, conversations, counts, data, hidden } = q.data;
  const fileButtons = (kind: ShareFileKind, recordId: string, attachmentId: string, label: string, canDownload: boolean, canSend: boolean) => (
    <span className="flex flex-wrap gap-2">
      {canDownload && (
        <Button variant="secondary" onClick={() => (attachmentId ? download(kind, recordId, attachmentId) : setListing({ kind, recordId, label }))}>
          {t('cs.share.download')}
        </Button>
      )}
      {canSend && (
        <Button variant="secondary" onClick={() => setSending({ kind, recordId, attachmentId, label })}>
          {t('cs.share.send')}
        </Button>
      )}
    </span>
  );
  return (
    <>
      <PageHeader
        title={c.nameAr}
        subtitle={`${c.number} · ${t(`cs.customer.kind.${c.kind}`)}`}
        actions={
          <>
            <Link to={`/cs/share-log?customerId=${c._id}`} className={`text-sm text-brand-700 hover:underline ${TAP}`}>
              {t('cs.share.logTitle')}
            </Link>
            {/* The file as the share policy lets this reader see it; each print is a logged download (DECISIONS §52). */}
            <PdfButton kind="cs.customer-file" id={c._id} />
            {meta.data?.can.createConversation && <Button onClick={() => setTalking(true)}>{t('cs.inbox.new')}</Button>}
          </>
        }
      />
      <div className="mb-4 grid grid-cols-3 gap-2">
        <Link to={`/cs/inbox?customerId=${c._id}`}><Stat label={t('cs.customer.conversations')} value={counts.conversations} /></Link>
        <Link to={`/cs/inbox?customerId=${c._id}&open=true`}><Stat label={t('cs.customer.open')} value={counts.open} /></Link>
        <Link to={`/cs/inbox?customerId=${c._id}&type=complaint`}><Stat label={t('cs.customer.complaints')} value={counts.complaints} tone={counts.complaints ? 'amber' : undefined} /></Link>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-4">
          <Card title={t('cs.customer.basic')}>
            <Row label={t('cs.customer.number')}>
              <span className="tabular">{c.number}</span>
            </Row>
            <Row label={t('cs.customer.kindLabel')}>
              <Badge tone={c.kind === 'individual' ? 'blue' : 'brand'}>{t(`cs.customer.kind.${c.kind}`)}</Badge>
            </Row>
            <Row label={t('cs.customer.segment')}>
              {q.data.can.setSegment ? (
                <Select value={c.segment ?? ''} onChange={(e) => segment.mutate(e.target.value)} aria-label={t('cs.customer.segment')}>
                  <option value="">{t('cs.common.none')}</option>
                  {q.data.segments.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.labelAr}
                    </option>
                  ))}
                </Select>
              ) : (
                (q.data.segments.find((s) => s.code === c.segment)?.labelAr ?? '—')
              )}
            </Row>
            {'phone' in c && (
              <>
                <Row label={t('cs.customer.phone')}>
                  <span className="tabular" dir="ltr">{c.phone ?? '—'}</span>
                </Row>
                <Row label={t('cs.customer.email')}>
                  <span dir="ltr" className="break-all">{c.email ?? '—'}</span>
                </Row>
                <Row label={t('cs.customer.region')}>{c.region ?? '—'}</Row>
                <Row label={t('cs.customer.city')}>{c.city ?? '—'}</Row>
                {c.activity && <Row label={t('cs.customer.activity')}>{c.activity}</Row>}
                <Row label={t('cs.customer.owner')}>{c.ownerName || '—'}</Row>
              </>
            )}
          </Card>
          <Card title={t('cs.customer.contacts')} actions={q.data.can.setSegment && c.contacts.length < 3 ? <Button variant="ghost" onClick={() => setAddingContact(true)}>{t('cs.customer.addContact')}</Button> : undefined}>
            {!c.contacts.length ? (
              <p className="text-xs text-slate-500">{t('cs.customer.noContacts')}</p>
            ) : (
              <ul className="divide-y divide-slate-100 text-sm">
                {c.contacts.map((p) => (
                  <li key={p._id} className="py-1.5">
                    <div className="font-medium">{p.nameAr}</div>
                    <div className="text-xs text-slate-500">
                      {p.jobTitle ?? ''} <span className="tabular" dir="ltr">{p.phone ?? ''}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {data.weights && (
            <Card title={t('cs.share.weights')}>
              <p className="mb-2 text-sm">
                {t('cs.share.totalKg')}: <span className="font-semibold tabular">{kg(data.weights.totalKg)}</span> {t('cs.share.kg')}
              </p>
              {!data.weights.rows.length ? (
                <p className="text-xs text-slate-500">{t('cs.share.noWeights')}</p>
              ) : (
                <ul className="divide-y divide-slate-100 text-sm">
                  {data.weights.rows.map((w) => (
                    <li key={w._id} className="py-1.5">
                      <div className="flex justify-between gap-2">
                        <span>{w.sourceLabel || w.number}</span>
                        <span className="tabular">
                          {kg(w.totalKg)} {t('cs.share.kg')}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500">
                        {w.receivedOn ? formatDate(w.receivedOn) : ''} {w.lines.map((l) => `${l.materialName} ${kg(l.weightKg)}`).join(t('common.listSeparator'))}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
          {!!hidden.length && (
            <Card title={t('cs.share.hidden')}>
              <ul className="list-inside list-disc text-xs text-slate-500">
                {hidden.map((h) => (
                  <li key={h.kind}>{h.labelAr}</li>
                ))}
              </ul>
            </Card>
          )}
        </div>
        <div className="space-y-4 lg:col-span-2">
          {data.contracts && (
            <Card title={t('cs.share.contracts')}>
              {!data.contracts.length ? (
                <p className="text-xs text-slate-500">{t('cs.share.noContracts')}</p>
              ) : (
                <ul className="space-y-3">
                  {data.contracts.map((k) => (
                    <li key={k._id} className="rounded-lg border border-slate-100 p-3 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium">
                          <span className="tabular">{k.number}</span> {k.contractType && `· ${k.contractType}`}
                        </span>
                        <Badge tone="blue">{k.stateAr}</Badge>
                      </div>
                      <div className="text-xs text-slate-500 tabular">
                        {formatDate(k.startDate)} — {formatDate(k.endDate)}
                      </div>
                      {!!k.schedule.length && (
                        <div className="mt-1 text-xs text-slate-600">
                          {t('cs.share.schedule')}: {k.schedule.map((s) => `${formatDate(s.plannedAt)} (${t(`cs.share.scheduleStatus.${s.status}`, { defaultValue: s.status })})`).join(t('common.listSeparator'))}
                        </div>
                      )}
                      <div className="mt-2">{fileButtons('contract_file', k._id, '', k.number, k.canDownload, k.canSend)}</div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
          {data.lastInvoice !== undefined && (
            <Card title={t('cs.share.lastInvoice')}>
              {!data.lastInvoice ? (
                <p className="text-xs text-slate-500">{t('cs.share.noInvoice')}</p>
              ) : (
                <>
                  <Row label={t('cs.share.invoiceNumber')}>
                    <span className="tabular">{data.lastInvoice.number}</span>
                  </Row>
                  <Row label={t('cs.share.issueDate')}>
                    <span className="tabular">{formatDate(data.lastInvoice.issueDateTime)}</span>
                  </Row>
                  <Row label={t('cs.share.dueDate')}>
                    <span className="tabular">{formatDate(data.lastInvoice.dueDate)}</span>
                  </Row>
                  <Row label={t('cs.share.total')}>
                    <span className="tabular">
                      {sar(data.lastInvoice.totalHalalas)} {t('common.currency')}
                    </span>
                  </Row>
                  <Row label={t('cs.share.collection')}>{data.lastInvoice.collectionStateAr}</Row>
                  <div className="mt-2">{fileButtons('invoice_file', data.lastInvoice._id, '', data.lastInvoice.number, data.lastInvoice.canDownload, data.lastInvoice.canSend)}</div>
                </>
              )}
            </Card>
          )}
          {data.requests && (
            <Card title={t('cs.share.requests')}>
              {!data.requests.length ? (
                <p className="text-xs text-slate-500">{t('cs.share.noRequests')}</p>
              ) : (
                <ul className="divide-y divide-slate-100 text-sm">
                  {data.requests.map((r) => (
                    <li key={r._id} className="py-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium">
                          {r.typeAr} — {r.title}
                        </span>
                        <Badge tone={r.closed ? 'slate' : 'blue'}>{r.stateAr}</Badge>
                      </div>
                      <div className="text-xs text-slate-500">
                        <span className="tabular">{r.number}</span>
                        {r.visitNumber && (
                          <>
                            {` · ${t('cs.share.visitOf', { type: r.visitTypeAr ?? '' })} `}
                            <span className="tabular">{r.visitNumber}</span>
                          </>
                        )}
                        {r.visitAt && ` · ${t('cs.share.visitAt')}: ${formatDateTime(r.visitAt)}`}
                        {r.completedAt && ` · ${t('cs.share.completedAt')}: ${formatDate(r.completedAt)}`}
                        {r.weightKg ? ` · ${kg(r.weightKg)} ${t('cs.share.kg')}` : ''}
                        {r.visitReason && ` · ${t('cs.share.visitReason')}: ${r.visitReason}`}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
          {data.certificates && (
            <Card title={t('cs.share.certificates')}>
              {!data.certificates.length ? (
                <p className="text-xs text-slate-500">{t('cs.share.noCertificates')}</p>
              ) : (
                <ul className="divide-y divide-slate-100 text-sm">
                  {data.certificates.map((x) => (
                    <li key={x._id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                      <span>
                        {x.kindAr} <span className="tabular">{x.number}</span> <span className="text-xs text-slate-500 tabular">{formatDate(x.issuedAt)}</span>
                      </span>
                      {fileButtons('certificates', x._id, x.attachmentId, x.number, x.canDownload, x.canSend)}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
          {data.salesLog && (
            <Card title={t('cs.share.salesLog')}>
              {!data.salesLog.length ? (
                <p className="text-xs text-slate-500">{t('cs.share.noSalesLog')}</p>
              ) : (
                <ul className="divide-y divide-slate-100 text-sm">
                  {data.salesLog.map((l) => (
                    <li key={l._id} className="flex justify-between gap-2 py-1.5">
                      <span>
                        {l.methodAr} · {l.authorName}
                      </span>
                      <span className="text-xs text-slate-500 tabular">{formatDateTime(l.at)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
          <Card title={t('cs.customer.conversations')}>
            {!conversations.length ? (
              <EmptyState title={t('cs.customer.noConversations')} />
            ) : (
              <ul className="space-y-2">
                {conversations.map((x) => (
                  <li key={x._id}>
                    <ConversationItem c={x} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
      {talking && <NewConversationDialog onClose={() => setTalking(false)} customer={c} />}
      {addingContact && <ContactDialog customerId={c._id} onClose={() => setAddingContact(false)} onDone={(d) => (qc.setQueryData(key, d), setAddingContact(false))} />}
      {listing && (
        <Dialog open onClose={() => setListing(undefined)} title={t('cs.share.filesOf', { label: listing.label })}>
          <RecordFilesList customerId={c._id} target={listing} onDownload={(a) => download(listing.kind, listing.recordId, a)} />
        </Dialog>
      )}
      {sending && <SendDialog customerId={c._id} target={sending} conversations={conversations.filter((x) => x.state !== 'closed')} defaultEmail={'email' in c ? (c.email ?? '') : ''} onClose={() => setSending(undefined)} />}
    </>
  );
}

/** «إرسال المرفق للعميل عبر القناة المناسبة» [CS §6.6 step 5]: the send is recorded in the customer's share log. */
function SendDialog({ customerId, target, conversations, defaultEmail, onClose }: { customerId: string; target: { kind: ShareFileKind; recordId: string; attachmentId: string; label: string }; conversations: { _id: string; number: string; subject: string }[]; defaultEmail: string; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [f, setF] = useState({ channel: 'email', recipient: defaultEmail, conversationId: conversations[0]?._id ?? '', note: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [mailto, setMailto] = useState<string | null>(null);
  const [attachmentId, setAttachmentId] = useState(target.attachmentId);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));
  const m = useMutation({
    mutationFn: () => post<{ mailto: string | null; channelAr: string }>(`/cs/customers/${customerId}/send`, { kind: target.kind, recordId: target.recordId, attachmentId, channel: f.channel, recipient: f.recipient.trim(), conversationId: f.conversationId || undefined, note: f.note.trim() || undefined }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['cs'] });
      if (r.mailto) setMailto(r.mailto);
      else {
        toast(t('cs.share.sent', { channel: r.channelAr }));
        onClose();
      }
    },
    onError: (e) => setErrors(fieldErrorsFrom(e)),
  });
  return (
    <Dialog open onClose={onClose} title={t('cs.share.sendTitle', { label: target.label })}>
      {mailto ? (
        <div className="space-y-3">
          <Alert kind="info">{t('cs.share.mailtoHint')}</Alert>
          <a href={mailto} className="inline-flex min-h-11 items-center rounded-lg bg-brand-700 px-4 text-sm font-medium text-white">
            {t('cs.share.openMail')}
          </a>
          <FormActions>
            <Button variant="secondary" onClick={onClose}>
              {t('actions.close')}
            </Button>
          </FormActions>
        </div>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            setErrors({});
            m.mutate();
          }}
        >
          {!target.attachmentId && <FileOfRecord customerId={customerId} target={target} value={attachmentId} onChange={setAttachmentId} />}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('cs.conv.channel')} required>
              <Select value={f.channel} onChange={set('channel')}>
                {CS_CHANNELS.map((c) => (
                  <option key={c} value={c}>
                    {CS_CHANNEL_AR[c]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t(f.channel === 'email' ? 'cs.customer.email' : 'cs.share.recipient')} required error={errors.recipient}>
              <Input value={f.recipient} onChange={set('recipient')} dir="ltr" required />
            </Field>
          </div>
          {!!conversations.length && (
            <Field label={t('cs.share.conversation')} hint={t('cs.share.conversationHint')}>
              <Select value={f.conversationId} onChange={set('conversationId')}>
                <option value="">{t('cs.common.none')}</option>
                {conversations.map((c) => (
                  <option key={c._id} value={c._id}>
                    {`${c.number} — ${c.subject}`}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label={t('cs.share.note')}>
            <Textarea value={f.note} onChange={set('note')} rows={2} />
          </Field>
          {f.channel !== 'email' && <p className="text-xs text-slate-500">{t('cs.share.outsideHint')}</p>}
          {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
          <FormActions>
            <Button type="button" variant="secondary" onClick={onClose}>
              {t('actions.cancel')}
            </Button>
            <Button type="submit" loading={m.isPending} disabled={!attachmentId}>
              {t('cs.share.send')}
            </Button>
          </FormActions>
        </form>
      )}
    </Dialog>
  );
}

/** A contract or invoice may carry several files: the API lists the ones of that record the caller may see. */
function FileOfRecord({ customerId, target, value, onChange }: { customerId: string; target: { kind: ShareFileKind; recordId: string }; value: string; onChange: (v: string) => void }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['cs', 'record-files', customerId, target.kind, target.recordId], queryFn: () => get<{ items: { attachmentId: string; fileName: string }[] }>(`/cs/customers/${customerId}/files${query({ kind: target.kind, recordId: target.recordId })}`) });
  const first = q.data?.items[0]?.attachmentId;
  useEffect(() => {
    if (first && !value) onChange(first);
  }, [first, value, onChange]);
  return (
    <Field label={t('cs.share.file')} required>
      <Select value={value} onChange={(e) => onChange(e.target.value)}>
        {q.data?.items.map((x) => (
          <option key={x.attachmentId} value={x.attachmentId}>
            {x.fileName}
          </option>
        ))}
      </Select>
    </Field>
  );
}

function ContactDialog({ customerId, onClose, onDone }: { customerId: string; onClose: () => void; onDone: (d: CustomerFile) => void }) {
  const { t } = useTranslation();
  const [f, setF] = useState({ nameAr: '', jobTitle: '', phone: '', email: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));
  const m = useMutation({
    mutationFn: () => post<CustomerFile>(`/cs/customers/${customerId}/contacts`, Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim() || undefined]))),
    onSuccess: onDone,
    onError: (e) => setErrors(fieldErrorsFrom(e)),
  });
  return (
    <Dialog open onClose={onClose} title={t('cs.customer.addContact')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          setErrors({});
          m.mutate();
        }}
      >
        <Field label={t('cs.lead.contactName')} required error={errors.nameAr}>
          <Input value={f.nameAr} onChange={set('nameAr')} required />
        </Field>
        <Field label={t('cs.customer.jobTitle')}>
          <Input value={f.jobTitle} onChange={set('jobTitle')} />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('cs.customer.phone')} error={errors.phone}>
            <Input value={f.phone} onChange={set('phone')} inputMode="tel" dir="ltr" />
          </Field>
          <Field label={t('cs.customer.email')} error={errors.email}>
            <Input value={f.email} onChange={set('email')} type="email" dir="ltr" />
          </Field>
        </div>
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={m.isPending}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

function RecordFilesList({ customerId, target, onDownload }: { customerId: string; target: { kind: ShareFileKind; recordId: string }; onDownload: (attachmentId: string) => void }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['cs', 'record-files', customerId, target.kind, target.recordId], queryFn: () => get<{ items: { attachmentId: string; fileName: string }[] }>(`/cs/customers/${customerId}/files${query({ kind: target.kind, recordId: target.recordId })}`) });
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  if (!q.data.items.length) return <p className="text-xs text-slate-500">{t('cs.share.noFiles')}</p>;
  return (
    <ul className="divide-y divide-slate-100 text-sm">
      {q.data.items.map((x) => (
        <li key={x.attachmentId} className="flex items-center justify-between gap-2 py-1.5">
          <span className="min-w-0 truncate">{x.fileName}</span>
          <Button variant="secondary" onClick={() => onDownload(x.attachmentId)}>
            {t('cs.share.download')}
          </Button>
        </li>
      ))}
    </ul>
  );
}

/** «صفحة إدارة عملاء التطبيق والأفراد» / «صفحة إدارة عملاء الشركات والجهات» [CS §6.13.1–2]. */
export function CsCustomersKindPage({ kind }: { kind: 'individual' | 'organization' | 'all' }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const nav = useNavigate();
  const meta = useCsMeta();
  const [sp, setSp] = useSearchParams();
  const [creating, setCreating] = useState(false);
  // A dashboard drill-down carries the month («العملاء الجدد»): the list shows the same window.
  const f = { q: sp.get('q') ?? '', region: sp.get('region') ?? '', segment: sp.get('segment') ?? '', from: sp.get('from') ?? '', to: sp.get('to') ?? '', page: Number(sp.get('page') ?? '1') || 1 };
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(sp);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k !== 'page') next.delete('page');
    setSp(next, { replace: true });
  };
  const q = useQuery({ queryKey: ['cs', 'customers', kind, f], queryFn: () => get<{ items: (CustomerFile['customer'] & { segmentAr: string | null; lastContactAt: string | null })[]; total: number; limit: number }>(`/cs/customers${query({ kind: kind === 'all' ? undefined : kind, ...f, limit: 50 })}`) });
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / q.data.limit)) : 1;
  return (
    <>
      <PageHeader
        title={t(`cs.customer.kindPage.${kind}.title`)}
        subtitle={t(`cs.customer.kindPage.${kind}.subtitle`)}
        actions={meta.data?.can.createCustomer ? <Button onClick={() => setCreating(true)}>{t('cs.customer.new')}</Button> : undefined}
      />
      {kind === 'individual' && <Alert kind="info">{t('cs.customer.appPending')}</Alert>}
      {kind === 'all' && (
        <Card title={t('cs.customer.search')}>
          <CustomerSearch onPick={(c) => nav(`/cs/customers/${c._id}`)} />
        </Card>
      )}
      {(f.from || f.to) && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <Badge tone="blue">{t('cs.customer.createdWindow', { from: f.from ? formatDate(f.from) : '…', to: f.to ? formatDate(f.to) : '…' })}</Badge>
          <Button
            variant="ghost"
            onClick={() => {
              const next = new URLSearchParams(sp);
              next.delete('from');
              next.delete('to');
              setSp(next, { replace: true });
            }}
          >
            {t('cs.inbox.clearFilters')}
          </Button>
        </div>
      )}
      <FilterBar
        className="my-3 grid grid-cols-2 gap-2 sm:grid-cols-3"
        active={activeFilterCount(sp, { ignore: ['from', 'to'] })}
        onClear={() => {
          const next = new URLSearchParams();
          for (const k of ['from', 'to']) if (sp.has(k)) next.set(k, sp.get(k) ?? '');
          setSp(next, { replace: true });
        }}
      >
        <Input className="col-span-2 sm:col-span-1" placeholder={t('cs.customer.searchPlaceholder')} defaultValue={f.q} onBlur={(e) => set('q', e.target.value.trim())} onKeyDown={(e) => e.key === 'Enter' && set('q', (e.target as HTMLInputElement).value.trim())} />
        <Input placeholder={t('cs.customer.region')} defaultValue={f.region} onBlur={(e) => set('region', e.target.value.trim())} />
        <Select value={f.segment} onChange={(e) => set('segment', e.target.value)} aria-label={t('cs.customer.segment')}>
          <option value="">{t('cs.customer.allSegments')}</option>
          {(meta.data?.segments ?? []).map((s) => (
            <option key={s.code} value={s.code}>
              {s.labelAr}
            </option>
          ))}
        </Select>
      </FilterBar>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t('cs.customer.noMatch')} />
      ) : (
        <>
          {/* A phone card: the number, the name, the phone and the last contact [DECISIONS §46 M4]. */}
          <Table primary={[0, 1, 3, 6]} head={[t('cs.customer.number'), t('cs.customer.name'), t('cs.customer.kindLabel'), t('cs.customer.phone'), t('cs.customer.region'), t('cs.customer.segment'), t('cs.customer.lastContact')]}>
            {q.data.items.map((c) => (
              <tr key={c._id}>
                <Td>
                  <Link to={`/cs/customers/${c._id}`} className="font-medium text-brand-700 hover:underline tabular">
                    {c.number}
                  </Link>
                </Td>
                <Td>{c.nameAr}</Td>
                <Td>{t(`cs.customer.kind.${c.kind}`)}</Td>
                <Td className="tabular" dir="ltr">
                  {c.phone ?? '—'}
                </Td>
                <Td>{[c.city, c.region].filter(Boolean).join(t('common.listSeparator')) || '—'}</Td>
                <Td>{c.segmentAr ?? '—'}</Td>
                <Td className="tabular">{c.lastContactAt ? formatDate(c.lastContactAt) : '—'}</Td>
              </tr>
            ))}
          </Table>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span>{t('cs.inbox.total', { n: q.data.total })}</span>
            {pages > 1 && (
              <span className="flex items-center gap-2">
                <Button variant="secondary" disabled={f.page <= 1} onClick={() => set('page', String(f.page - 1))}>
                  {t('common.prev')}
                </Button>
                {t('common.page', { page: f.page, pages })}
                <Button variant="secondary" disabled={f.page >= pages} onClick={() => set('page', String(f.page + 1))}>
                  {t('common.next')}
                </Button>
              </span>
            )}
          </div>
        </>
      )}
      {creating && <NewCustomerDialog onClose={() => setCreating(false)} onCreated={(c) => nav(`/cs/customers/${c._id}`)} />}
    </>
  );
}
