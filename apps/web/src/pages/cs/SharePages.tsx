import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CS_SHARE_ACTIONS, CS_SHARE_ACTION_AR, CS_SHARE_LEVELS } from '@eayni/shared';
import { get, put } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, FormActions, EmptyState, PageHeader, QueryError, Select, Spinner, Table, Td, activeFilterCount } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { query } from './_data';
import { FilterBar } from '@/shared/ui/FilterBar';
import { TAP } from './_ui';

/**
 * «تسجيل عمليات الاطلاع والتنزيل والإرسال» [CS §6.6] — the append-only share log, and the policy that decides who sees
 * and sends each kind of data (changed by the executive or the system admin only — DECISIONS §27 Q3).
 */
interface LogRow {
  _id: string;
  at: string;
  action: (typeof CS_SHARE_ACTIONS)[number];
  dataKindAr: string;
  recordNumber: string;
  channelAr: string;
  recipient: string;
  customerId: string;
  customerName: string;
  customerNumber: string;
  byName: string;
  /** A send's accompanying message, or the marker of a print of the customer file (DECISIONS §52 rule 9). */
  note: string;
}
export function ShareLogPage() {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const [sp, setSp] = useSearchParams();
  const f = { customerId: sp.get('customerId') ?? '', action: sp.get('action') ?? '', mine: sp.get('mine') ?? '', limit: 100 };
  const q = useQuery({ queryKey: ['cs', 'share-log', f], queryFn: () => get<{ items: LogRow[]; total: number }>(`/cs/share-log${query(f)}`) });
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(sp);
    if (v) next.set(k, v);
    else next.delete(k);
    setSp(next, { replace: true });
  };
  return (
    <>
      <PageHeader title={t('cs.share.logTitle')} subtitle={t('cs.share.logSubtitle')} actions={<Link to="/cs/share-policy" className={`text-sm text-brand-700 hover:underline ${TAP}`}>{t('cs.share.policyTitle')}</Link>} />
      <FilterBar
        className="mb-3 flex flex-wrap gap-2"
        active={activeFilterCount(sp)}
        onClear={() => setSp({}, { replace: true })}
      >
        <Select value={f.action} onChange={(e) => set('action', e.target.value)} aria-label={t('cs.share.action')}>
          <option value="">{t('cs.share.allActions')}</option>
          {CS_SHARE_ACTIONS.map((a) => (
            <option key={a} value={a}>
              {CS_SHARE_ACTION_AR[a]}
            </option>
          ))}
        </Select>
        <Button variant={f.mine ? 'primary' : 'secondary'} aria-pressed={!!f.mine} onClick={() => set('mine', f.mine ? '' : 'true')}>
          {t('cs.share.mineOnly')}
        </Button>
        {f.customerId && (
          <Button variant="ghost" className="max-md:hidden" onClick={() => set('customerId', '')}>
            {t('cs.inbox.clearFilters')}
          </Button>
        )}
      </FilterBar>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t('cs.share.logEmpty')} />
      ) : (
        // A phone card: when, what was done, to whose file and to whom [DECISIONS §46 M4].
        <Table primary={[0, 1, 3, 5]} head={[t('cs.share.at'), t('cs.share.action'), t('cs.share.kind'), t('cs.conv.customer'), t('cs.conv.channel'), t('cs.share.recipient'), t('cs.share.by')]}>
          {q.data.items.map((r) => (
            <tr key={r._id}>
              <Td className="tabular">{formatDateTime(r.at)}</Td>
              <Td>
                <Badge tone={r.action === 'send' ? 'brand' : r.action === 'download' ? 'amber' : 'slate'}>{CS_SHARE_ACTION_AR[r.action]}</Badge>
              </Td>
              <Td>
                {r.dataKindAr}
                {r.recordNumber && <div className="text-xs text-slate-500 tabular">{r.recordNumber}</div>}
                {r.note && <div className="line-clamp-2 text-xs text-slate-500">{r.note}</div>}
              </Td>
              <Td>
                <Link to={`/cs/customers/${r.customerId}`} className="text-brand-700 hover:underline">
                  {r.customerName}
                </Link>
              </Td>
              <Td>{r.channelAr || '—'}</Td>
              <Td className="tabular" dir="ltr">
                {r.recipient || '—'}
              </Td>
              <Td>{r.byName}</Td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}

interface PolicyRow {
  kind: string;
  labelAr: string;
  view: (typeof CS_SHARE_LEVELS)[number];
  send: (typeof CS_SHARE_LEVELS)[number];
  sendable: boolean;
}
export function SharePolicyPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['cs', 'share-policy'], queryFn: () => get<{ items: PolicyRow[]; canEdit: boolean }>('/cs/share-policy') });
  const [draft, setDraft] = useState<Record<string, { view: string; send: string }>>();
  const rows = q.data?.items ?? [];
  const value = draft ?? Object.fromEntries(rows.map((r) => [r.kind, { view: r.view, send: r.send }]));
  const m = useMutation({
    mutationFn: () => put('/cs/share-policy', { value }),
    onSuccess: () => {
      toast(t('cs.settings.saved'));
      setDraft(undefined);
      void qc.invalidateQueries({ queryKey: ['cs'] });
    },
  });
  const level = (v: string) => t(`cs.share.level.${v}`);
  return (
    <>
      <PageHeader title={t('cs.share.policyTitle')} subtitle={t('cs.share.policySubtitle')} />
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : (
        <Card>
          {!q.data.canEdit && <Alert kind="info">{t('cs.share.policyReadOnly')}</Alert>}
          <Table head={[t('cs.share.kind'), t('cs.share.whoViews'), t('cs.share.whoSends')]}>
            {rows.map((r) => (
              <tr key={r.kind}>
                <Td>{r.labelAr}</Td>
                <Td>
                  {q.data.canEdit ? (
                    <Select value={value[r.kind].view} onChange={(e) => setDraft({ ...value, [r.kind]: { ...value[r.kind], view: e.target.value } })} aria-label={t('cs.share.whoViews')}>
                      {CS_SHARE_LEVELS.map((l) => (
                        <option key={l} value={l}>
                          {level(l)}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    level(r.view)
                  )}
                </Td>
                <Td>
                  {q.data.canEdit && r.sendable ? (
                    <Select value={value[r.kind].send} onChange={(e) => setDraft({ ...value, [r.kind]: { ...value[r.kind], send: e.target.value } })} aria-label={t('cs.share.whoSends')}>
                      {CS_SHARE_LEVELS.map((l) => (
                        <option key={l} value={l}>
                          {level(l)}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    level(r.send)
                  )}
                </Td>
              </tr>
            ))}
          </Table>
          <p className="mt-3 text-xs text-slate-500">{t('cs.share.neverShared')}</p>
          {m.isError && (
            <div className="mt-2">
              <Alert kind="error">{errorMessage(m.error)}</Alert>
            </div>
          )}
          {q.data.canEdit && (
            <FormActions className="mt-3">
              <Button loading={m.isPending} disabled={!draft} onClick={() => m.mutate()}>
                {t('actions.save')}
              </Button>
            </FormActions>
          )}
        </Card>
      )}
    </>
  );
}
