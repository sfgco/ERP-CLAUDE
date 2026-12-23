import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { LEAD_STATE_AR, type LeadState } from '@eayni/shared';
import { get, post } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Dialog, EmptyState, Field, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea, FormActions, activeFilterCount } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { query, type ConversationFull, type LeadCard } from './_data';
import { FilterBar } from '@/shared/ui/FilterBar';
import { TAP } from './_ui';

/**
 * «نظام إدارة العملاء المحتملين وتحويلهم للمبيعات والتنمية» [CS §6.8, §6.13.8]: what Customer Service referred, where
 * each lead stands and what came of it. The lead itself is the CRM record the receiving department works.
 */
const TONE: Record<string, 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'brand'> = { new: 'slate', contacted: 'blue', referred: 'blue', following_up: 'amber', opportunity: 'brand', converted: 'green', not_interested: 'red', closed: 'slate' };
export const leadStateAr = (s: string) => LEAD_STATE_AR[s as LeadState] ?? s;

export function CsLeadsPage() {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const [sp, setSp] = useSearchParams();
  const f = { target: sp.get('target') ?? '', open: sp.get('open') ?? '', converted: sp.get('converted') ?? '', mine: sp.get('mine') ?? '', from: sp.get('from') ?? '', to: sp.get('to') ?? '' };
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(sp);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k === 'converted' && v) next.delete('open');
    if (k === 'open' && v) next.delete('converted');
    setSp(next, { replace: true });
  };
  const q = useQuery({ queryKey: ['cs', 'leads', f], queryFn: () => get<{ items: LeadCard[]; total: number }>(`/cs/leads${query(f)}`) });
  const target = (code: string) => t(`cs.referLead.targets.${code}`, { defaultValue: code });
  return (
    <>
      <PageHeader title={t('cs.lead.title')} subtitle={t('cs.lead.subtitle')} />
      <FilterBar
        className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4"
        active={activeFilterCount(sp)}
        onClear={() => setSp({}, { replace: true })}
      >
        <Select value={f.target} onChange={(e) => set('target', e.target.value)} aria-label={t('cs.lead.target')}>
          <option value="">{t('cs.lead.allTargets')}</option>
          <option value="sales">{target('sales')}</option>
          <option value="sustainability">{target('sustainability')}</option>
        </Select>
        <Select value={f.converted ? '__converted' : f.open} onChange={(e) => (e.target.value === '__converted' ? set('converted', 'true') : (set('converted', ''), set('open', e.target.value)))} aria-label={t('cs.lead.state')}>
          <option value="">{t('cs.inbox.allStates')}</option>
          <option value="true">{t('cs.lead.openOnly')}</option>
          <option value="false">{t('cs.lead.closedOnly')}</option>
          <option value="__converted">{t('cs.lead.convertedOnly')}</option>
        </Select>
        <Button variant={f.mine ? 'primary' : 'secondary'} aria-pressed={!!f.mine} onClick={() => set('mine', f.mine ? '' : 'true')}>
          {t('cs.lead.mineOnly')}
        </Button>
      </FilterBar>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t('cs.lead.empty')} />
      ) : (
        <>
          <ul className="space-y-2 lg:hidden">
            {q.data.items.map((l) => (
              <li key={l._id} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
                <div className="flex items-start justify-between gap-2">
                  <span className="min-w-0 font-medium text-slate-900">{l.customerName}</span>
                  <Badge tone={TONE[l.state]}>{leadStateAr(l.state)}</Badge>
                </div>
                <div className="mt-1 text-xs text-slate-600">{l.interest}</div>
                <div className="mt-1 flex flex-wrap gap-x-2 text-xs text-slate-500">
                  <span className="tabular">{l.number}</span>
                  <span>{target(l.targetDepartment)}</span>
                  {l.assigneeName && <span>{l.assigneeName}</span>}
                </div>
                {l.outcome && <div className="mt-1 text-xs text-slate-700">{l.outcome}</div>}
                {l.conversationId && (
                  <Link to={`/cs/conversations/${l.conversationId}`} className={`mt-1 inline-block text-xs text-brand-700 hover:underline tabular ${TAP}`}>
                    {l.conversationNumber}
                  </Link>
                )}
              </li>
            ))}
          </ul>
          <div className="hidden lg:block">
            <Table head={[t('cs.lead.number'), t('cs.lead.name'), t('cs.lead.entityType'), t('cs.lead.interest'), t('cs.lead.source'), t('cs.lead.target'), t('cs.lead.assignee'), t('cs.lead.referredAt'), t('cs.lead.state'), t('cs.lead.outcome')]}>
              {q.data.items.map((l) => (
                <tr key={l._id}>
                  <Td>
                    <span className="tabular font-medium">{l.number}</span>
                    {l.conversationId && (
                      <Link to={`/cs/conversations/${l.conversationId}`} className="block text-xs text-brand-700 hover:underline tabular">
                        {l.conversationNumber}
                      </Link>
                    )}
                  </Td>
                  <Td>
                    <div className="font-medium">{l.customerName}</div>
                    <div className="text-xs text-slate-500">{[l.city, l.region].filter(Boolean).join(t('common.listSeparator'))}</div>
                  </Td>
                  <Td>{l.entityType || '—'}</Td>
                  <Td className="max-w-56 truncate">{l.interest}</Td>
                  <Td>{l.channel || '—'}</Td>
                  <Td>{target(l.targetDepartment)}</Td>
                  <Td>
                    {l.assigneeName || '—'}
                    <div className="text-xs text-slate-500">{l.referredByName}</div>
                  </Td>
                  <Td className="tabular">{formatDateTime(l.referredAt)}</Td>
                  <Td>
                    <Badge tone={TONE[l.state]}>{leadStateAr(l.state)}</Badge>
                  </Td>
                  <Td className="max-w-56">{l.outcome || '—'}</Td>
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

/** «تسجيل عميل محتمل» from the conversation it came from: the data of CS §6.8; the source is the conversation's channel. */
export function NewLeadDialog({ conversation: c, types, onClose, onDone }: { conversation: ConversationFull; types: string[]; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [f, setF] = useState({
    targetDepartment: 'sales',
    customerName: c.customer?.nameAr ?? c.contact?.organizationName ?? c.contact?.name ?? '',
    contactName: c.customer ? (c.customer.contacts[0]?.nameAr ?? '') : c.contact?.organizationName ? (c.contact?.name ?? '') : '',
    phone: c.customer?.phone ?? c.contact?.phone ?? '',
    email: c.customer?.email ?? c.contact?.email ?? '',
    region: c.customer?.region ?? '',
    city: c.customer?.city ?? '',
    entityType: '',
    interest: '',
    notes: '',
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));
  const m = useMutation({
    mutationFn: () => post<{ number: string }>(`/cs/conversations/${c._id}/lead`, Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim() || undefined]))),
    onSuccess: (l) => {
      toast(t('cs.lead.created', { number: l.number }));
      onDone();
    },
    onError: (e) => setErrors(fieldErrorsFrom(e)),
  });
  return (
    <Dialog open onClose={onClose} title={t('cs.lead.new')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          setErrors({});
          m.mutate();
        }}
      >
        <Field label={t('cs.lead.target')} required>
          <Select value={f.targetDepartment} onChange={set('targetDepartment')}>
            <option value="sales">{t('cs.lead.targetSales')}</option>
            <option value="sustainability">{t('cs.lead.targetSustainability')}</option>
          </Select>
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('cs.lead.name')} required error={errors.customerName}>
            <Input value={f.customerName} onChange={set('customerName')} required />
          </Field>
          <Field label={t('cs.lead.contactName')} error={errors.contactName}>
            <Input value={f.contactName} onChange={set('contactName')} />
          </Field>
          <Field label={t('cs.customer.phone')} error={errors.phone}>
            <Input value={f.phone} onChange={set('phone')} inputMode="tel" dir="ltr" />
          </Field>
          <Field label={t('cs.customer.email')} error={errors.email}>
            <Input value={f.email} onChange={set('email')} type="email" dir="ltr" />
          </Field>
          <Field label={t('cs.customer.region')}>
            <Input value={f.region} onChange={set('region')} />
          </Field>
          <Field label={t('cs.customer.city')}>
            <Input value={f.city} onChange={set('city')} />
          </Field>
          <Field label={t('cs.lead.entityType')} error={errors.entityType}>
            <Select value={f.entityType} onChange={set('entityType')}>
              <option value="">{t('cs.common.choose')}</option>
              {types.map((x) => <option key={x}>{x}</option>)}
            </Select>
          </Field>
          <Field label={t('cs.lead.source')}>
            <Input value={[c.channelAr, c.platform].filter(Boolean).join(' — ')} readOnly disabled />
          </Field>
        </div>
        <Field label={t('cs.lead.interest')} required error={errors.interest}>
          <Input value={f.interest} onChange={set('interest')} required maxLength={500} />
        </Field>
        <Field label={t('cs.lead.details')}>
          <Textarea value={f.notes} onChange={set('notes')} rows={3} />
        </Field>
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={m.isPending}>
            {t('cs.lead.send')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}
