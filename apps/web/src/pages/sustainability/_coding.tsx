import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { SusIssuedReportKind, SusIssuedReportState } from '@eayni/shared';
import { api, post } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, Dialog, Field, FormActions, Textarea } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';

/**
 * Sustainability's documents in the coding policy [POL-ADM-001; DECISIONS §47 «NUM2: التنمية المستدامة والشراكات»]: the
 * official code first once the system issued it, the record's own number under it as the internal reference; before the
 * final approval only the internal reference, marked as such. And the «إصدار نهائي» panel of the computed reports.
 */
export function DocNumber({
  code,
  number,
  pending,
}: {
  code?: string | null;
  number: string;
  /**
   * What to say while there is no code: «مرجع داخلي — مسودة», «بلا رمز رسمي حتى الاعتماد», or nothing (a document
   * approved before the policy keeps no code — DECISIONS §47 NUM2).
   */
  pending: 'draft' | 'approval' | 'none';
}) {
  const { t } = useTranslation();
  if (code)
    return (
      <span className="inline-flex min-w-0 flex-col">
        <span dir="ltr" className="tabular break-all font-medium text-slate-800">
          {code}
        </span>
        <span className="tabular text-xs text-slate-500">{t('sus.coding.internalRef', { number })}</span>
      </span>
    );
  return (
    <span className="inline-flex min-w-0 flex-col">
      <span className="tabular text-xs text-slate-500">{number}</span>
      {pending !== 'none' && (
        <span className="text-xs text-amber-700">
          {t(pending === 'draft' ? 'sus.coding.draftRef' : 'sus.coding.pendingApproval')}
        </span>
      )}
    </span>
  );
}

/** An issued copy as the API lists it (`issuedReads.ts`). */
export interface IssuedMeta {
  _id: string;
  kind: SusIssuedReportKind;
  kindAr: string;
  period: string;
  version: number;
  code: string;
  state: SusIssuedReportState;
  stateAr: string;
  issuedAt: string;
  issuedByName: string;
  amendsCode: string | null;
  amendmentReason: string;
  supersededByCode: string | null;
  cancelReason: string;
  cancelledAt: string | null;
  cancelledByName: string;
}
export interface IssuedPanelData {
  issued: { current: IssuedMeta | null; history: IssuedMeta[] };
  canIssue: boolean;
  issuable: boolean;
}
const TONE: Record<SusIssuedReportState, 'green' | 'slate' | 'red'> = {
  issued: 'green',
  superseded: 'slate',
  cancelled: 'red',
};

