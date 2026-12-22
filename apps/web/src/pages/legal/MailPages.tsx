import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get } from '@/lib/api';
import { Alert, Badge, Button, Card, Dialog, EmptyState, PageHeader, QueryError, Spinner, Td } from '@/shared/ui';
import { TAP_BUTTON } from '../_phone';
import { Row } from '../procurement/_ui';
import { useLegalMeta, type LegalFile } from './_data';
import { DeliveryBadge, FileList, LegalNumber, LegalTable, Ltr, VersionTag, When, WithNumbers } from './_ui';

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
  const meta = useLegalMeta();
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['legal', 'outbox'], queryFn: () => get<{ devMail: boolean; representativeSet: boolean; items: OutboxRow[] }>('/legal/outbox'), enabled: !!meta.data?.officer });
  const msg = useQuery({ queryKey: ['legal', 'outbox', open], queryFn: () => get<OutboxMessage>(`/legal/outbox/${open}`), enabled: !!open });
  if (meta.isLoading) return <Spinner />;
  if (meta.isError) return <QueryError error={meta.error} onRetry={() => meta.refetch()} />;
  if (!meta.data!.officer) return <EmptyState title={meta.data!.noPlaceAr ?? t('legal.outbox.noReach')} />;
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
          <LegalTable head={[t('legal.fields.number'), t('legal.outbox.kind'), t('legal.outbox.to'), t('legal.outbox.delivery'), t('legal.outbox.at'), '']} primary={[0, 1, 3]}>
            {q.data.items.map((m) => (
              <tr key={m._id} className="hover:bg-slate-50">
                <Td>
                  <LegalNumber value={m.number} to={`/legal/requests/${m.requestId}`} />
                </Td>
                <Td>
                  {m.kindAr}{' '}
                  <span className="text-xs text-slate-500">
                    <VersionTag n={m.version} />
                  </span>
                </Td>
                <Td>{m.to.length ? <Ltr className="text-xs">{m.to.join(', ')}</Ltr> : '—'}</Td>
                <Td>
                  <span className="flex flex-wrap gap-1">
                    <DeliveryBadge delivery={m.delivery} label={m.deliveryAr} />
                    {m.devOutbox && <Badge tone="slate">{t('legal.outbox.devOutbox')}</Badge>}
                  </span>
                </Td>
                <Td>
                  <When at={m.at} />
                </Td>
                <Td>
                  <Button variant="ghost" className={`min-h-9 px-3 py-1 ${TAP_BUTTON}`} onClick={() => setOpen(m._id)}>
                    {t('legal.outbox.view')}
                  </Button>
                </Td>
              </tr>
            ))}
          </LegalTable>
        )}
      </div>
      <Dialog open={!!open} onClose={() => setOpen(null)} title={t('legal.outbox.message')}>
        {msg.isLoading || !msg.data ? (
          <Spinner />
        ) : (
          <div className="space-y-2">
            <Row label={t('legal.outbox.from')}>{msg.data.from ? <Ltr>{msg.data.from}</Ltr> : t('legal.outbox.noMailbox')}</Row>
            <Row label={t('legal.outbox.to')}>{msg.data.to.length ? <Ltr>{msg.data.to.join(', ')}</Ltr> : '—'}</Row>
            <Row label={t('legal.outbox.at')}>
              <When at={msg.data.at} />
            </Row>
            <Row label={t('legal.outbox.subject')}>
              <WithNumbers text={msg.data.subject} />
            </Row>
            <Row label={t('legal.outbox.delivery')}>
              <DeliveryBadge delivery={msg.data.delivery} label={msg.data.deliveryAr} />
            </Row>
            {msg.data.error && <Alert kind="error">{msg.data.error}</Alert>}
            <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-3 text-sm text-slate-800">
              <WithNumbers text={msg.data.bodyText} />
            </pre>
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
