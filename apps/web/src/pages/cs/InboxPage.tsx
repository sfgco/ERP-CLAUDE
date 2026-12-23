import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CS_CHANNELS, CS_CHANNEL_AR, CS_CONVERSATION_STATES, CS_CONVERSATION_STATE_AR, CS_CONVERSATION_TYPES, CS_CONVERSATION_TYPE_AR, CS_PRIORITIES, CS_PRIORITY_AR } from '@eayni/shared';
import { get, post } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { isoToLocalInput, localInputToIso } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Dialog, EmptyState, Field, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea, activeFilterCount, FormActions } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { PRIORITY_TONE, query, useCsMeta, type ConversationCard, type ConversationFull, type CustomerCard } from './_data';
import { ConversationItem, FilesInput, StateBadges, useFiles } from './_ui';
import { CustomerSearch, NewCustomerDialog } from './CustomerPicker';
import { FilterBar } from '@/shared/ui/FilterBar';

/**
 * «شاشة موحدة لربط قنوات التواصل والمحادثات» [CS §6.4, §6.13.4] and the complaints, inquiries and suggestions views of
 * §6.13.5 (the same list, filtered by type). Every agent sees the department inbox; the API decides what each may do.
 */
interface List {
  items: ConversationCard[];
  total: number;
  page: number;
  limit: number;
}
const FILTERS = ['q', 'channel', 'type', 'state', 'open', 'priority', 'assignee', 'overdue', 'repeated', 'rated', 'customerId', 'from', 'to'] as const;

