import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  OPS_APP_COUNT_SOURCES,
  OPS_REPORT_ISSUE_FIRST_PERIOD,
  OPS_UNPLACED_AREA,
  type OpsAppCountSource,
  type OpsMonthlyNoteSection,
  type OpsMonthlySalesRow,
} from '@eayni/shared';
import { api, get, post } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { riyadhToday } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import {
  Alert,
  Badge,
  Button,
  Card,
  Dialog,
  Field,
  FormActions,
  Input,
  PageHeader,
  QueryError,
  Select,
  Spinner,
  Textarea,
  cx,
} from '@/shared/ui';
import { PdfButton } from '@/shared/ui/PdfButton';
import { useToast } from '@/shared/ui/Toast';
import { num } from './_data';
import { Attachments, FilesInput, TAP, type Picked } from './_ui';

/**
 * «التقرير الشهري» [OPS §5, §6; DECISIONS §44 N5 — Q17–Q30, Q48–Q50, O3–O5, O8]: the reviewer's template — its head and its
 * three sections, in its order — computed by the server each time it is opened. Every computed figure opens the records
 * behind it; the manager types only the notes, «موقع الشاهد» and the counts of «التطبيق», each kept as versions.
 *
 * NUM2 [POL-ADM-001; DECISIONS §47 «NUM2: التشغيل»]: this live view is a draft, never the official report. «إصدار نهائي»
 * of an ended month stores it as an issued snapshot with its `RPT-MON` code; `?issued=<id>` shows that snapshot, frozen,
 * with its code, state, «إصدار معدّل» and «إلغاء» — the server decides who may act.
 */
interface Version {
  version: number;
  text: string;
  counts?: { total: number; onTime: number; errors: number } | null;
  source?: OpsAppCountSource | null;
  sourceAr?: string;
  attachmentIds: string[];
  byName: string;
  at: string;
}
interface Cell {
  current: Version | null;
  versions: Version[];
}
type Fact = 'yes' | 'no' | 'pending' | 'unknown' | 'source';
interface BlockRequest {
  number: string;
  link: string;
  referredAt: string;
  beneficiaryName: string;
  serviceAr: string;
  stateAr: string;
  scheduled: Fact;
  done: Fact;
  onTime: boolean;
  errors: { kind: 'visit_not_done' | 'late' | 'rejected' | 'complaint'; number?: string; link?: string }[];
}
interface TargetView {
  value: number | null;
  status: string | null;
  statusAr: string | null;
}
interface Block {
  key: string;
  labelAr: string;
  typed: boolean;
  total: number | null;
  onTime: number | null;
  unknown: number;
  bySource: number;
  onTimeBp: number | null;
  errors: number | null;
  complaints: number;
  errorBp: number | null;
  onTimeTarget: TargetView | null;
  errorTarget: TargetView | null;
  intakeLink: string | null;
  requests: BlockRequest[];
  entry: Cell | null;
}
type ByArea = Record<string, number>;
interface SalesRecord {
  number: string;
  link: string;
  areaKey: string;
  kg: number;
  visits: { number: string; link: string }[];
}
interface Report {
  period: string;
  year: number;
  month: number;
  from: string;
  to: string;
  responsible: string[];
  satisfaction: {
    reviews: number;
    negative: number;
    satisfactionPct: number | null;
    repeatedNegative: null;
    repeatedNegativePct: null;
  } | null;
  onTime: { blocks: Block[]; note: Cell };
  sales: {
    columns: { key: string; nameAr: string; active: boolean }[];
    scrap: {
      weightKg: ByArea;
      totalWeightKg: number;
      invoicedKg: ByArea;
      totalInvoicedKg: number;
      revenueHalalas: ByArea;
      totalRevenueHalalas: number;
      financeDocs: ByArea;
      records: SalesRecord[];
      evidence: Cell;
    };
    bought: { weightKg: ByArea; totalWeightKg: number; records: SalesRecord[] };
    paper: {
      configured: boolean;
      weightKg: ByArea | null;
      totalWeightKg: number | null;
      revenueHalalas: ByArea | null;
      totalRevenueHalalas: number | null;
      financeDocs: ByArea;
      evidence: Cell;
    };
    note: Cell;
  };
  canWrite: boolean;
  canExport: boolean;
  issue?: {
    ended: boolean;
    beforeStart: boolean;
    issued: IssuedSummary | null;
    cancelledCodes: string[];
    canIssue: boolean;
  };
}
type IssuedState = 'issued' | 'superseded' | 'cancelled';
interface IssuedSummary {
  _id: string;
  code: string;
  issuedAt: string;
  issuedByName: string;
  state: IssuedState;
  stateAr: string;
}
interface IssuedRow extends IssuedSummary {
  /** The kind of report (`monthly`). */
  kind: string;
  period: string;
  amendsId: string | null;
  amendsCode: string | null;
  amendmentReason: string;
  amendedById: string | null;
  amendedByCode: string | null;
  cancelledAt: string | null;
  cancelledByName: string;
  cancelReason: string;
}
interface IssuedDetail extends IssuedRow {
  /** The report as it was at the issue: the same shape as the live one, without the caller's rights. */
  report: Omit<Report, 'canWrite' | 'canExport' | 'issue'>;
  canAct: boolean;
  canExport: boolean;
}
const ISSUED_TONE: Record<IssuedState, 'green' | 'amber' | 'red'> = {
  issued: 'green',
  superseded: 'amber',
  cancelled: 'red',
};
/** A link that looks like a secondary button, 44px high. */
const LINK_BUTTON =
  'inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50';

