import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get, post } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import { downloadAttachment } from '@/shared/files/FileUploader';
import { Alert, Badge, Button, Card, Dialog, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Spinner, Table, Td, Textarea } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { REVENUE_TONE, kg, sar, type CertificateCard, type RevenueCard } from './_data';
import { SusTabs } from './_ui';
import { DocNumber } from './_coding';
import { SalesPeriodControl, periodLabel, periodQuery, useSalesPeriod } from '@/pages/sales/management/period';

/**
 * الشهادات والإيرادات [SUS §5.6, §6.2]. Certificates: finished initiatives whose weight meets the approved condition
 * (empty until the owner sets it — then each certificate is the manager's decision). Revenue: read-only here; Finance
 * enters and approves it on its own screen (golden rule 5).
 */
interface Certificates {
  criterionKg: number | null;
  candidates: { initiativeId: string; number: string; nameAr: string; entityName: string; receivedKg: number; completedAt: string | null; meets: boolean | null }[];
  issued: CertificateCard[];
  can: { issue: boolean };
}

export function CertificatesPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const { formatDate } = usePrefs();
  const q = useQuery({ queryKey: ['sus', 'certificates'], queryFn: () => get<Certificates>('/sustainability/certificates') });
  const [sending, setSending] = useState<CertificateCard | null>(null);
  const issue = useMutation({
    mutationFn: (initiativeId: string) => post<CertificateCard>('/sustainability/certificates', { initiativeId }),
    onSuccess: (c) => {
      qc.invalidateQueries({ queryKey: ['sus'] });
      toast(t('sus.cert.issued', { number: c.code ?? c.number }));
    },
    onError: (err) => toast(errorMessage(err), 'error'),
  });
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  const d = q.data;
  return (
    <>
      <PageHeader title={t('sus.cert.title')} subtitle={t('sus.cert.subtitle')} />
      <SusTabs group="outcomes" />
      <Alert kind={d.criterionKg === null ? 'warning' : 'info'}>{d.criterionKg === null ? t('sus.cert.noCriterion') : t('sus.cert.criterion', { kg: d.criterionKg })}</Alert>
      <div className="mt-4 space-y-4">
        <Card title={t('sus.cert.candidates')}>
          {!d.candidates.length ? (
            <EmptyState title={t('sus.cert.noCandidates')} />
          ) : (
            <Table head={[t('sus.initiative.name'), t('sus.initiative.entity'), t('sus.requests.received'), t('sus.cert.condition'), '']}>
              {d.candidates.map((c) => (
                <tr key={c.initiativeId}>
                  <Td>
                    <Link className="font-medium text-brand-700 hover:underline" to={`/sustainability/initiatives/${c.initiativeId}`}>{`${c.number} — ${c.nameAr}`}</Link>
                  </Td>
                  <Td>{c.entityName}</Td>
                  <Td className="tabular">{kg(c.receivedKg)}</Td>
                  <Td>{c.meets === null ? <Badge tone="slate">{t('sus.cert.meets.unset')}</Badge> : c.meets ? <Badge tone="green">{t('sus.cert.meets.yes')}</Badge> : <Badge tone="red">{t('sus.cert.meets.no')}</Badge>}</Td>
                  <Td>
                    {d.can.issue && c.meets !== false && (
                      <Button variant="secondary" loading={issue.isPending && issue.variables === c.initiativeId} onClick={() => window.confirm(t('sus.cert.confirm', { name: c.entityName })) && issue.mutate(c.initiativeId)}>
                        {t('sus.cert.issue')}
                      </Button>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
        <Card title={t('sus.cert.register')}>
          {!d.issued.length ? (
            <EmptyState title={t('sus.cert.none')} />
          ) : (
            // A phone card: the number, the issue, the entity and the weight (DECISIONS §46 M6).
            <Table primary={[0, 1, 2, 4]} head={[t('sus.cert.number'), t('sus.cert.issuedAt'), t('sus.initiative.entity'), t('sus.initiative.name'), t('sus.cert.weight'), t('sus.cert.sent'), '']}>
              {d.issued.map((c) => (
                <tr key={c._id}>
                  <Td>
                    {/* POL-ADM-001 [DECISIONS §47 NUM2]: the official code printed on it, the record's number under it. */}
                    <button type="button" className="text-start text-brand-700 hover:underline max-md:min-h-11" onClick={() => downloadAttachment(c.attachmentId)}>
                      <DocNumber code={c.code} number={c.number} pending="none" />
                    </button>
                  </Td>
                  <Td className="tabular">{`${formatDate(c.issuedAt)} — ${c.issuedByName}`}</Td>
                  <Td>{c.entityName}</Td>
                  <Td>
                    <Link className="text-brand-700 hover:underline" to={`/sustainability/initiatives/${c.initiativeId}`}>{`${c.initiativeNumber} — ${c.initiativeName}`}</Link>
                  </Td>
                  <Td className="tabular">{kg(c.weightKg)}</Td>
                  <Td className="text-xs">{c.sendLog.length ? c.sendLog.map((s) => `${s.to} (${formatDate(s.at)})`).join(t('common.listSeparator')) : '—'}</Td>
                  <Td>
                    {d.can.issue && (
                      <Button variant="secondary" onClick={() => setSending(c)}>
                        {t('sus.cert.logSend')}
                      </Button>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </div>
      {sending && <SendDialog cert={sending} onClose={() => setSending(null)} />}
    </>
  );
}

function SendDialog({ cert, onClose }: { cert: CertificateCard; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [f, setF] = useState({ to: '', note: '' });
  const save = useMutation({
    mutationFn: () => post(`/sustainability/certificates/${cert._id}/sends`, { to: f.to.trim(), ...(f.note.trim() ? { note: f.note.trim() } : {}) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sus'] });
      toast(t('sus.common.saved'));
      onClose();
    },
    onError: (err) => toast(errorMessage(err), 'error'),
  });
  return (
    <Dialog open onClose={onClose} title={`${t('sus.cert.logSend')} — ${cert.code ?? cert.number}`}>
      <div className="space-y-3">
        <Alert kind="info">{t('sus.cert.sendHint')}</Alert>
        <Field label={t('sus.cert.sentTo')} required>
          <Input value={f.to} onChange={(e) => setF((s) => ({ ...s, to: e.target.value }))} />
        </Field>
        <Field label={t('sus.common.notes')}>
          <Textarea rows={2} value={f.note} onChange={(e) => setF((s) => ({ ...s, note: e.target.value }))} />
        </Field>
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={f.to.trim().length < 2}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

// ---- Revenue --------------------------------------------------------------------------------------------
interface RevenueList {
  items: { initiativeId: string; number: string; nameAr: string; entityName: string; region: string; receivedKg: number; completedAt: string | null; revenue: RevenueCard | null; can: { enter: boolean; decide: boolean } }[];
  total: number;
  totalApprovedHalalas: number;
  totalCollectedHalalas: number;
  awaiting: number;
  finance: boolean;
}
type RevenueItem = RevenueList['items'][number];

interface RevenueTargetFacts {
  months: string[];
  targetHalalas: number | null;
  monthsWithoutTarget: string[];
  achievedHalalas: number;
  remainingHalalas: number | null;
  exceededHalalas: number | null;
  achievementBp: number | null;
}

/**
 * SR4 «المستهدف، المحقق، المتبقي» [SUS §3.5; DECISIONS §43 Q8, Q9]: the period control of §42 Q5, the target from the one
 * store, the achieved figure from Finance's register, and what remains — «—» while there is no target.
 */
function RevenueTarget() {
  const { t } = useTranslation();
  const { value, set } = useSalesPeriod();
  const qs = new URLSearchParams(periodQuery(value)).toString();
  const q = useQuery({ queryKey: ['sus', 'revenue', 'target', qs], queryFn: () => get<RevenueTargetFacts>(`/sustainability/revenue/target${qs ? `?${qs}` : ''}`) });
  const d = q.data;
  const box = 'rounded-xl border border-slate-200 bg-white p-3 shadow-sm';
  return (
    <Card className="my-4 space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 className="text-base font-semibold">{t('sus.revenue.targetTitle', { period: periodLabel(t, value) })}</h2>
        <SalesPeriodControl value={value} onChange={set} />
      </div>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : !d ? (
        <Spinner />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div className={box}>
              <div className="text-xs text-slate-500">{t('sus.revenue.target')}</div>
              <div className="text-xl font-bold tabular">{d.targetHalalas === null ? '—' : sar(d.targetHalalas)}</div>
            </div>
            <div className={box}>
              <div className="text-xs text-slate-500">{t('sus.revenue.achieved')}</div>
              <div className="text-xl font-bold tabular">{sar(d.achievedHalalas)}</div>
              {d.achievementBp !== null && <div className="text-xs text-slate-500 tabular">{t('sus.revenue.achievement', { pct: `${(d.achievementBp / 100).toFixed(1)}%` })}</div>}
            </div>
            <div className={box}>
              <div className="text-xs text-slate-500">{t('sus.revenue.remaining')}</div>
              <div className={`text-xl font-bold tabular ${d.exceededHalalas ? 'text-emerald-700' : ''}`}>{d.remainingHalalas === null ? '—' : d.exceededHalalas ? t('sus.revenue.exceededBy', { amount: sar(d.exceededHalalas) }) : sar(d.remainingHalalas)}</div>
            </div>
          </div>
          {d.targetHalalas === null && <p className="text-sm text-slate-600">{t('sus.revenue.noTarget')}</p>}
          {d.monthsWithoutTarget.length > 0 && <p className="text-sm text-amber-700 tabular">{t('sus.revenue.monthsWithoutTarget', { months: d.monthsWithoutTarget.join(t('common.listSeparator')) })}</p>}
          <p className="text-xs text-slate-500">{t('sus.revenue.countsToward')}</p>
        </>
      )}
    </Card>
  );
}

/** `finance`: the Finance screen «إيرادات المبادرات» (enter, approve); otherwise the department's read-only list. */
export function RevenuePage({ finance = false }: { finance?: boolean }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const q = useQuery({ queryKey: ['sus', 'revenue', finance], queryFn: () => get<RevenueList>(`/sustainability/revenue?view=${finance ? 'finance' : 'sustainability'}`) });
  const [entering, setEntering] = useState<RevenueItem | null>(null);
  const [deciding, setDeciding] = useState<RevenueItem | null>(null);
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  const d = q.data;
  return (
    <>
      <PageHeader title={t(finance ? 'sus.revenue.financeTitle' : 'sus.revenue.title')} subtitle={t(finance ? 'sus.revenue.financeSubtitle' : 'sus.revenue.subtitle')} />
      {!finance && <SusTabs group="outcomes" />}
      {!finance && <Alert kind="info">{t('sus.revenue.fromFinance')}</Alert>}
      {!finance && <RevenueTarget />}
      <div className="my-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
          <div className="text-xs text-slate-500">{t('sus.revenue.totalApproved')}</div>
          <div className="text-xl font-bold tabular">{sar(d.totalApprovedHalalas)}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
          <div className="text-xs text-slate-500">{t('sus.revenue.totalCollected')}</div>
          <div className="text-xl font-bold tabular">{sar(d.totalCollectedHalalas)}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
          <div className="text-xs text-slate-500">{t('sus.revenue.awaiting')}</div>
          <div className="text-xl font-bold tabular">{d.awaiting}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
          <div className="text-xs text-slate-500">{t('sus.revenue.doneInitiatives')}</div>
          <div className="text-xl font-bold tabular">{d.total}</div>
        </div>
      </div>
      {!d.items.length ? (
        <EmptyState title={t('sus.revenue.empty')} />
      ) : (
        // A phone card: the initiative, the entity, the revenue, its state and the collection (DECISIONS §46 M6).
        <Table primary={[0, 1, 4, 5, 6]} head={[t('sus.initiative.name'), t('sus.initiative.entity'), t('sus.cert.completedAt'), t('sus.requests.received'), t('sus.revenue.one'), t('sus.common.status'), t('sus.revenue.collection'), '']}>
          {d.items.map((i) => (
            <tr key={i.initiativeId}>
              <Td>
                <Link className="font-medium text-brand-700 hover:underline" to={`/sustainability/initiatives/${i.initiativeId}`}>{`${i.number} — ${i.nameAr}`}</Link>
              </Td>
              <Td>{i.entityName}</Td>
              <Td className="tabular">{formatDate(i.completedAt)}</Td>
              <Td className="tabular">{kg(i.receivedKg)}</Td>
              <Td className="font-semibold tabular">{i.revenue?.amountHalalas !== null && i.revenue?.amountHalalas !== undefined ? sar(i.revenue.amountHalalas) : '—'}</Td>
              <Td>{i.revenue ? <Badge tone={REVENUE_TONE[i.revenue.state]}>{i.revenue.stateAr}</Badge> : <Badge tone="slate">{t('sus.revenue.none')}</Badge>}</Td>
              <Td className="text-xs">
                {i.revenue?.collection ? (
                  <>
                    {i.revenue.collection.stateAr}
                    <span className="block tabular text-slate-500">{sar(i.revenue.collection.collectedHalalas)}</span>
                  </>
                ) : (
                  '—'
                )}
              </Td>
              <Td>
                {i.can.enter && (
                  <Button variant="secondary" onClick={() => setEntering(i)}>
                    {t('sus.revenue.enter')}
                  </Button>
                )}
                {i.can.decide && <Button onClick={() => setDeciding(i)}>{t('sus.revenue.decide')}</Button>}
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {entering && <EnterRevenueDialog item={entering} onClose={() => setEntering(null)} />}
      {deciding && <DecideRevenueDialog item={deciding} onClose={() => setDeciding(null)} />}
    </>
  );
}

function EnterRevenueDialog({ item, onClose }: { item: RevenueItem; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [f, setF] = useState({ amount: '', basis: '', invoiceNumber: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () => post(`/sustainability/initiatives/${item.initiativeId}/revenue`, { amountHalalas: Math.round(Number(f.amount) * 100), basis: f.basis.trim(), ...(f.invoiceNumber.trim() ? { invoiceNumber: f.invoiceNumber.trim() } : {}) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sus'] });
      toast(t('sus.revenue.entered'));
      onClose();
    },
    onError: (err) => {
      setErrors(fieldErrorsFrom(err));
      toast(errorMessage(err), 'error');
    },
  });
  return (
    <Dialog open onClose={onClose} title={`${t('sus.revenue.enter')} — ${item.number}`}>
      <div className="space-y-3">
        {item.revenue?.state === 'rejected' && item.revenue.rejectionReason && <Alert kind="warning">{`${t('sus.revenue.rejectedBecause')}: ${item.revenue.rejectionReason}`}</Alert>}
        <p className="text-sm text-slate-600">{`${item.nameAr} — ${item.entityName} — ${kg(item.receivedKg)}`}</p>
        <Field label={t('sus.revenue.amount')} required error={errors.amountHalalas}>
          <Input type="number" dir="ltr" min="0.01" step="0.01" value={f.amount} onChange={(e) => setF((s) => ({ ...s, amount: e.target.value }))} />
        </Field>
        <Field label={t('sus.revenue.basis')} required error={errors.basis} hint={t('sus.revenue.basisHint')}>
          <Textarea rows={2} value={f.basis} onChange={(e) => setF((s) => ({ ...s, basis: e.target.value }))} />
        </Field>
        <Field label={t('sus.revenue.invoice')}>
          <Input dir="ltr" value={f.invoiceNumber} onChange={(e) => setF((s) => ({ ...s, invoiceNumber: e.target.value }))} />
        </Field>
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!(Number(f.amount) > 0) || f.basis.trim().length < 3}>
            {t('sus.revenue.sendForApproval')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

function DecideRevenueDialog({ item, onClose }: { item: RevenueItem; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const run = useMutation({
    mutationFn: (decision: 'approve' | 'reject') => post(`/sustainability/revenue/${item.revenue!._id}/decision`, { decision, ...(reason.trim() ? { reason: reason.trim() } : {}) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sus'] });
      toast(t('sus.common.saved'));
      onClose();
    },
    onError: (err) => toast(errorMessage(err), 'error'),
  });
  const r = item.revenue!;
  return (
    <Dialog open onClose={onClose} title={`${t('sus.revenue.decide')} — ${item.number}`}>
      <div className="space-y-3 text-sm">
        <p>{`${item.nameAr} — ${item.entityName} — ${kg(item.receivedKg)}`}</p>
        <p className="text-2xl font-bold tabular">{r.amountHalalas !== null ? sar(r.amountHalalas) : '—'}</p>
        <p>{`${t('sus.revenue.basis')}: ${r.basis ?? ''}`}</p>
        {r.invoiceNumber && <p className="tabular">{`${t('sus.revenue.invoice')}: ${r.invoiceNumber}`}</p>}
        <p className="text-xs text-slate-500">{`${t('sus.revenue.enteredBy')}: ${r.enteredByName}`}</p>
        <Field label={t('sus.revenue.rejectReason')}>
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button variant="secondary" loading={run.isPending && run.variables === 'reject'} disabled={!reason.trim()} onClick={() => run.mutate('reject')}>
            {t('sus.revenue.reject')}
          </Button>
          <Button loading={run.isPending && run.variables === 'approve'} onClick={() => run.mutate('approve')}>
            {t('sus.revenue.approve')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}
