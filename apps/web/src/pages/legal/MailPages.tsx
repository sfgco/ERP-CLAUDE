import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get } from '@/lib/api';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, Dialog, EmptyState, PageHeader, QueryError, Spinner, Table, Td } from '@/shared/ui';
import { Row } from '../procurement/_ui';
import { useLegalMeta, type LegalFile } from './_data';
import { DeliveryBadge, FileList } from './_ui';

interface OutboxRow {
  _id: string;
  requestId: string;
  number: string;
  version: number;
  kind: string;
  kindAr: string;
  to: string[];
  from: string;
  subject: string;
  delivery: string;
  deliveryAr: string;
  provider: string | null;
  devOutbox: boolean;
  attachmentCount: number;
  byNameAr: string;
  at: string;
}
interface OutboxMessage extends Omit<OutboxRow, 'kind' | 'devOutbox' | 'attachmentCount'> {
  bodyText: string;
  attachments: LegalFile[];
  error: string | null;
}

/**
 * «البريد الصادر» [LEG §1.1; DECISIONS §33 c, Q26]: every mail to the representative with its delivery. Until the
 * cooperative's email system is connected, mails outside production land in the dev outbox shown here.
 */
export function LegalOutboxPage() {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const meta = useLegalMeta();
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['legal', 'outbox'], queryFn: () => get<{ devMail: boolean; representativeSet: boolean; items: OutboxRow[] }>('/legal/outbox'), enabled: !!meta.data?.officer });
  const msg = useQuery({ queryKey: ['legal', 'outbox', open], queryFn: () => get<OutboxMessage>(`/legal/outbox/${open}`), enabled: !!open });
  if (meta.isLoading) return <Spinner />;
  if (meta.isError) return <QueryError error={meta.error} onRetry={() => meta.refetch()} />;
  if (!meta.data!.officer) return <EmptyState title={t('legal.outbox.noReach')} />;
  return (
    <>
      <PageHeader title={t('legal.outbox.title')} subtitle={t('legal.outbox.subtitle')} />
      {q.data && q.data.devMail && <Alert kind="info">{t('legal.outbox.devMail')}</Alert>}
      {q.data && !q.data.representativeSet && (
        <Alert kind="warning">
          {t('legal.outbox.noRepresentative')}{' '}
          <Link to="/legal/settings" className="font-medium underline">
            {t('legal.outbox.openSettings')}
          </Link>
        </Alert>
      )}
      <div className="mt-3">
        {q.isError ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : q.isLoading || !q.data ? (
          <Spinner />
        ) : !q.data.items.length ? (
          <EmptyState title={t('legal.outbox.empty')} />
        ) : (
          <Table head={[t('legal.fields.number'), t('legal.outbox.kind'), t('legal.outbox.to'), t('legal.outbox.delivery'), t('legal.outbox.at'), '']}>
            {q.data.items.map((m) => (
              <tr key={m._id} className="hover:bg-slate-50">
                <Td>
                  <Link to={`/legal/requests/${m.requestId}`} className="font-mono text-brand-700 hover:underline" dir="ltr">
                    {m.number}
                  </Link>
                </Td>
                <Td>
                  {m.kindAr} <span className="text-xs text-slate-500">{t('legal.fields.versionN', { n: m.version })}</span>
                </Td>
                <Td>
                  <span dir="ltr" className="text-xs">
                    {m.to.join(', ') || '—'}
                  </span>
                </Td>
                <Td>
                  <span className="flex flex-wrap gap-1">
                    <DeliveryBadge delivery={m.delivery} label={m.deliveryAr} />
                    {m.devOutbox && <Badge tone="slate">{t('legal.outbox.devOutbox')}</Badge>}
                  </span>
                </Td>
                <Td>{formatDateTime(m.at)}</Td>
                <Td>
                  <Button variant="ghost" className="min-h-9 px-3 py-1" onClick={() => setOpen(m._id)}>
                    {t('legal.outbox.view')}
                  </Button>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </div>
      <Dialog open={!!open} onClose={() => setOpen(null)} title={t('legal.outbox.message')}>
        {msg.isLoading || !msg.data ? (
          <Spinner />
        ) : (
          <div className="space-y-2">
            <Row label={t('legal.outbox.from')}>
              <span dir="ltr">{msg.data.from || t('legal.outbox.noMailbox')}</span>
            </Row>
            <Row label={t('legal.outbox.to')}>
              <span dir="ltr">{msg.data.to.join(', ') || '—'}</span>
            </Row>
            <Row label={t('legal.outbox.subject')}>{msg.data.subject}</Row>
            <Row label={t('legal.outbox.delivery')}>
              <DeliveryBadge delivery={msg.data.delivery} label={msg.data.deliveryAr} />
            </Row>
            {msg.data.error && <Alert kind="error">{msg.data.error}</Alert>}
            <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm text-slate-800">{msg.data.bodyText}</pre>
            <FileList files={msg.data.attachments} />
          </div>
        )}
      </Dialog>
      <Card className="mt-4">
        <p className="text-sm text-slate-600">{t('legal.outbox.providerNote')}</p>
      </Card>
    </>
  );
}