const nf3 = new Intl.NumberFormat('ar-SA-u-nu-latn', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const nf2 = new Intl.NumberFormat('ar-SA-u-nu-latn', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Tons to three decimals from the stored kilograms, so no kilogram is lost (Q25). */
const tons = (kgs: number | null | undefined) =>
  kgs === null || kgs === undefined ? '—' : nf3.format(kgs / 1000);
const sar = (h: number | null | undefined) => (h === null || h === undefined ? '—' : nf2.format(h / 100));
const pct = (bp: number | null | undefined) =>
  bp === null || bp === undefined ? '—' : `\u2066${nf2.format(bp / 100)}%\u2069`;
const count = (v: number | null | undefined) => (v === null || v === undefined ? '—' : num(v));
const STATUS_TONE: Record<string, 'green' | 'red' | 'blue' | 'slate'> = {
  achieved: 'green',
  exceeded: 'blue',
  below: 'red',
};

export function OpsMonthlyReportPage() {
  const [sp] = useSearchParams();
  const issued = sp.get('issued');
  return issued ? <IssuedReportPage id={issued} /> : <LiveReportPage />;
}

/** Download a workbook the API builds. */
async function downloadXlsx(path: string, name: string) {
  const res = await api<Response>(path, { raw: true });
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function LiveReportPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const [sp, setSp] = useSearchParams();
  const [issuing, setIssuing] = useState(false);
  const period = sp.get('period') ?? riyadhToday().slice(0, 7);
  const q = useQuery({
    queryKey: ['ops', 'monthly', period],
    queryFn: () => get<Report>(`/ops/reports/monthly?period=${period}`, { cache: 'no-store' }),
    enabled: /^\d{4}-\d{2}$/.test(period),
  });
  const download = useMutation({
    mutationFn: () =>
      downloadXlsx(`/ops/reports/monthly/xlsx?period=${period}`, `ops-monthly-report-${period}.xlsx`),
    onError: (err) => toast(errorMessage(err), 'error'),
  });
  const d = q.data;
  return (
    <>
      <PageHeader
        title={t('ops.monthly.title')}
        subtitle={t('ops.monthly.subtitle')}
        actions={
          <>
            <Input
              className="max-w-40"
              type="month"
              dir="ltr"
              aria-label={t('ops.monthly.month')}
              value={period}
              onChange={(e) => e.target.value && setSp({ period: e.target.value }, { replace: true })}
            />
            {d?.canExport && (
              <Button variant="secondary" onClick={() => download.mutate()} loading={download.isPending}>
                {t('ops.monthly.excel')}
              </Button>
            )}
            {d && <PdfButton kind="ops.monthly" id={period} />}
            {d?.issue?.canIssue && (
              <Button onClick={() => setIssuing(true)}>{t('ops.monthly.issue.issue')}</Button>
            )}
          </>
        }
      />
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : !d ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          <DraftStanding d={d} />
          <ReportBody d={d} period={period} />
          <IssuedList />
        </div>
      )}
      {issuing && d && <IssueDialog period={period} onClose={() => setIssuing(false)} />}
    </>
  );
}

/** The figures of a report, live or issued: the head and the template's three sections. */
function ReportBody({ d, period }: { d: Report; period: string }) {
  const { t } = useTranslation();
  return (
    <>
      <dl className="grid grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-white p-3 text-sm sm:grid-cols-4">
        <HeadItem label={t('ops.monthly.year')}>{d.year}</HeadItem>
        <HeadItem label={t('ops.monthly.month')}>{d.month}</HeadItem>
        <HeadItem label={t('ops.monthly.responsible')}>
          {d.responsible.join(t('ops.common.sep')) || '—'}
        </HeadItem>
        <HeadItem label={t('ops.monthly.period')}>
          <span dir="ltr">
            {d.from} — {d.to}
          </span>
        </HeadItem>
      </dl>
      <Satisfaction s={d.satisfaction} />
      <Card title={t('ops.monthly.sections.onTime')}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {d.onTime.blocks.map((b) => (
            <BlockCard key={b.key} b={b} period={period} canWrite={d.canWrite} />
          ))}
        </div>
        <NoteBox period={period} section="onTime" cell={d.onTime.note} canWrite={d.canWrite} />
      </Card>
      <SalesCard d={d} period={period} />
    </>
  );
}

/**
 * The live view is a draft, never the official report (POL-ADM-001): it says so, names the month's issued report and
 * its code when there is one, or says when the month may be issued.
 */
function DraftStanding({ d }: { d: Report }) {
  const { t } = useTranslation();
  const issue = d.issue;
  return (
    <Alert kind="warning">
      <p className="font-medium">{t('ops.monthly.issue.draftBanner')}</p>
      {issue?.issued ? (
        <p className="mt-1 flex flex-wrap items-center gap-x-2">
          <span>{t('ops.monthly.issue.issuedBanner', { code: issue.issued.code })}</span>
          <Link
            className={cx('font-medium text-brand-700 hover:underline', TAP)}
            to={`/ops/monthly-report?issued=${issue.issued._id}`}
          >
            {t('ops.monthly.issue.openIssued')}
          </Link>
        </p>
      ) : issue?.beforeStart ? (
        <p className="mt-1">
          {t('ops.monthly.issue.draftBeforeStart', { first: OPS_REPORT_ISSUE_FIRST_PERIOD })}
        </p>
      ) : issue?.canIssue ? (
        <p className="mt-1">{t('ops.monthly.issue.draftCanIssue')}</p>
      ) : issue && !issue.ended ? (
        <p className="mt-1">{t('ops.monthly.issue.draftNotEnded')}</p>
      ) : null}
      {!issue?.issued && !!issue?.cancelledCodes?.length && (
        <p className="mt-1">
          {t('ops.monthly.issue.cancelledBefore', { codes: issue.cancelledCodes.join(t('ops.common.sep')) })}
        </p>
      )}
    </Alert>
  );
}

