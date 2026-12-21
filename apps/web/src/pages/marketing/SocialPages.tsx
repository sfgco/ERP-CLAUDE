import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { del, get, post } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { isoToLocalInput, localInputToIso } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { Alert, Button, cx, Dialog, Field, FormActions, Input, PageHeader, Select, Spinner } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import type { ContentItem } from './_data';
import { TAP_ROW } from './_ui';

/**
 * Marketing M4 screens: linking a platform account by OAuth — never a password [MKT §7.1, §15.11] — and scheduling
 * approved material [MKT-06]. Tokens stay on the server; the browser only ever sees the state of the link.
 */
interface Provider {
  code: string;
  nameAr: string;
  platforms: string[];
  configured: boolean;
  sandbox: boolean;
}
export interface AccountConnection {
  state: 'none' | 'connected' | 'expired';
  provider?: string | null;
  providerName?: string | null;
  connectedAt?: string | null;
  lastSyncAt?: string | null;
}

/** «ربط الحسابات بطريقة آمنة»: connect, disconnect and read figures now — for whoever may edit the project's accounts. */
export function ConnectionControls({ projectId, account }: { projectId: string; account: { _id: string; platform: string; connection: AccountConnection } }) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const toast = useToast();
  const qc = useQueryClient();
  const [choosing, setChoosing] = useState(false);
  const [provider, setProvider] = useState('');
  const providers = useQuery({ queryKey: ['mkt', 'providers', projectId], queryFn: () => get<{ items: Provider[]; note: string }>(`/marketing/projects/${projectId}/providers`), enabled: choosing });
  const usable = (providers.data?.items ?? []).filter((p) => p.platforms.includes('*') || p.platforms.includes(account.platform));
  const done = { onSuccess: () => qc.invalidateQueries({ queryKey: ['mkt'] }), onError: (e: unknown) => toast(errorMessage(e), 'error') };
  const start = useMutation({
    mutationFn: () => post<{ authUrl: string }>(`/marketing/projects/${projectId}/accounts/${account._id}/connect`, { provider: provider || usable[0]?.code }),
    // The platform's own page asks for the permission; it sends the manager back to the callback route below.
    onSuccess: (r) => window.location.assign(r.authUrl),
    onError: done.onError,
  });
  const disconnect = useMutation({ mutationFn: () => post(`/marketing/projects/${projectId}/accounts/${account._id}/disconnect`), ...done });
  const sync = useMutation({
    mutationFn: () => post<{ rows: number }>(`/marketing/projects/${projectId}/accounts/${account._id}/sync`),
    onSuccess: (r) => {
      done.onSuccess();
      toast(t('mkt.social.synced', { count: r.rows }));
    },
    onError: done.onError,
  });
  const connected = account.connection.state === 'connected';
  return (
    <div className="mt-2 border-t border-slate-100 pt-2 text-xs text-slate-600">
      {connected && (
        <p className="tabular">
          {t('mkt.social.connectedVia', { provider: account.connection.providerName ?? account.connection.provider ?? '' })}
          {account.connection.lastSyncAt && ` — ${t('mkt.social.lastSync')} ${formatDateTime(account.connection.lastSyncAt)}`}
        </p>
      )}
      <div className="mt-1 flex flex-wrap gap-1">
        {connected ? (
          <>
            <Button variant="ghost" className="min-h-9 px-2 py-1 max-md:min-h-11" onClick={() => sync.mutate()} loading={sync.isPending}>
              {t('mkt.social.syncNow')}
            </Button>
            <Button variant="ghost" className="min-h-9 px-2 py-1 text-red-700 max-md:min-h-11" onClick={() => window.confirm(t('mkt.social.disconnectConfirm')) && disconnect.mutate()}>
              {t('mkt.social.disconnect')}
            </Button>
          </>
        ) : (
          <Button variant="ghost" className="min-h-9 px-2 py-1 max-md:min-h-11" onClick={() => setChoosing(true)}>
            {t('mkt.social.connect')}
          </Button>
        )}
      </div>
      <Dialog open={choosing} onClose={() => setChoosing(false)} title={t('mkt.social.connect')}>
        <div className="space-y-3 text-sm">
          <Alert kind="info">{t('mkt.social.connectNote')}</Alert>
          {providers.isLoading ? (
            <Spinner />
          ) : !usable.length ? (
            <p className="text-slate-600">{t('mkt.social.noProvider')}</p>
          ) : (
            <Field label={t('mkt.social.provider')}>
              <Select value={provider || usable[0].code} onChange={(e) => setProvider(e.target.value)}>
                {usable.map((p) => (
                  <option key={p.code} value={p.code} disabled={!p.configured}>
                    {p.configured ? p.nameAr : `${p.nameAr} — ${t('mkt.social.notConfigured')}`}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {providers.data && <p className="text-xs text-slate-500">{providers.data.note}</p>}
          <FormActions>
            <Button variant="secondary" onClick={() => setChoosing(false)}>
              {t('actions.cancel')}
            </Button>
            <Button onClick={() => start.mutate()} loading={start.isPending} disabled={!usable.some((p) => p.configured)}>
              {t('mkt.social.continue')}
            </Button>
          </FormActions>
        </div>
      </Dialog>
    </div>
  );
}

/** Where the platform sends the manager back: the code is exchanged on the server and never kept in the browser. */
export function OAuthCallbackPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [error, setError] = useState<string>();
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    const state = params.get('state');
    const code = params.get('code');
    if (!state || !code) {
      setError(t('mkt.social.callbackMissing'));
      return;
    }
    post<{ projectId: string }>('/marketing/connections/complete', { state, code })
      .then((r) => {
        qc.invalidateQueries({ queryKey: ['mkt'] });
        nav(`/marketing/projects/${r.projectId}?tab=accounts`, { replace: true });
      })
      .catch((e) => setError(errorMessage(e)));
  }, [params, nav, qc, t]);
  return (
    <>
      <PageHeader title={t('mkt.social.connect')} />
      {error ? <Alert kind="error">{error}</Alert> : <Spinner />}
    </>
  );
}

/** «جدولة ونشر المحتوى» [MKT-06]: a publish time for approved material; automatic when the project's account is linked. */
export function ScheduleDialog({ item, onClose }: { item: ContentItem; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [at, setAt] = useState(isoToLocalInput(item.scheduledAt ?? new Date(Date.now() + 3_600_000)));
  const [auto, setAuto] = useState(!!item.publishAuto);
  const done = {
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mkt'] });
      toast(t('mkt.common.saved'));
      onClose();
    },
    onError: (e: unknown) => toast(errorMessage(e), 'error'),
  };
  const save = useMutation({ mutationFn: () => post(`/marketing/content/${item._id}/schedule`, { scheduledAt: localInputToIso(at), auto }), ...done });
  const cancel = useMutation({ mutationFn: () => del(`/marketing/content/${item._id}/schedule`), ...done });
  return (
    <Dialog open onClose={onClose} title={t('mkt.social.schedule')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <p className="text-sm text-slate-700">
          {item.title} — {item.platform}
        </p>
        <Field label={t('mkt.social.scheduledAt')}>
          <Input type="datetime-local" dir="ltr" value={at} onChange={(e) => setAt(e.target.value)} required />
        </Field>
        <label className={cx('flex items-start gap-2 text-sm text-slate-700', TAP_ROW)}>
          <input type="checkbox" className="mt-1 size-4" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
          <span>
            {t('mkt.social.auto')}
            <span className="block text-xs text-slate-500">{t('mkt.social.autoHint')}</span>
          </span>
        </label>
        <div className="flex justify-between gap-2">
          {item.scheduledAt ? (
            <Button type="button" variant="ghost" className="text-red-700" onClick={() => cancel.mutate()} loading={cancel.isPending}>
              {t('mkt.social.unschedule')}
            </Button>
          ) : (
            <span />
          )}
          <span className="flex gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              {t('actions.cancel')}
            </Button>
            <Button type="submit" loading={save.isPending}>
              {t('actions.save')}
            </Button>
          </span>
        </div>
      </form>
    </Dialog>
  );
}
