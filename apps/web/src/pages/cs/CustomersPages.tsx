import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get } from '@/lib/api';
import { Badge, Button, Card, EmptyState, PageHeader, QueryError, Spinner } from '@/shared/ui';
import { useCsMeta, type ConversationCard, type CustomerBase } from './_data';
import { ConversationItem, Row, Stat } from './_ui';
import { CustomerSearch, NewCustomerDialog } from './CustomerPicker';
import { NewConversationDialog } from './InboxPage';

/** «ملف موحد للعميل مرتبط بنظام CRM» [CS §6.13.3]: find the one CRM file by phone, number or name, or open a new one. */
export function CsCustomersPage() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const meta = useCsMeta();
  const [creating, setCreating] = useState(false);
  return (
    <>
      <PageHeader
        title={t('cs.customer.title')}
        subtitle={t('cs.customer.subtitle')}
        actions={meta.data?.can.createCustomer ? <Button onClick={() => setCreating(true)}>{t('cs.customer.new')}</Button> : undefined}
      />
      <Card title={t('cs.customer.search')}>
        <CustomerSearch onPick={(c) => nav(`/cs/customers/${c._id}`)} />
      </Card>
      {creating && <NewCustomerDialog onClose={() => setCreating(false)} onCreated={(c) => nav(`/cs/customers/${c._id}`)} />}
    </>
  );
}

interface CustomerFile {
  customer: CustomerBase;
  conversations: ConversationCard[];
  counts: { conversations: number; open: number; complaints: number };
}

/** The customer file as Customer Service sees it: basic data, contact persons and the customer's conversations [CS §6.6]. */
export function CsCustomerPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const meta = useCsMeta();
  const [talking, setTalking] = useState(false);
  const q = useQuery({ queryKey: ['cs', 'customer', id], queryFn: () => get<CustomerFile>(`/cs/customers/${id}`) });
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  const { customer: c, conversations, counts } = q.data;
  return (
    <>
      <PageHeader
        title={c.nameAr}
        subtitle={`${c.number} · ${t(`cs.customer.kind.${c.kind}`)}`}
        actions={meta.data?.can.createConversation ? <Button onClick={() => setTalking(true)}>{t('cs.inbox.new')}</Button> : undefined}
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
          </Card>
          <Card title={t('cs.customer.contacts')}>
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
        </div>
        <Card title={t('cs.customer.conversations')} className="lg:col-span-2">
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
      {talking && <NewConversationDialog onClose={() => setTalking(false)} customer={c} />}
    </>
  );
}