/** Download a file the API names (an issued copy's Excel). */
async function download(path: string, name: string) {
  const res = await api<Response>(path, { raw: true });
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
/** Open an issued copy's printable page (the browser prints it to PDF). */
async function openPrint(path: string) {
  const res = await api<Response>(path, { raw: true });
  const url = URL.createObjectURL(new Blob([await res.blob()], { type: 'text/html' }));
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * «الإصدار النهائي» of a monthly or annual report: the period's issued copy with its official code, the earlier ones, and
 * the manager's actions — «إصدار نهائي» (a finished period), «إصدار معدّل» (a reason), «إلغاء الإصدار» (a reason). The
 * live report has no code; the reader switches to the issued copy, whose figures never change.
 */
export function IssuedReportPanel({
  kind,
  period,
  data,
  viewing,
  onView,
  canExport,
}: {
  kind: SusIssuedReportKind;
  period: string;
  data: IssuedPanelData;
  /** The issued copy on screen, or null for the live figures. */
  viewing: string | null;
  onView: (id: string | null) => void;
  canExport: boolean;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const { formatDateTime } = usePrefs();
  const [dialog, setDialog] = useState<'issue' | 'cancel' | null>(null);
  const current = data.issued.current;
  const shown = data.issued.history.find((h) => h._id === viewing) ?? null;
  // What the export buttons export: the copy on screen, else the live one, else the latest (a cancelled one still exports).
  const target = shown ?? current ?? data.issued.history[0] ?? null;
  const print = useMutation({
    mutationFn: (h: IssuedMeta) => openPrint(`/sustainability/reports/issued/${h._id}/print`),
    onError: (err) => toast(errorMessage(err), 'error'),
  });
  const excel = useMutation({
    mutationFn: (h: IssuedMeta) => download(`/sustainability/reports/issued/${h._id}/xlsx`, `${h.code}.xlsx`),
    onError: (err) => toast(errorMessage(err), 'error'),
  });
  return (
    <Card title={t('sus.coding.issuedTitle')}>
      <div className="space-y-3 text-sm">
        {current ? (
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs text-slate-500">{t('sus.coding.officialCode')}</div>
              <div dir="ltr" className="tabular break-all text-base font-semibold text-slate-900">
                {current.code}
              </div>
              <div className="text-xs text-slate-500">
                {t('sus.coding.issuedOn', {
                  at: formatDateTime(current.issuedAt),
                  name: current.issuedByName,
                })}
                {current.version > 1 && ` · ${t('sus.coding.version', { n: current.version })}`}
              </div>
              {current.amendsCode && (
                <div className="text-xs text-slate-600">
                  {t('sus.coding.amends', { code: current.amendsCode, reason: current.amendmentReason })}
                </div>
              )}
            </div>
            <Badge tone="green">{current.stateAr}</Badge>
          </div>
        ) : (
          <Alert kind="warning">
            {t(data.issued.history.length ? 'sus.coding.onlyCancelled' : 'sus.coding.notIssued')}
          </Alert>
        )}
        {/* The live figures under an issued copy's code: say they are a fresh computation, not that copy. */}
        {!viewing && current && (
          <Alert kind="warning">{t('sus.coding.viewingLive', { code: current.code })}</Alert>
        )}
        <div className="flex flex-wrap gap-2">
          {viewing ? (
            <Button variant="secondary" onClick={() => onView(null)}>
              {t('sus.coding.viewLive')}
            </Button>
          ) : (
            current && (
              <Button variant="secondary" onClick={() => onView(current._id)}>
                {t('sus.coding.viewIssued')}
              </Button>
            )
          )}
          {target && kind === 'annual' && (
            <Button variant="secondary" onClick={() => print.mutate(target)} loading={print.isPending}>
              {t('sus.coding.printOf', { code: target.code })}
            </Button>
          )}
          {target && canExport && (
            <Button variant="secondary" onClick={() => excel.mutate(target)} loading={excel.isPending}>
              {t('sus.coding.excelOf', { code: target.code })}
            </Button>
          )}
          {data.canIssue && data.issuable && (
            <Button onClick={() => setDialog('issue')}>
              {t(current ? 'sus.coding.reissue' : 'sus.coding.issue')}
            </Button>
          )}
          {data.canIssue && current && (
            <Button variant="secondary" onClick={() => setDialog('cancel')}>
              {t('sus.coding.cancel')}
            </Button>
          )}
        </div>
        {data.canIssue && !data.issuable && (
          <p className="text-xs text-slate-500">{t('sus.coding.periodOpen')}</p>
        )}
        {shown && (
          <Alert kind="info">
            {t('sus.coding.viewing', { code: shown.code })}
            {shown.state !== 'issued' && ` — ${shown.stateAr}`}
          </Alert>
        )}
        {data.issued.history.length > 0 && (
          <div>
            <div className="mb-1 text-xs font-medium text-slate-600">{t('sus.coding.history')}</div>
            <ul className="space-y-1 text-xs">
              {data.issued.history.map((h) => (
                <li
                  key={h._id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded bg-slate-50 p-2"
                >
                  <span className="min-w-0">
                    <button
                      type="button"
                      dir="ltr"
                      className="tabular font-medium text-brand-700 hover:underline max-md:inline-flex max-md:min-h-11 max-md:items-center"
                      onClick={() => onView(h._id)}
                    >
                      {h.code}
                    </button>
                    <span className="text-slate-500">{` · ${formatDateTime(h.issuedAt)} — ${h.issuedByName}`}</span>
                    {h.supersededByCode && (
                      <span className="block text-slate-500">
                        {t('sus.coding.supersededBy', { code: h.supersededByCode })}
                      </span>
                    )}
                    {h.state === 'cancelled' && (
                      <span className="block text-red-700">
                        {t('sus.coding.cancelledWhy', { reason: h.cancelReason })}
                      </span>
                    )}
                  </span>
                  <Badge tone={TONE[h.state]}>{h.stateAr}</Badge>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      {dialog && (
        <IssueDialog
          kind={kind}
          period={period}
          mode={dialog}
          current={current}
          onClose={() => setDialog(null)}
          onDone={(id) => {
            setDialog(null);
            onView(id);
          }}
        />
      )}
    </Card>
  );
}

function IssueDialog({
  kind,
  period,
  mode,
  current,
  onClose,
  onDone,
}: {
  kind: SusIssuedReportKind;
  period: string;
  mode: 'issue' | 'cancel';
  current: IssuedMeta | null;
  onClose: () => void;
  onDone: (id: string | null) => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const needsReason = mode === 'cancel' || !!current;
  const run = useMutation({
    mutationFn: () =>
      mode === 'cancel' && current
        ? post<IssuedMeta>(`/sustainability/reports/issued/${current._id}/cancel`, { reason: reason.trim() })
        : post<IssuedMeta>('/sustainability/reports/issued', {
            kind,
            period,
            ...(reason.trim() ? { reason: reason.trim() } : {}),
          }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['sus'] });
      toast(t(mode === 'cancel' ? 'sus.coding.cancelled' : 'sus.coding.done', { code: r.code }));
      onDone(mode === 'cancel' ? null : r._id);
    },
    onError: (err) => {
      setErrors(fieldErrorsFrom(err));
      toast(errorMessage(err), 'error');
    },
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title={`${t(mode === 'cancel' ? 'sus.coding.cancel' : current ? 'sus.coding.reissue' : 'sus.coding.issue')} — ${period}`}
    >
      <div className="space-y-3">
        <Alert kind={mode === 'cancel' ? 'warning' : 'info'}>
          {mode === 'cancel'
            ? t('sus.coding.cancelHint')
            : current
              ? t('sus.coding.reissueHint', { code: current.code })
              : t('sus.coding.issueConfirm', { period })}
        </Alert>
        {needsReason && (
          <Field label={t('sus.coding.reason')} required error={errors.reason}>
            <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button
            onClick={() => run.mutate()}
            loading={run.isPending}
            disabled={needsReason && !reason.trim()}
          >
            {t(mode === 'cancel' ? 'sus.coding.cancel' : current ? 'sus.coding.reissue' : 'sus.coding.issue')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}
