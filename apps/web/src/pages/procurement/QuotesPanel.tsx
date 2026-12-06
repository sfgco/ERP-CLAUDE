import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { PRC_SEND_CHANNELS, PRC_SEND_CHANNEL_AR } from '@eayni/shared';
import { get, post } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, Dialog, Field, Input, Select, Table, Td, Textarea } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { MoneyInput } from '../finance/_ui';
import { sar, type PrcQuotesTab, type PrcSupplierRefValue } from './_data';
import { Attachments, FilesInput, SupplierPicker, type Picked } from './_ui';

/**
 * «صفحة عروض الأسعار والموردين» on one file [PRC §3, §10.2; DECISIONS §31 Q5, Q8, Q10, Q23]: the RFQs and their send
 * log, the quotes side by side (value, delivery, validity, files), the quotes rule and the recommendation. Quotes are
 * append-only: «تصحيح» adds a new quote that replaces the old one, which stays listed.
 */
export const quotesKey = (type: string, id: string) => ['procurement', 'quotes', type, id];
export function useQuotes(type: string, id: string, enabled = true) {
  return useQuery({ queryKey: quotesKey(type, id), queryFn: () => get<PrcQuotesTab>(`/procurement/inbox/${type}/${id}/quotes`), enabled });
}

export function QuotesPanel({ type, id }: { type: string; id: string }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const q = useQuotes(type, id);
  const [adding, setAdding] = useState<{ supersedes?: string } | null>(null);
  const [rfq, setRfq] = useState(false);
  const [sending, setSending] = useState<string | null>(null);
  const [recommending, setRecommending] = useState(false);
  if (!q.data) return q.isError ? <Alert kind="error">{errorMessage(q.error)}</Alert> : null;
  const tab = q.data;
  const active = tab.quotes.filter((x) => x.active);
  const replaced = tab.quotes.filter((x) => !x.active);
  return (
    <Card
      title={t('prc.quotes.title')}
      actions={
        tab.can.add ? (
          <span className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setRfq(true)}>
              {t('prc.quotes.newRfq')}
            </Button>
            <Button onClick={() => setAdding({})}>{t('prc.quotes.add')}</Button>
          </span>
        ) : undefined
      }
    >
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <Badge tone={tab.rule.set ? (tab.rule.short ? 'amber' : 'green') : 'slate'}>{tab.rule.labelAr}</Badge>
        {!tab.rule.set && <Badge tone="amber">{t('prc.settings.provisional')}</Badge>}
        <span className="text-slate-600">{t('prc.quotes.count', { n: tab.rule.count })}</span>
      </div>
      {tab.recommendation ? (
        <div className="mb-3 rounded-lg border border-green-200 bg-green-50 p-3 text-sm">
          <div className="font-medium text-green-900">
            {t('prc.quotes.recommended')}: {tab.recommendation.supplierName} — {sar(tab.recommendation.totalHalalas)} {t('common.currency')}
            {tab.recommendation.proposed && (
              <span className="ms-2">
                <Badge tone="amber">{t('prc.quotes.proposed')}</Badge>
              </span>
            )}
          </div>
          <div className="mt-1 text-green-900">{tab.recommendation.reason}</div>
          {tab.recommendation.justification && (
            <div className="mt-1 text-amber-800">
              {t('prc.quotes.justification')}: {tab.recommendation.justification}
            </div>
          )}
          <div className="mt-1 text-xs text-green-800">{tab.recommendation.byName}</div>
          {tab.recommendation.proposed && (
            <p className="mt-2 text-xs text-amber-800">
              {t('prc.quotes.proposedHint')}{' '}
              <Link to="/procurement/supplier-requests" className="text-brand-700 hover:underline">
                {t('prc.suppliers.requests')}
              </Link>
            </p>
          )}
        </div>
      ) : (
        active.length > 0 && <p className="mb-3 text-sm text-slate-500">{t('prc.quotes.noRecommendation')}</p>
      )}
      {!tab.quotes.length ? (
        <p className="text-sm text-slate-500">{t('prc.quotes.empty')}</p>
      ) : (
        <>
          <ul className="space-y-2 md:hidden">
            {active.map((x) => (
              <li key={x._id} className="rounded-lg border border-slate-200 p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{x.supplierName}</span>
                  <span className="tabular">{x.noAmount ? t('prc.quotes.noAmount') : `${sar(x.totalHalalas)} ${t('common.currency')}`}</span>
                </div>
                <QuoteBadges x={x} />
                <div className="mt-1 text-xs text-slate-500">
                  {x.deliveryDays != null && <span className="me-3">{t('prc.quotes.deliveryDays', { n: x.deliveryDays })}</span>}
                  {x.validUntil && <span>{t('prc.quotes.validUntil', { date: formatDate(x.validUntil) })}</span>}
                </div>
                <div className="mt-2">
                  <Attachments ids={[x.attachmentId, ...x.attachmentIds]} />
                </div>
                {tab.can.add && (
                  <button type="button" className="mt-2 min-h-11 text-xs text-brand-700 hover:underline" onClick={() => setAdding({ supersedes: x._id })}>
                    {t('prc.quotes.correct')}
                  </button>
                )}
              </li>
            ))}
          </ul>
          <div className="hidden md:block">
            <Table head={[t('prc.quotes.supplier'), t('prc.quotes.net'), t('prc.quotes.vat'), t('prc.quotes.total'), t('prc.quotes.delivery'), t('prc.quotes.validity'), t('prc.fields.attachments'), '']}>
              {active.map((x) => (
                <tr key={x._id}>
                  <Td>
                    <div className="font-medium">{x.supplierName}</div>
                    <QuoteBadges x={x} />
                    {x.notes && <div className="mt-1 text-xs text-slate-500">{x.notes}</div>}
                  </Td>
                  <Td>{x.netHalalas != null ? sar(x.netHalalas) : '—'}</Td>
                  <Td>{x.vatHalalas != null ? sar(x.vatHalalas) : '—'}</Td>
                  <Td>{x.noAmount ? t('prc.quotes.noAmount') : sar(x.totalHalalas)}</Td>
                  <Td>{x.deliveryDays != null ? t('prc.quotes.deliveryDays', { n: x.deliveryDays }) : '—'}</Td>
                  <Td>{x.validUntil ? formatDate(x.validUntil) : '—'}</Td>
                  <Td>
                    <Attachments ids={[x.attachmentId, ...x.attachmentIds]} />
                  </Td>
                  <Td>
                    {tab.can.add && (
                      <button type="button" className="min-h-11 text-xs text-brand-700 hover:underline" onClick={() => setAdding({ supersedes: x._id })}>
                        {t('prc.quotes.correct')}
                      </button>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
          </div>
          {replaced.length > 0 && (
            <details className="mt-2 text-sm">
              <summary className="cursor-pointer text-slate-600">{t('prc.quotes.replaced', { n: replaced.length })}</summary>
              <ul className="mt-1 space-y-1 text-slate-500">
                {replaced.map((x) => (
                  <li key={x._id}>
                    {x.supplierName} — {x.noAmount ? t('prc.quotes.noAmount') : `${sar(x.totalHalalas)} ${t('common.currency')}`} — {x.addedByName}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
      {tab.can.recommend && active.some((x) => !x.noAmount) && (
        <div className="mt-3">
          <Button variant="secondary" onClick={() => setRecommending(true)}>
            {tab.recommendation ? t('prc.quotes.changeRecommendation') : t('prc.quotes.recommend')}
          </Button>
        </div>
      )}
      {tab.rfqs.length > 0 && (
        <div className="mt-4">
          <h3 className="mb-2 text-sm font-semibold text-slate-800">{t('prc.quotes.rfqs')}</h3>
          <ul className="space-y-2 text-sm">
            {tab.rfqs.map((x) => (
              <li key={x._id} className="rounded-lg border border-slate-200 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono" dir="ltr">
                    {x.label}
                  </span>
                  {x.replyBy && <span className="text-xs text-slate-500">{t('prc.quotes.replyBy', { date: formatDate(x.replyBy) })}</span>}
                </div>
                <p className="mt-1 whitespace-pre-wrap text-slate-700">{x.specification}</p>
                <div className="mt-1 text-xs text-slate-600">{x.suppliers.map((s) => s.name).join('\u060C ')}</div>
                {x.sends.length > 0 && (
                  <ul className="mt-2 space-y-0.5 text-xs text-slate-500">
                    {x.sends.map((s, i) => (
                      <li key={i}>
                        {t('prc.quotes.sentOutside')} — {s.channelAr}
                        {s.to ? ` — ${s.to}` : ''} — {s.byName}
                      </li>
                    ))}
                  </ul>
                )}
                {tab.can.rfq && (
                  <button type="button" className="mt-1 min-h-11 text-xs text-brand-700 hover:underline" onClick={() => setSending(x._id)}>
                    {t('prc.quotes.recordSend')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {adding && <QuoteDialog type={type} id={id} tab={tab} supersedesId={adding.supersedes} onClose={() => setAdding(null)} />}
      {rfq && <RfqDialog type={type} id={id} onClose={() => setRfq(false)} />}
      {sending && <SendDialog type={type} id={id} rfq={tab.rfqs.find((x) => x._id === sending)!} onClose={() => setSending(null)} />}
      {recommending && <RecommendDialog type={type} id={id} tab={tab} onClose={() => setRecommending(false)} />}
    </Card>
  );
}

function QuoteBadges({ x }: { x: PrcQuotesTab['quotes'][number] }) {
  const { t } = useTranslation();
  return (
    <span className="mt-1 flex flex-wrap gap-1">
      {x.recommended && <Badge tone="green">{t('prc.quotes.recommended')}</Badge>}
      {x.approved && <Badge tone="brand">{t('prc.quotes.approved')}</Badge>}
      {x.lowest && <Badge tone="blue">{t('prc.quotes.lowest')}</Badge>}
      {x.fastest && <Badge tone="blue">{t('prc.quotes.fastest')}</Badge>}
      {x.proposed && <Badge tone="amber">{t('prc.quotes.proposed')}</Badge>}
      {x.expired && <Badge tone="red">{t('prc.quotes.expired')}</Badge>}
      {x.adopted && <Badge tone="slate">{x.noAmount ? t('prc.quotes.adoptedNoAmount') : t('prc.quotes.adopted')}</Badge>}
    </span>
  );
}

function useSave<T>(type: string, id: string, path: string, onClose: () => void) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (body: T) => post<PrcQuotesTab>(`/procurement/inbox/${type}/${id}/${path}`, body as object),
    onSuccess: (next) => {
      qc.setQueryData(quotesKey(type, id), next);
      qc.invalidateQueries({ queryKey: ['procurement', 'case', type, id] });
      toast(t('prc.case.done'));
      onClose();
    },
  });
}

function QuoteDialog({ type, id, tab, supersedesId, onClose }: { type: string; id: string; tab: PrcQuotesTab; supersedesId?: string; onClose: () => void }) {
  const { t } = useTranslation();
  const old = supersedesId ? tab.quotes.find((x) => x._id === supersedesId) : undefined;
  const [supplier, setSupplier] = useState<PrcSupplierRefValue | null>(old ? (old.partyId ? { partyId: old.partyId, label: old.supplierName } : { proposed: { name: old.proposedName ?? old.supplierName }, label: old.supplierName }) : null);
  const [net, setNet] = useState<number | null>(old?.netHalalas ?? null);
  const [vatRate, setVatRate] = useState(String((old?.vatRateBp ?? 1500) / 100));
  const [vat, setVat] = useState<number | null>(old?.vatHalalas ?? null);
  const [total, setTotal] = useState<number | null>(old?.totalHalalas ?? null);
  const [days, setDays] = useState(old?.deliveryDays != null ? String(old.deliveryDays) : '');
  const [validUntil, setValidUntil] = useState(old?.validUntil ?? '');
  const [contact, setContact] = useState({ name: old?.contact?.name ?? '', phone: old?.contact?.phone ?? '', email: old?.contact?.email ?? '' });
  const [file, setFile] = useState<Picked[]>([]);
  const [more, setMore] = useState<Picked[]>([]);
  const [rfqId, setRfqId] = useState(old?.rfqId ?? '');
  const [notes, setNotes] = useState('');
  const save = useSave<Record<string, unknown>>(type, id, 'quotes', onClose);
  const errors = fieldErrorsFrom(save.error);
  const fillVat = (n: number | null, rate = vatRate) => {
    setNet(n);
    if (n == null) return;
    const v = Math.round((n * Number(rate || 0)) / 100);
    setVat(v);
    setTotal(n + v);
  };
  return (
    <Dialog open onClose={onClose} title={old ? t('prc.quotes.correctTitle', { name: old.supplierName }) : t('prc.quotes.add')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          const contactOut = Object.fromEntries(Object.entries(contact).filter(([, v]) => v.trim()));
          save.mutate({
            supplier: supplier ? ('partyId' in supplier ? { partyId: supplier.partyId } : { proposed: supplier.proposed }) : undefined,
            ...(Object.keys(contactOut).length ? { contact: contactOut } : {}),
            netHalalas: net,
            vatRateBp: Math.round(Number(vatRate || 0) * 100),
            vatHalalas: vat,
            totalHalalas: total,
            deliveryDays: days ? Number(days) : null,
            validUntil: validUntil || null,
            attachmentId: file[0]?.attachmentId,
            attachmentIds: more.map((x) => x.attachmentId),
            ...(rfqId ? { rfqId } : {}),
            ...(supersedesId ? { supersedesId } : {}),
            ...(notes.trim() ? { notes: notes.trim() } : {}),
          });
        }}
      >
        <Field label={t('prc.quotes.supplier')} required error={errors.supplier ?? errors['supplier.partyId'] ?? errors['supplier.proposed.name']}>
          <SupplierPicker value={supplier} onChange={setSupplier} />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label={t('prc.quotes.contactName')}>
            <Input value={contact.name} onChange={(e) => setContact({ ...contact, name: e.target.value })} />
          </Field>
          <Field label={t('prc.quotes.contactPhone')} error={errors['contact.phone']}>
            <Input dir="ltr" value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} />
          </Field>
          <Field label={t('prc.quotes.contactEmail')} error={errors['contact.email']}>
            <Input dir="ltr" value={contact.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Field label={t('prc.quotes.net')} required error={errors.netHalalas}>
            <MoneyInput value={net} onChange={(n) => fillVat(n)} />
          </Field>
          <Field label={t('prc.quotes.vatRate')}>
            <Input
              dir="ltr"
              inputMode="decimal"
              value={vatRate}
              onChange={(e) => {
                setVatRate(e.target.value);
                fillVat(net, e.target.value);
              }}
            />
          </Field>
          <Field label={t('prc.quotes.vat')} required error={errors.vatHalalas}>
            <MoneyInput value={vat} onChange={setVat} />
          </Field>
          <Field label={t('prc.quotes.total')} required error={errors.totalHalalas}>
            <MoneyInput value={total} onChange={setTotal} />
          </Field>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label={t('prc.quotes.delivery')} hint={t('prc.quotes.daysHint')} error={errors.deliveryDays}>
            <Input dir="ltr" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
          </Field>
          <Field label={t('prc.quotes.validity')} error={errors.validUntil}>
            <Input type="date" dir="ltr" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
          </Field>
          {tab.rfqs.length > 0 && (
            <Field label={t('prc.quotes.rfq')} error={errors.rfqId}>
              <Select value={rfqId} onChange={(e) => setRfqId(e.target.value)}>
                <option value="">—</option>
                {tab.rfqs.map((x) => (
                  <option key={x._id} value={x._id}>
                    {x.label}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </div>
        <Field label={t('prc.quotes.file')} required error={errors.attachmentId}>
          <FilesInput files={file} onChange={(next) => setFile(next.slice(-1))} />
        </Field>
        <Field label={t('prc.quotes.moreFiles')}>
          <FilesInput files={more} onChange={setMore} />
        </Field>
        <Field label={t('prc.fields.notes')}>
          <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <p className="text-xs text-slate-500">{t('prc.quotes.appendOnly')}</p>
        {save.isError && <Alert kind="error">{errorMessage(save.error)}</Alert>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={save.isPending}>
            {t('actions.save')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function RfqDialog({ type, id, onClose }: { type: string; id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [suppliers, setSuppliers] = useState<PrcSupplierRefValue[]>([]);
  const [picking, setPicking] = useState<PrcSupplierRefValue | null>(null);
  const [spec, setSpec] = useState('');
  const [replyBy, setReplyBy] = useState('');
  const [files, setFiles] = useState<Picked[]>([]);
  const save = useSave<Record<string, unknown>>(type, id, 'rfqs', onClose);
  const errors = fieldErrorsFrom(save.error);
  return (
    <Dialog open onClose={onClose} title={t('prc.quotes.newRfq')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({
            suppliers: suppliers.map((s) => ('partyId' in s ? { partyId: s.partyId } : { proposed: s.proposed })),
            specification: spec,
            replyBy: replyBy || null,
            attachmentIds: files.map((x) => x.attachmentId),
          });
        }}
      >
        <Field label={t('prc.quotes.invited')} required error={errors.suppliers}>
          <div className="space-y-2">
            <SupplierPicker value={picking} onChange={setPicking} />
            <Button
              type="button"
              variant="secondary"
              disabled={!picking}
              onClick={() => {
                if (picking) setSuppliers([...suppliers, picking]);
                setPicking(null);
              }}
            >
              {t('prc.quotes.addSupplier')}
            </Button>
            <ul className="space-y-1 text-sm">
              {suppliers.map((s, i) => (
                <li key={i} className="flex items-center justify-between gap-2 rounded border border-slate-200 px-2 py-1">
                  <span>{s.label}</span>
                  <button type="button" className="min-h-11 text-xs text-red-700 hover:underline" onClick={() => setSuppliers(suppliers.filter((_, j) => j !== i))}>
                    {t('actions.remove')}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </Field>
        <Field label={t('prc.quotes.specification')} required error={errors.specification}>
          <Textarea rows={4} value={spec} onChange={(e) => setSpec(e.target.value)} />
        </Field>
        <Field label={t('prc.quotes.replyByLabel')} error={errors.replyBy}>
          <Input type="date" dir="ltr" value={replyBy} onChange={(e) => setReplyBy(e.target.value)} />
        </Field>
        <Field label={t('prc.fields.attachments')}>
          <FilesInput files={files} onChange={setFiles} />
        </Field>
        <p className="text-xs text-slate-500">{t('prc.quotes.rfqHint')}</p>
        {save.isError && <Alert kind="error">{errorMessage(save.error)}</Alert>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={save.isPending}>
            {t('actions.save')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function SendDialog({ type, id, rfq, onClose }: { type: string; id: string; rfq: PrcQuotesTab['rfqs'][number]; onClose: () => void }) {
  const { t } = useTranslation();
  const [chosen, setChosen] = useState<number[]>([]);
  const [channel, setChannel] = useState<string>('email');
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const save = useSave<Record<string, unknown>>(type, id, `rfqs/${rfq._id}/sends`, onClose);
  return (
    <Dialog open onClose={onClose} title={`${t('prc.quotes.recordSend')} — ${rfq.label}`}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ suppliers: chosen, channel, ...(to.trim() ? { to: to.trim() } : {}), ...(note.trim() ? { note: note.trim() } : {}) });
        }}
      >
        <Field label={t('prc.quotes.invited')} hint={t('prc.quotes.allIfNone')}>
          <div className="space-y-1">
            {rfq.suppliers.map((s, i) => (
              <label key={i} className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" checked={chosen.includes(i)} onChange={(e) => setChosen(e.target.checked ? [...chosen, i] : chosen.filter((x) => x !== i))} />
                {s.name}
              </label>
            ))}
          </div>
        </Field>
        <Field label={t('prc.quotes.channel')} required>
          <Select value={channel} onChange={(e) => setChannel(e.target.value)}>
            {PRC_SEND_CHANNELS.map((c) => (
              <option key={c} value={c}>
                {PRC_SEND_CHANNEL_AR[c]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('prc.quotes.sentTo')}>
          <Input value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <Field label={t('prc.fields.notes')}>
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <p className="text-xs text-slate-500">{t('prc.quotes.sentOutsideHint')}</p>
        {save.isError && <Alert kind="error">{errorMessage(save.error)}</Alert>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={save.isPending}>
            {t('actions.save')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function RecommendDialog({ type, id, tab, onClose }: { type: string; id: string; tab: PrcQuotesTab; onClose: () => void }) {
  const { t } = useTranslation();
  const choices = tab.quotes.filter((x) => x.active && !x.noAmount);
  const [quoteId, setQuoteId] = useState(tab.recommendation?.quoteId ?? choices.find((x) => x.lowest)?._id ?? '');
  const [reason, setReason] = useState(tab.recommendation?.reason ?? '');
  const [justification, setJustification] = useState(tab.recommendation?.justification ?? '');
  const [centre, setCentre] = useState(tab.costCentreId ?? '');
  const save = useSave<Record<string, unknown>>(type, id, 'recommendation', onClose);
  const errors = fieldErrorsFrom(save.error);
  return (
    <Dialog open onClose={onClose} title={t('prc.quotes.recommend')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ quoteId, reason, ...(justification.trim() ? { justification: justification.trim() } : {}), costCentreId: centre || null });
        }}
      >
        <Field label={t('prc.quotes.chosen')} required error={errors.quoteId}>
          <Select value={quoteId} onChange={(e) => setQuoteId(e.target.value)}>
            <option value="">—</option>
            {choices.map((x) => (
              <option key={x._id} value={x._id}>
                {x.supplierName} — {sar(x.totalHalalas)} {t('common.currency')}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('prc.quotes.reason')} required error={errors.reason}>
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <Field label={t('prc.quotes.justification')} hint={tab.rule.labelAr} error={errors.justification}>
          <Textarea rows={2} value={justification} onChange={(e) => setJustification(e.target.value)} />
        </Field>
        {tab.costCentres.length > 0 && (
          <Field label={t('prc.quotes.costCentre')} error={errors.costCentreId}>
            <Select value={centre} onChange={(e) => setCentre(e.target.value)}>
              <option value="">—</option>
              {tab.costCentres.map((c) => (
                <option key={c._id} value={c._id}>
                  {c.nameAr}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {save.isError && <Alert kind="error">{errorMessage(save.error)}</Alert>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={save.isPending}>
            {t('actions.save')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