/** «إصدار نهائي»: the month as it is now becomes the issued report, with its official code. */
function IssueDialog({ period, onClose }: { period: string; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const nav = useNavigate();
  const issue = useMutation({
    mutationFn: () => post<IssuedRow>('/ops/reports/monthly/issue', { period }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['ops', 'monthly'] });
      toast(t('ops.monthly.issue.issuedToast', { code: r.code }));
      onClose();
      nav(`/ops/monthly-report?issued=${r._id}`);
    },
    onError: (err) => toast(errorMessage(err), 'error'),
  });
  return (
    <Dialog open onClose={onClose} title={t('ops.monthly.issue.confirmTitle', { period })}>
      <p className="text-sm text-slate-700">{t('ops.monthly.issue.confirmText')}</p>
      <FormActions className="mt-4">
        <Button variant="secondary" onClick={onClose}>
          {t('actions.cancel')}
        </Button>
        <Button onClick={() => issue.mutate()} loading={issue.isPending}>
          {t('ops.monthly.issue.confirm')}
        </Button>
      </FormActions>
    </Dialog>
  );
}

/** «التقارير الصادرة»: code, month, issue date, issuer and state — newest month first. */
function IssuedList() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const q = useQuery({
    queryKey: ['ops', 'monthly', 'issued'],
    queryFn: () => get<{ items: IssuedRow[] }>('/ops/reports/monthly/issued', { cache: 'no-store' }),
  });
  return (
    <Card title={t('ops.monthly.issue.listTitle')}>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <p className="text-sm text-slate-500">{t('ops.monthly.issue.listEmpty')}</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {q.data.items.map((r) => (
            <li key={r._id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <div className="min-w-0">
                <Link
                  className={cx('font-mono font-semibold text-brand-700 hover:underline', TAP)}
                  dir="ltr"
                  to={`/ops/monthly-report?issued=${r._id}`}
                >
                  {r.code}
                </Link>
                <div className="text-xs text-slate-600">
                  {t('ops.monthly.month')}: <span dir="ltr">{r.period}</span>
                  {t('ops.common.sep')}
                  {t('ops.monthly.issue.issuedAt')}: {formatDate(r.issuedAt)}
                  {t('ops.common.sep')}
                  {t('ops.monthly.issue.issuedBy')}: {r.issuedByName || '—'}
                </div>
              </div>
              <Badge tone={ISSUED_TONE[r.state]}>{r.stateAr}</Badge>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** One issued report: its code first, its state and issue, the frozen figures, and the manager's two actions. */
function IssuedReportPage({ id }: { id: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const { formatDate, formatDateTime } = usePrefs();
  const [acting, setActing] = useState<'amend' | 'cancel' | null>(null);
  const q = useQuery({
    queryKey: ['ops', 'monthly', 'issued', id],
    queryFn: () => get<IssuedDetail>(`/ops/reports/monthly/issued/${id}`, { cache: 'no-store' }),
  });
  const r = q.data;
  const download = useMutation({
    mutationFn: () => downloadXlsx(`/ops/reports/monthly/issued/${id}/xlsx`, `${r?.code ?? id}.xlsx`),
    onError: (err) => toast(errorMessage(err), 'error'),
  });
  return (
    <>
      <PageHeader
        title={t('ops.monthly.issue.issuedTitle')}
        subtitle={t('ops.monthly.issue.issuedSubtitle')}
        actions={
          r && (
            <>
              <Link className={LINK_BUTTON} to={`/ops/monthly-report?period=${r.period}`}>
                {t('ops.monthly.issue.backToLive')}
              </Link>
              {r.canExport && (
                <Button variant="secondary" onClick={() => download.mutate()} loading={download.isPending}>
                  {t('ops.monthly.excel')}
                </Button>
              )}
              <PdfButton kind="ops.monthly-issued" id={r._id} />
              {r.canAct && (
                <>
                  <Button variant="secondary" onClick={() => setActing('amend')}>
                    {t('ops.monthly.issue.amend')}
                  </Button>
                  <Button variant="danger" onClick={() => setActing('cancel')}>
                    {t('ops.monthly.issue.cancel')}
                  </Button>
                </>
              )}
            </>
          )
        }
      />
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : !r ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0">
                <div className="text-xs text-slate-500">{t('ops.monthly.issue.code')}</div>
                <div dir="ltr" className="break-all font-mono text-2xl font-bold text-slate-900">
                  {r.code}
                </div>
              </div>
              <Badge tone={ISSUED_TONE[r.state]}>{r.stateAr}</Badge>
            </div>
            <dl className="mt-3 grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
              <HeadItem label={t('ops.monthly.month')}>
                <span dir="ltr">{r.period}</span>
              </HeadItem>
              <HeadItem label={t('ops.monthly.issue.issuedAt')}>{formatDateTime(r.issuedAt)}</HeadItem>
              <HeadItem label={t('ops.monthly.issue.issuedBy')}>{r.issuedByName || '—'}</HeadItem>
            </dl>
            <div className="mt-3 space-y-1 text-sm">
              {r.amendsCode && r.amendsId && (
                <p>
                  <Link
                    className={cx('text-brand-700 hover:underline', TAP)}
                    to={`/ops/monthly-report?issued=${r.amendsId}`}
                  >
                    {t('ops.monthly.issue.amendsLine', { code: r.amendsCode, reason: r.amendmentReason })}
                  </Link>
                </p>
              )}
              {r.amendedByCode && r.amendedById && (
                <p>
                  <Link
                    className={cx('text-brand-700 hover:underline', TAP)}
                    to={`/ops/monthly-report?issued=${r.amendedById}`}
                  >
                    {t('ops.monthly.issue.amendedByLine', { code: r.amendedByCode })}
                  </Link>
                </p>
              )}
              {r.state === 'cancelled' && (
                <p className="text-red-700">
                  {t('ops.monthly.issue.cancelledLine', {
                    at: r.cancelledAt ? formatDate(r.cancelledAt) : '—',
                    name: r.cancelledByName || '—',
                    reason: r.cancelReason,
                  })}
                </p>
              )}
            </div>
            <div className="mt-3">
              <Alert kind={r.state === 'issued' ? 'success' : 'warning'}>
                {r.state === 'issued' ? t('ops.monthly.issue.official') : t('ops.monthly.issue.notCurrent')}
              </Alert>
            </div>
          </section>
          <ReportBody d={{ ...r.report, canWrite: false, canExport: false }} period={r.period} />
        </div>
      )}
      {acting && r && <ReasonDialog row={r} kind={acting} onClose={() => setActing(null)} />}
    </>
  );
}

/** «إصدار معدّل» or «إلغاء» of an issued report, each with its required reason. */
function ReasonDialog({
  row,
  kind,
  onClose,
}: {
  row: IssuedRow;
  kind: 'amend' | 'cancel';
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [reason, setReason] = useState('');
  const act = useMutation({
    mutationFn: () =>
      post<IssuedRow>(`/ops/reports/monthly/issued/${row._id}/${kind}`, { reason: reason.trim() }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['ops', 'monthly'] });
      toast(
        kind === 'amend'
          ? t('ops.monthly.issue.amended', { code: r.code })
          : t('ops.monthly.issue.cancelled'),
      );
      onClose();
      if (kind === 'amend') nav(`/ops/monthly-report?issued=${r._id}`);
    },
    onError: (err) => toast(errorMessage(err), 'error'),
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title={t(kind === 'amend' ? 'ops.monthly.issue.amendTitle' : 'ops.monthly.issue.cancelTitle', {
        code: row.code,
      })}
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          act.mutate();
        }}
      >
        <p className="text-sm text-slate-700">
          {t(kind === 'amend' ? 'ops.monthly.issue.amendText' : 'ops.monthly.issue.cancelText')}
        </p>
        <Field label={t('ops.monthly.issue.reason')} required>
          <Textarea rows={3} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button
            type="submit"
            variant={kind === 'cancel' ? 'danger' : 'primary'}
            loading={act.isPending}
            disabled={!reason.trim()}
          >
            {kind === 'amend' ? t('ops.monthly.issue.amend') : t('ops.monthly.issue.cancel')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

function HeadItem({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="tabular break-words font-medium">{children}</dd>
    </div>
  );
}

function Figure({ label, value, onOpen }: { label: string; value: ReactNode; onOpen?: () => void }) {
  return (
    // On a phone a figure that opens its records is a 44px target (DECISIONS §46 M2); the row's own padding goes.
    <div className="flex items-baseline justify-between gap-2 border-b border-slate-100 py-1.5 text-sm last:border-0 max-md:py-0">
      <span className="text-slate-600">{label}</span>
      {onOpen ? (
        <button
          type="button"
          className={cx(
            'tabular min-h-8 font-semibold text-brand-700 hover:underline',
            TAP,
            'max-md:justify-center',
          )}
          onClick={onOpen}
        >
          {value}
        </button>
      ) : (
        <span className="tabular font-semibold max-md:inline-flex max-md:min-h-11 max-md:items-center">
          {value}
        </span>
      )}
    </div>
  );
}

function Satisfaction({ s }: { s: Report['satisfaction'] }) {
  const { t } = useTranslation();
  const items: [string, string][] = [
    ['reviews', count(s?.reviews)],
    ['negative', count(s?.negative)],
    [
      'rate',
      s?.satisfactionPct === null || s?.satisfactionPct === undefined
        ? '—'
        : `\u2066${nf2.format(s.satisfactionPct)}%\u2069`,
    ],
    ['repeated', '—'],
    ['repeatedRate', '—'],
  ];
  return (
    <Card title={t('ops.monthly.sections.satisfaction')}>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {items.map(([k, v]) => (
          <div key={k} className="rounded-lg border border-slate-200 p-2">
            <div className="text-xs text-slate-500">{t(`ops.monthly.satisfaction.${k}`)}</div>
            <div className="tabular text-xl font-bold">{v}</div>
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs text-slate-500">
        {s ? t('ops.monthly.satisfaction.hint') : t('ops.monthly.satisfaction.none')}
      </p>
    </Card>
  );
}

type FigureKey = 'total' | 'onTime' | 'errors';
function TargetLine({ label, target }: { label: string; target: TargetView | null }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap items-center gap-1 text-xs text-slate-600">
      <span>
        {label}: <span className="tabular font-medium">{target ? pct(target.value) : '—'}</span>
      </span>
      {target?.status && target.statusAr && target.status !== 'no_data' && (
        <Badge tone={STATUS_TONE[target.status] ?? 'slate'}>{target.statusAr}</Badge>
      )}
      {!target && <span className="text-slate-400">{t('ops.monthly.blocks.noTarget')}</span>}
    </div>
  );
}

function BlockCard({ b, period, canWrite }: { b: Block; period: string; canWrite: boolean }) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const [open, setOpen] = useState<FigureKey | null>(null);
  const [typing, setTyping] = useState(false);
  const opener = (k: FigureKey) => (b.typed ? undefined : () => setOpen(k));
  return (
    <div className="flex flex-col rounded-xl border border-slate-200 p-3">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold">{b.labelAr}</h3>
        <Badge tone={b.typed ? 'amber' : 'slate'}>
          {b.typed ? t('ops.monthly.blocks.typed') : t('ops.monthly.blocks.computed')}
        </Badge>
      </div>
      <TargetLine label={t('ops.monthly.blocks.target')} target={b.onTimeTarget} />
      <div className="mt-2">
        <Figure label={t('ops.monthly.blocks.total')} value={count(b.total)} onOpen={opener('total')} />
        <Figure label={t('ops.monthly.blocks.onTime')} value={count(b.onTime)} onOpen={opener('onTime')} />
        <Figure label={t('ops.monthly.blocks.onTimeRate')} value={pct(b.onTimeBp)} />
        <Figure label={t('ops.monthly.blocks.errors')} value={count(b.errors)} onOpen={opener('errors')} />
        <Figure label={t('ops.monthly.blocks.errorRate')} value={pct(b.errorBp)} />
      </div>
      {b.errorTarget && <TargetLine label={t('ops.monthly.blocks.errorTarget')} target={b.errorTarget} />}
      {b.unknown > 0 && (
        <p className="mt-1 text-xs text-amber-700">{t('ops.monthly.blocks.unknown', { n: b.unknown })}</p>
      )}
      {b.bySource > 0 && (
        <p className="mt-1 text-xs text-slate-500">{t('ops.monthly.blocks.bySource', { n: b.bySource })}</p>
      )}
      {b.complaints > 0 && (
        <p className="mt-1 text-xs text-slate-500">
          {t('ops.monthly.blocks.complaints', { n: b.complaints })}
        </p>
      )}
      {b.intakeLink && (
        <Link className={cx('mt-1 text-xs text-brand-700 hover:underline', TAP)} to={b.intakeLink}>
          {t('ops.monthly.blocks.intake')}
        </Link>
      )}
      {b.typed && (
        <div className="mt-2 space-y-1 text-xs text-slate-600">
          {b.entry?.current ? (
            <>
              <div>
                {t('ops.monthly.blocks.source')}: {b.entry.current.sourceAr}
              </div>
              <div>
                {t('ops.monthly.blocks.by', {
                  name: b.entry.current.byName,
                  at: formatDateTime(b.entry.current.at),
                })}
              </div>
              <Attachments ids={b.entry.current.attachmentIds} />
            </>
          ) : (
            <div>{t('ops.monthly.blocks.notTyped')}</div>
          )}
          {(canWrite || (b.entry?.versions.length ?? 0) > 0) && (
            <Button variant="secondary" onClick={() => setTyping(true)}>
              {canWrite ? t('ops.monthly.blocks.enterCounts') : t('ops.monthly.notes.history')}
            </Button>
          )}
        </div>
      )}
      {open && <RecordsDialog b={b} figure={open} onClose={() => setOpen(null)} />}
      {typing && (
        <AppCountsDialog
          period={period}
          cell={b.entry ?? { current: null, versions: [] }}
          canWrite={canWrite}
          onClose={() => setTyping(false)}
        />
      )}
    </div>
  );
}

function FactBadge({ label, f }: { label: string; f: Fact }) {
  const { t } = useTranslation();
  const tone = f === 'yes' ? 'green' : f === 'no' ? 'red' : 'slate';
  return (
    <Badge tone={tone}>
      {label}: {t(`ops.monthly.facts.${f}`)}
    </Badge>
  );
}

/** The records behind a block's figure — their number equals the figure (the complaints are counted, not listed). */
function RecordsDialog({ b, figure, onClose }: { b: Block; figure: FigureKey; onClose: () => void }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const rows =
    figure === 'onTime'
      ? b.requests.filter((r) => r.onTime)
      : figure === 'errors'
        ? b.requests.filter((r) => r.errors.length)
        : b.requests;
  const label = t(`ops.monthly.blocks.${figure}`);
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('ops.monthly.records.title', { block: b.labelAr, figure: label })}
    >
      {figure === 'errors' && b.complaints > 0 && (
        <p className="mb-2 text-sm text-slate-600">
          {t('ops.monthly.records.complaintsLine', { n: b.complaints })}
        </p>
      )}
      {!rows.length ? (
        <p className="text-sm text-slate-500">{t('ops.monthly.records.empty')}</p>
      ) : (
        <ul className="max-h-[60vh] space-y-2 overflow-y-auto">
          {rows.map((r) => (
            <li key={r.link} className="rounded-lg border border-slate-200 p-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link className={cx('font-mono text-brand-700 hover:underline', TAP)} dir="ltr" to={r.link}>
                  {r.number}
                </Link>
                <span className="text-xs text-slate-500">
                  {t('ops.monthly.records.referredAt')}: {formatDate(r.referredAt)}
                </span>
              </div>
              <div className="text-slate-700">
                {r.beneficiaryName || '—'} — {r.serviceAr} — {r.stateAr}
              </div>
              <div className="mt-1 flex flex-wrap gap-1">
                <FactBadge label={t('ops.monthly.facts.scheduled')} f={r.scheduled} />
                <FactBadge label={t('ops.monthly.facts.done')} f={r.done} />
              </div>
              {figure === 'errors' && (
                <ul className="mt-1 list-inside list-disc text-xs text-red-700">
                  {r.errors.map((e, i) => (
                    <li key={i}>
                      {t(`ops.monthly.errors.${e.kind}`)}
                      {e.link && (
                        <>
                          {' — '}
                          <Link className={cx('font-mono hover:underline', TAP)} dir="ltr" to={e.link}>
                            {e.number}
                          </Link>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

function Versions({ cell }: { cell: Cell }) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  if (!cell.versions.length) return null;
  return (
    <div className="mt-3">
      <div className="mb-1 text-xs font-medium text-slate-600">{t('ops.monthly.versions')}</div>
      <ul className="max-h-60 space-y-1 overflow-y-auto text-xs">
        {cell.versions.map((v) => (
          <li key={v.version} className="rounded bg-slate-50 p-2">
            <div className="text-slate-500">
              {t('ops.monthly.versionBy', { version: v.version, name: v.byName, at: formatDateTime(v.at) })}
            </div>
            {v.counts && (
              <div className="tabular">
                {t('ops.monthly.blocks.total')}: {num(v.counts.total)} — {t('ops.monthly.blocks.onTime')}:{' '}
                {num(v.counts.onTime)} — {t('ops.monthly.blocks.errors')}: {num(v.counts.errors)}
                {v.sourceAr ? ` — ${v.sourceAr}` : ''}
              </div>
            )}
            <div>{v.text || (v.counts ? '' : t('ops.monthly.withdrawn'))}</div>
            <Attachments ids={v.attachmentIds} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function useSave(onClose: () => void) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body: Record<string, unknown> }) =>
      post(`/ops/reports/monthly/${path}`, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['ops', 'monthly'] });
      toast(t('ops.monthly.saved'));
      onClose();
    },
    onError: (err) => toast(errorMessage(err), 'error'),
  });
}

function AppCountsDialog({
  period,
  cell,
  canWrite,
  onClose,
}: {
  period: string;
  cell: Cell;
  canWrite: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const c = cell.current;
  const [total, setTotal] = useState(String(c?.counts?.total ?? ''));
  const [onTime, setOnTime] = useState(String(c?.counts?.onTime ?? ''));
  const [errors, setErrors] = useState(String(c?.counts?.errors ?? ''));
  const [source, setSource] = useState<OpsAppCountSource>(c?.source ?? 'app_team_report');
  const [note, setNote] = useState(c?.text ?? '');
  const [files, setFiles] = useState<Picked[]>([]);
  const save = useSave(onClose);
  const n = (v: string) => (v.trim() === '' ? NaN : Number(v));
  return (
    <Dialog open onClose={onClose} title={t('ops.monthly.app.title')}>
      {canWrite && (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate({
              path: 'app-counts',
              body: {
                period,
                total: n(total),
                onTime: n(onTime),
                errors: n(errors),
                source,
                note: note.trim(),
                attachmentIds: [...(c?.attachmentIds ?? []), ...files.map((f) => f.attachmentId)],
              },
            });
          }}
        >
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <Field label={t('ops.monthly.blocks.total')} required>
              <Input
                type="number"
                dir="ltr"
                inputMode="numeric"
                min="0"
                step="1"
                value={total}
                onChange={(e) => setTotal(e.target.value)}
              />
            </Field>
            <Field label={t('ops.monthly.blocks.onTime')} required>
              <Input
                type="number"
                dir="ltr"
                inputMode="numeric"
                min="0"
                step="1"
                value={onTime}
                onChange={(e) => setOnTime(e.target.value)}
              />
            </Field>
            <Field label={t('ops.monthly.blocks.errors')} required>
              <Input
                type="number"
                dir="ltr"
                inputMode="numeric"
                min="0"
                step="1"
                value={errors}
                onChange={(e) => setErrors(e.target.value)}
              />
            </Field>
          </div>
          <Field label={t('ops.monthly.app.source')} required>
            <Select value={source} onChange={(e) => setSource(e.target.value as OpsAppCountSource)}>
              {OPS_APP_COUNT_SOURCES.map((s) => (
                <option key={s} value={s}>
                  {t(`ops.monthly.sources.${s}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('ops.monthly.app.note')}>
            <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <FilesInput files={files} onChange={setFiles} label={t('ops.monthly.app.file')} />
          <p className="text-xs text-slate-500">{t('ops.monthly.app.hint')}</p>
          <div className="flex justify-end">
            <Button type="submit" loading={save.isPending}>
              {t('actions.save')}
            </Button>
          </div>
        </form>
      )}
      <Versions cell={cell} />
    </Dialog>
  );
}

function NoteBox({
  period,
  section,
  cell,
  canWrite,
}: {
  period: string;
  section: OpsMonthlyNoteSection;
  cell: Cell;
  canWrite: boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-3 rounded-lg bg-slate-50 p-2 text-sm">
      <div className="mb-1 text-xs font-medium text-slate-600">{t('ops.monthly.notes.title')}</div>
      <p className="whitespace-pre-wrap">{cell.current?.text || '—'}</p>
      {(canWrite || cell.versions.length > 0) && (
        <button
          type="button"
          className={cx('mt-1 min-h-8 text-xs text-brand-700 hover:underline', TAP)}
          onClick={() => setOpen(true)}
        >
          {canWrite ? t('ops.monthly.notes.edit') : t('ops.monthly.notes.history')}
        </button>
      )}
      {open && (
        <NoteDialog
          period={period}
          section={section}
          cell={cell}
          canWrite={canWrite}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}

function NoteDialog({
  period,
  section,
  cell,
  canWrite,
  onClose,
}: {
  period: string;
  section: OpsMonthlyNoteSection;
  cell: Cell;
  canWrite: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(cell.current?.text ?? '');
  const save = useSave(onClose);
  return (
    <Dialog
      open
      onClose={onClose}
      title={`${t('ops.monthly.notes.title')} — ${t(`ops.monthly.sections.${section}`)}`}
    >
      {canWrite && (
        <>
          <Field label={t('ops.monthly.notes.title')}>
            <Textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
          <div className="mt-2 flex justify-end">
            <Button
              onClick={() => save.mutate({ path: 'notes', body: { period, section, text: text.trim() } })}
              loading={save.isPending}
            >
              {t('actions.save')}
            </Button>
          </div>
        </>
      )}
      <Versions cell={cell} />
    </Dialog>
  );
}

function SalesCard({ d, period }: { d: Report; period: string }) {
  const { t } = useTranslation();
  const [evidence, setEvidence] = useState<OpsMonthlySalesRow | null>(null);
  const s = d.sales;
  const cols = s.columns;
  const areaLabel = (c: { key: string; nameAr: string }) =>
    c.key === OPS_UNPLACED_AREA ? t('ops.monthly.sales.unplaced') : c.nameAr;
  const cells = (m: ByArea | null, fmt: (v: number | null) => string) =>
    cols.map((c) => (
      <td key={c.key} className="tabular p-2">
        {m ? fmt(m[c.key] ?? 0) : '—'}
      </td>
    ));
  const evidenceCell = (row: OpsMonthlySalesRow, span: number, cell: Cell) => (
    <td rowSpan={span} className="p-2 align-top">
      {cell.current?.text && <p className="mb-1 max-w-48 text-xs text-slate-600">{cell.current.text}</p>}
      <button
        type="button"
        className={cx('min-h-8 text-xs text-brand-700 hover:underline', TAP)}
        onClick={() => setEvidence(row)}
      >
        {t('ops.monthly.sales.open')}
      </button>
    </td>
  );
  return (
    <Card title={t('ops.monthly.sections.sales')}>
      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-xs text-slate-600">
            <tr>
              <th className="p-2 text-start">{t('ops.monthly.sales.item')}</th>
              <th className="p-2 text-start">{t('ops.monthly.sales.line')}</th>
              {cols.map((c) => (
                <th key={c.key} className="whitespace-nowrap p-2 text-start">
                  {areaLabel(c)}
                  {!c.active && (
                    <span className="ms-1 text-[11px] text-slate-400">
                      ({t('ops.monthly.sales.stopped')})
                    </span>
                  )}
                </th>
              ))}
              <th className="p-2 text-start">{t('ops.monthly.sales.total')}</th>
              <th className="p-2 text-start">{t('ops.monthly.sales.evidence')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 align-top">
            <tr>
              <td rowSpan={3} className="p-2 font-medium">
                {t('ops.monthly.sales.scrap')}
              </td>
              <td className="whitespace-nowrap p-2">{t('ops.monthly.sales.weight')}</td>
              {cells(s.scrap.weightKg, tons)}
              <td className="tabular p-2 font-semibold">{tons(s.scrap.totalWeightKg)}</td>
              {evidenceCell('scrap', 3, s.scrap.evidence)}
            </tr>
            <tr>
              <td className="whitespace-nowrap p-2">{t('ops.monthly.sales.revenue')}</td>
              {cells(s.scrap.revenueHalalas, sar)}
              <td className="tabular p-2 font-semibold">{sar(s.scrap.totalRevenueHalalas)}</td>
            </tr>
            <tr>
              <td className="whitespace-nowrap p-2">{t('ops.monthly.sales.bought')}</td>
              {cells(s.bought.weightKg, tons)}
              <td className="tabular p-2 font-semibold">{tons(s.bought.totalWeightKg)}</td>
            </tr>
            <tr>
              <td rowSpan={2} className="p-2 font-medium">
                {t('ops.monthly.sales.paper')}
              </td>
              <td className="whitespace-nowrap p-2">{t('ops.monthly.sales.weight')}</td>
              {cells(s.paper.weightKg, tons)}
              <td className="tabular p-2 font-semibold">{tons(s.paper.totalWeightKg)}</td>
              {evidenceCell('paper', 2, s.paper.evidence)}
            </tr>
            <tr>
              <td className="whitespace-nowrap p-2">{t('ops.monthly.sales.revenue')}</td>
              {cells(s.paper.revenueHalalas, sar)}
              <td className="tabular p-2 font-semibold">{sar(s.paper.totalRevenueHalalas)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      {!s.paper.configured && (
        <p className="mt-2 text-xs text-amber-700">{t('ops.monthly.sales.paperNotSet')}</p>
      )}
      <p className="mt-1 text-xs text-slate-500">{t('ops.monthly.sales.hint')}</p>
      <NoteBox period={period} section="sales" cell={s.note} canWrite={d.canWrite} />
      {evidence && <EvidenceDialog d={d} row={evidence} period={period} onClose={() => setEvidence(null)} />}
    </Card>
  );
}

/** «موقع الشاهد» of a row: the records behind its figures, by area, then the typed reference and its files (Q28). */
function EvidenceDialog({
  d,
  row,
  period,
  onClose,
}: {
  d: Report;
  row: OpsMonthlySalesRow;
  period: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const s = d.sales;
  const cell = row === 'scrap' ? s.scrap.evidence : s.paper.evidence;
  const [text, setText] = useState(cell.current?.text ?? '');
  const [files, setFiles] = useState<Picked[]>([]);
  const save = useSave(onClose);
  const areaLabel = (k: string) =>
    k === OPS_UNPLACED_AREA
      ? t('ops.monthly.sales.unplaced')
      : (s.columns.find((c) => c.key === k)?.nameAr ?? k);
  const recordList = (title: string, records: SalesRecord[]) =>
    records.length > 0 && (
      <div className="mt-2">
        <div className="mb-1 text-xs font-medium text-slate-600">{title}</div>
        <ul className="space-y-1 text-sm">
          {records.map((r) => (
            <li key={r.link} className="rounded border border-slate-200 p-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link className={cx('font-mono text-brand-700 hover:underline', TAP)} dir="ltr" to={r.link}>
                  {r.number}
                </Link>
                <span className="tabular text-xs">
                  {areaLabel(r.areaKey)} — {tons(r.kg)} {t('ops.units.ton')}
                </span>
              </div>
              {r.visits.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-2 text-xs">
                  {t('ops.monthly.sales.visits')}:
                  {r.visits.map((v) => (
                    <Link
                      key={v.link}
                      className={cx('font-mono text-brand-700 hover:underline', TAP)}
                      dir="ltr"
                      to={v.link}
                    >
                      {v.number}
                    </Link>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>
    );
  const areas = s.columns.map((c) => c.key);
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('ops.monthly.evidence.title', { row: t(`ops.monthly.sales.${row}`) })}
    >
      <div className="overflow-x-auto">
        <table className="min-w-full text-xs">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="p-1 text-start">{t('ops.monthly.evidence.area')}</th>
              {row === 'scrap' && <th className="p-1 text-start">{t('ops.monthly.sales.recorded')}</th>}
              <th className="p-1 text-start">{t('ops.monthly.sales.invoiced')}</th>
              <th className="p-1 text-start">{t('ops.monthly.sales.revenue')}</th>
              <th className="p-1 text-start">{t('ops.monthly.sales.financeDocs')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {areas.map((k) => (
              <tr key={k}>
                <td className="p-1">{areaLabel(k)}</td>
                {row === 'scrap' && <td className="tabular p-1">{tons(s.scrap.weightKg[k] ?? 0)}</td>}
                <td className="tabular p-1">
                  {row === 'scrap'
                    ? tons(s.scrap.invoicedKg[k] ?? 0)
                    : s.paper.weightKg
                      ? tons(s.paper.weightKg[k] ?? 0)
                      : '—'}
                </td>
                <td className="tabular p-1">
                  {row === 'scrap'
                    ? sar(s.scrap.revenueHalalas[k] ?? 0)
                    : s.paper.revenueHalalas
                      ? sar(s.paper.revenueHalalas[k] ?? 0)
                      : '—'}
                </td>
                <td className="tabular p-1">
                  {num((row === 'scrap' ? s.scrap.financeDocs : s.paper.financeDocs)[k] ?? 0)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {row === 'scrap' && recordList(t('ops.monthly.evidence.sold'), s.scrap.records)}
      {row === 'scrap' && recordList(t('ops.monthly.evidence.bought'), s.bought.records)}
      <p className="mt-2 text-xs text-slate-500">{t('ops.monthly.evidence.hint')}</p>
      <div className="mt-3 border-t border-slate-100 pt-2">
        <div className="mb-1 text-xs font-medium text-slate-600">{t('ops.monthly.evidence.typed')}</div>
        {cell.current ? (
          <>
            <p className="text-sm">{cell.current.text || '—'}</p>
            <Attachments ids={cell.current.attachmentIds} />
          </>
        ) : (
          <p className="text-sm text-slate-400">—</p>
        )}
        {d.canWrite && (
          <div className="mt-2 space-y-2">
            <Field label={t('ops.monthly.evidence.typed')}>
              <Textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} />
            </Field>
            <FilesInput files={files} onChange={setFiles} label={t('ops.monthly.evidence.files')} />
            <div className="flex justify-end">
              <Button
                onClick={() =>
                  save.mutate({
                    path: 'evidence',
                    body: {
                      period,
                      row,
                      text: text.trim(),
                      attachmentIds: [
                        ...(cell.current?.attachmentIds ?? []),
                        ...files.map((f) => f.attachmentId),
                      ],
                    },
                  })
                }
                loading={save.isPending}
              >
                {t('actions.save')}
              </Button>
            </div>
          </div>
        )}
        <Versions cell={cell} />
      </div>
    </Dialog>
  );
}