export function InboxPage() {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const meta = useCsMeta();
  const [sp, setSp] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const f = Object.fromEntries(FILTERS.map((k) => [k, sp.get(k) ?? ''])) as Record<(typeof FILTERS)[number], string>;
  const page = Number(sp.get('page') ?? '1') || 1;
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(sp);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k === 'state' && v) next.delete('open');
    if (k !== 'page') next.delete('page');
    setSp(next, { replace: true });
  };
  const params = { ...f, page, limit: 50 };
  const q = useQuery({ queryKey: ['cs', 'conversations', params], queryFn: () => get<List>(`/cs/conversations${query(params)}`) });
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / q.data.limit)) : 1;
  const stateValue = f.state || (f.open === 'true' ? '__open' : '');
  return (
    <>
      <PageHeader
        title={t('cs.inbox.title')}
        subtitle={t('cs.inbox.subtitle')}
        actions={meta.data?.can.createConversation ? <Button onClick={() => setCreating(true)}>{t('cs.inbox.new')}</Button> : undefined}
      />
      {!!meta.data?.channels.length && (
        <div className="mb-3 flex flex-wrap gap-1.5 text-xs">
          {meta.data.channels.map((c) => (
            <Badge key={c.channel} tone={c.connected ? 'green' : 'slate'}>
              {c.labelAr} — {t(c.connected ? 'cs.inbox.connected' : 'cs.inbox.manual')}
            </Badge>
          ))}
        </div>
      )}
      <FilterBar
        className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6"
        active={activeFilterCount(sp)}
        onClear={() => setSp({}, { replace: true })}
      >
        <Input className="col-span-2 sm:col-span-1" placeholder={t('cs.inbox.search')} defaultValue={f.q} onBlur={(e) => set('q', e.target.value.trim())} onKeyDown={(e) => e.key === 'Enter' && set('q', (e.target as HTMLInputElement).value.trim())} />
        <Select value={stateValue} onChange={(e) => (e.target.value === '__open' ? set('open', 'true') : (set('open', ''), set('state', e.target.value)))} aria-label={t('cs.conv.state')}>
          <option value="">{t('cs.inbox.allStates')}</option>
          <option value="__open">{t('cs.inbox.openOnly')}</option>
          {CS_CONVERSATION_STATES.map((s) => (
            <option key={s} value={s}>
              {CS_CONVERSATION_STATE_AR[s]}
            </option>
          ))}
        </Select>
        <Select value={f.type} onChange={(e) => set('type', e.target.value)} aria-label={t('cs.conv.type')}>
          <option value="">{t('cs.inbox.allTypes')}</option>
          {CS_CONVERSATION_TYPES.map((s) => (
            <option key={s} value={s}>
              {CS_CONVERSATION_TYPE_AR[s]}
            </option>
          ))}
        </Select>
        <Select value={f.channel} onChange={(e) => set('channel', e.target.value)} aria-label={t('cs.conv.channel')}>
          <option value="">{t('cs.inbox.allChannels')}</option>
          {CS_CHANNELS.map((s) => (
            <option key={s} value={s}>
              {CS_CHANNEL_AR[s]}
            </option>
          ))}
        </Select>
        <Select value={f.priority} onChange={(e) => set('priority', e.target.value)} aria-label={t('cs.conv.priority')}>
          <option value="">{t('cs.inbox.allPriorities')}</option>
          {CS_PRIORITIES.map((s) => (
            <option key={s} value={s}>
              {CS_PRIORITY_AR[s]}
            </option>
          ))}
        </Select>
        <Select value={f.assignee} onChange={(e) => set('assignee', e.target.value)} aria-label={t('cs.conv.assignee')}>
          <option value="">{t('cs.inbox.allAgents')}</option>
          <option value="me">{t('cs.inbox.mine')}</option>
          <option value="none">{t('cs.inbox.unassigned')}</option>
          {meta.data?.agents.map((a) => (
            <option key={a.userId} value={a.userId}>
              {a.fullNameAr}
            </option>
          ))}
        </Select>
      </FilterBar>
      <div className="mb-3 flex flex-wrap gap-2">
        <Button variant={f.overdue ? 'primary' : 'secondary'} aria-pressed={!!f.overdue} onClick={() => set('overdue', f.overdue ? '' : 'any')}>
          {t('cs.inbox.overdueOnly')}
        </Button>
        <Button variant={f.repeated ? 'primary' : 'secondary'} aria-pressed={!!f.repeated} onClick={() => set('repeated', f.repeated ? '' : 'true')}>
          {t('cs.inbox.repeatedOnly')}
        </Button>
        {(f.customerId || f.from || f.to || f.rated) && (
          <Button variant="ghost" onClick={() => setSp({}, { replace: true })}>
            {t('cs.inbox.clearFilters')}
          </Button>
        )}
      </div>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t('cs.inbox.empty')} />
      ) : (
        <>
          <ul className="space-y-2 lg:hidden">
            {q.data.items.map((c) => (
              <li key={c._id}>
                <ConversationItem c={c} />
              </li>
            ))}
          </ul>
          <div className="hidden lg:block">
            <Table head={[t('cs.conv.number'), t('cs.conv.customer'), t('cs.conv.subject'), t('cs.conv.channel'), t('cs.conv.type'), t('cs.conv.priority'), t('cs.conv.assignee'), t('cs.conv.receivedAt'), t('cs.conv.state')]}>
              {q.data.items.map((c) => (
                <tr key={c._id}>
                  <Td>
                    <Link to={`/cs/conversations/${c._id}`} className="font-medium text-brand-700 hover:underline tabular">
                      {c.number}
                    </Link>
                  </Td>
                  <Td>
                    <div className="font-medium">{c.customerName}</div>
                    <div className="text-xs text-slate-500 tabular">{c.phone ?? ''}</div>
                  </Td>
                  <Td className="max-w-64 truncate">{c.subject}</Td>
                  <Td>
                    {c.channelAr}
                    {c.platform ? ` · ${c.platform}` : ''}
                  </Td>
                  <Td>{c.typeAr}</Td>
                  <Td>
                    <Badge tone={PRIORITY_TONE[c.priority]}>{c.priorityAr}</Badge>
                  </Td>
                  <Td>{c.assigneeName || t('cs.inbox.unassigned')}</Td>
                  <Td className="tabular">{formatDateTime(c.receivedAt)}</Td>
                  <Td>
                    <StateBadges c={c} />
                  </Td>
                </tr>
              ))}
            </Table>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span>{t('cs.inbox.total', { n: q.data.total })}</span>
            {pages > 1 && (
              <span className="flex items-center gap-2">
                <Button variant="secondary" disabled={page <= 1} onClick={() => set('page', String(page - 1))}>
                  {t('common.prev')}
                </Button>
                {t('common.page', { page, pages })}
                <Button variant="secondary" disabled={page >= pages} onClick={() => set('page', String(page + 1))}>
                  {t('common.next')}
                </Button>
              </span>
            )}
          </div>
        </>
      )}
      {creating && <NewConversationDialog onClose={() => setCreating(false)} />}
    </>
  );
}

/** «محادثة جديدة»: the inputs of CS §6.5; the customer is found by phone, number or name, or typed when he has no file yet. */
export function NewConversationDialog({ onClose, customer: preset }: { onClose: () => void; customer?: CustomerCard }) {
  const { t } = useTranslation();
  const toast = useToast();
  const nav = useNavigate();
  const qc = useQueryClient();
  const meta = useCsMeta();
  const [customer, setCustomer] = useState<CustomerCard | undefined>(preset);
  const [newCustomer, setNewCustomer] = useState(false);
  const [files, setFiles] = useFiles();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [f, setF] = useState({ name: '', phone: '', organizationName: '', channel: 'call', platform: '', type: 'inquiry', subject: '', details: '', priority: 'medium', receivedAt: isoToLocalInput(new Date()) });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));
  const m = useMutation({
    mutationFn: () =>
      post<ConversationFull>('/cs/conversations', {
        ...(customer ? { customerId: customer._id } : { contact: { name: f.name.trim(), phone: f.phone.trim() || undefined, organizationName: f.organizationName.trim() || undefined } }),
        channel: f.channel,
        platform: f.channel === 'social' && f.platform ? f.platform : undefined,
        type: f.type,
        subject: f.subject.trim(),
        details: f.details.trim(),
        priority: f.priority,
        receivedAt: localInputToIso(f.receivedAt),
        attachmentIds: files.map((x) => x.attachmentId),
      }),
    onSuccess: (c) => {
      toast(t('cs.inbox.created', { number: c.number }));
      void qc.invalidateQueries({ queryKey: ['cs'] });
      onClose();
      nav(`/cs/conversations/${c._id}`);
    },
    onError: (e) => setErrors(fieldErrorsFrom(e)),
  });
  if (newCustomer)
    return (
      <NewCustomerDialog
        initial={{ nameAr: f.name, phone: f.phone }}
        onClose={() => setNewCustomer(false)}
        onCreated={(c) => {
          setCustomer(c);
          setNewCustomer(false);
        }}
      />
    );
  return (
    <Dialog open onClose={onClose} title={t('cs.inbox.new')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          setErrors({});
          m.mutate();
        }}
      >
        <div className="rounded-lg border border-slate-200 p-3">
          <div className="mb-2 text-sm font-medium text-slate-700">{t('cs.conv.customer')}</div>
          {customer ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>
                <span className="font-medium">{customer.nameAr}</span> <span className="text-xs text-slate-500 tabular">{customer.number}</span>
                {customer.phone && <span className="block text-xs text-slate-500 tabular">{customer.phone}</span>}
              </span>
              {!preset && (
                <Button type="button" variant="ghost" onClick={() => setCustomer(undefined)}>
                  {t('cs.customer.change')}
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <CustomerSearch onPick={setCustomer} />
              <p className="text-xs text-slate-500">{t('cs.customer.orType')}</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label={t('cs.customer.callerName')} required error={errors['contact.name'] ?? errors.contact}>
                  <Input value={f.name} onChange={set('name')} required />
                </Field>
                <Field label={t('cs.customer.phone')} error={errors['contact.phone']}>
                  <Input value={f.phone} onChange={set('phone')} inputMode="tel" dir="ltr" />
                </Field>
              </div>
              <Field label={t('cs.customer.organization')} hint={t('common.optional')}>
                <Input value={f.organizationName} onChange={set('organizationName')} />
              </Field>
              {meta.data?.can.createCustomer && (
                <Button type="button" variant="secondary" onClick={() => setNewCustomer(true)}>
                  {t('cs.customer.new')}
                </Button>
              )}
            </div>
          )}
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('cs.conv.channel')} required>
            <Select value={f.channel} onChange={set('channel')}>
              {CS_CHANNELS.map((s) => (
                <option key={s} value={s}>
                  {CS_CHANNEL_AR[s]}
                </option>
              ))}
            </Select>
          </Field>
          {f.channel === 'social' && (
            <Field label={t('cs.conv.platform')} error={errors.platform}>
              <Select value={f.platform} onChange={set('platform')}>
                <option value="">{t('cs.common.choose')}</option>
                {meta.data?.platforms.map((p) => <option key={p}>{p}</option>)}
              </Select>
            </Field>
          )}
          <Field label={t('cs.conv.type')} required>
            <Select value={f.type} onChange={set('type')}>
              {CS_CONVERSATION_TYPES.map((s) => (
                <option key={s} value={s}>
                  {CS_CONVERSATION_TYPE_AR[s]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('cs.conv.priority')} required>
            <Select value={f.priority} onChange={set('priority')}>
              {CS_PRIORITIES.map((s) => (
                <option key={s} value={s}>
                  {CS_PRIORITY_AR[s]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('cs.conv.receivedAt')} error={errors.receivedAt}>
            <Input type="datetime-local" value={f.receivedAt} onChange={set('receivedAt')} />
          </Field>
        </div>
        <Field label={t('cs.conv.subject')} required error={errors.subject}>
          <Input value={f.subject} onChange={set('subject')} required maxLength={200} />
        </Field>
        <Field label={t('cs.conv.details')} required error={errors.details} hint={t('cs.conv.detailsHint')}>
          <Textarea value={f.details} onChange={set('details')} rows={4} required />
        </Field>
        <FilesInput files={files} onChange={setFiles} label={t('cs.conv.attachments')} />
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
