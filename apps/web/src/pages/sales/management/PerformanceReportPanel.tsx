import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { History, Pencil } from 'lucide-react';
import type { SalesPerformanceNoteKind } from '@eayni/shared';
import { api } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import {
  Alert,
  Button,
  Card,
  Dialog,
  QueryError,
  Spinner,
  Table,
  Td,
  Textarea,
  FormActions,
} from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { sar } from '../../hr/_data';
import {
  pct,
  useSalesPerformance,
  type PerformanceNoteCell,
  type PerformanceResponse,
  type PerformanceRow,
  type SavePerformanceNote,
} from './_data';
import { SalesPeriodControl, TargetMonthsMark, periodLabel, periodQuery, useSalesPeriod } from './period';

const RESOURCE = 'sales.report.performance';
const SHEET_FIELDS = ['service', 'target', 'targetMonths', 'actual', 'achievementBp', 'evidence', 'note'];

type Cell = { row: PerformanceRow; kind: SalesPerformanceNoteKind };

/**
 * «تقرير أداء القسم» [SAL §12, §13; DECISIONS §42 Q5–Q12]: the head, one row per service line — target, actual revenue,
 * share achieved, where the evidence is, notes — and the total, for a month, a quarter, a year or a range of months.
 * No figure is typed here: the target comes from «المستهدفات» and the actual from Finance. The Sales manager types
 * «ملاحظات» and a reference beside «موقع الشاهد»; each save is a new version and the earlier ones stay readable.
 */
export function PerformanceReportPanel() {
  const { t } = useTranslation();
  const toast = useToast();
  const { formatDate } = usePrefs();
  const { value: period, set: setPeriod } = useSalesPeriod();
  const q = useSalesPerformance(periodQuery(period));
  const d = q.data;
  const [editing, setEditing] = useState<Cell | null>(null);
  const [history, setHistory] = useState<Cell | null>(null);
  const download = useMutation({
    mutationFn: async (format: 'xlsx' | 'pdf') => {
      if (!d) return;
      const body = {
        resource: RESOURCE,
        fields: SHEET_FIELDS,
        filters: { from: d.window.from, to: d.window.to },
        format,
        limit: 5000,
      };
      const res = await api<Response>('/export', { method: 'POST', body, raw: true });
      const blob = await res.blob();
      const url = URL.createObjectURL(format === 'pdf' ? new Blob([blob], { type: 'text/html' }) : blob);
      if (format === 'pdf') window.open(url, '_blank', 'noopener');
      else {
        const a = document.createElement('a');
        a.href = url;
        a.download = `performance-${d.window.from}-${d.window.to}.xlsx`;
        a.click();
      }
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const several = (d?.window.months ?? 1) > 1;
  const row = (r: PerformanceRow, total?: PerformanceResponse['total']) => (
    <tr key={r.key} className={total ? 'bg-slate-50 font-semibold' : undefined}>
      <Td className="whitespace-nowrap">{r.serviceAr}</Td>
      <Td className="tabular whitespace-nowrap">
        {r.targetHalalas === null ? '—' : sar(r.targetHalalas)}
        {several && (
          <TargetMonthsMark
            entered={r.targetMonthsEntered}
            months={d?.window.months}
            className="text-xs font-normal text-amber-700"
          />
        )}
        {total?.targetSource === 'rows' && (
          <div className="text-xs font-normal text-slate-500">{t('sales.performance.targetFromRows')}</div>
        )}
        {total?.targetsDiffer && total.rowsTargetHalalas !== null && (
          <div className="max-w-56 whitespace-normal text-xs font-normal text-amber-700">
            {t('sales.performance.targetsDiffer', { sum: sar(total.rowsTargetHalalas) })}
          </div>
        )}
      </Td>
      <Td className="tabular whitespace-nowrap">{r.actualHalalas === null ? '—' : sar(r.actualHalalas)}</Td>
      <Td className="tabular whitespace-nowrap">{pct(r.achievementBp)}</Td>
      <Td className="min-w-48 font-normal">
        {r.evidenceLink ? (
          <Link to={r.evidenceLink} className="text-sm text-brand-700 hover:underline">
            {t('sales.performance.openEvidence')}
          </Link>
        ) : (
          '—'
        )}
        <TypedText
          cell={r.evidence}
          canWrite={!!d?.canWriteNotes}
          onEdit={() => setEditing({ row: r, kind: 'evidence' })}
          onHistory={() => setHistory({ row: r, kind: 'evidence' })}
        />
      </Td>
      <Td className="min-w-56 font-normal">
        <TypedText
          cell={r.note}
          canWrite={!!d?.canWriteNotes}
          onEdit={() => setEditing({ row: r, kind: 'note' })}
          onHistory={() => setHistory({ row: r, kind: 'note' })}
        />
      </Td>
    </tr>
  );
  return (
    <div className="space-y-4">
      <Card
        title={t('sales.performance.title')}
        actions={
          <>
            <Button
              variant="secondary"
              onClick={() => download.mutate('xlsx')}
              disabled={!d}
              loading={download.isPending && download.variables === 'xlsx'}
            >
              {t('export.excel')}
            </Button>
            <Button
              variant="secondary"
              onClick={() => download.mutate('pdf')}
              disabled={!d}
              loading={download.isPending && download.variables === 'pdf'}
            >
              {t('sales.reports.pdf')}
            </Button>
          </>
        }
      >
        <SalesPeriodControl value={period} onChange={setPeriod} />
        <p className="mt-3 text-xs leading-5 text-slate-500">{t('sales.performance.how')}</p>
      </Card>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !d ? (
        <Spinner />
      ) : (
        <Card>
          {!d.financeDataAvailable && (
            <div className="mb-3">
              <Alert kind="info">{t('sales.kpi.noFinanceData')}</Alert>
            </div>
          )}
          <dl className="mb-4 grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
            <Head
              label={t('sales.performance.headPeriod')}
              value={t('sales.performance.fromTo', {
                from: formatDate(d.window.from),
                to: formatDate(d.window.to),
              })}
            />
            <Head
              label={t('sales.performance.responsible')}
              value={d.responsible.join(t('common.listSeparator')) || '—'}
            />
            <Head
              label={t('sales.performance.monthYear')}
              value={periodLabel(
                t,
                d.window.months === 1
                  ? { period: d.window.firstMonth }
                  : d.window.kind === 'range'
                    ? { from: d.window.firstMonth, to: d.window.lastMonth }
                    : { period: d.window.key },
              )}
            />
          </dl>
          <Table
            // A phone card: the line, its target, the actual and the share [DECISIONS §46 M4].
            primary={[0, 1, 2, 3]}
            head={[
              t('sales.performance.serviceLine'),
              t('sales.performance.target'),
              t('sales.performance.actual'),
              t('sales.performance.achievement'),
              t('sales.performance.evidence'),
              t('sales.performance.notes'),
            ]}
          >
            {d.rows.map((r) => row(r))}
            {row(d.total, d.total)}
          </Table>
          {!d.rows.length && <p className="mt-3 text-sm text-slate-500">{t('sales.performance.empty')}</p>}
        </Card>
      )}
      {editing && d && <NoteDialog cell={editing} window={d.window} onClose={() => setEditing(null)} />}
      <Dialog
        open={!!history}
        onClose={() => setHistory(null)}
        title={history ? `${t(`sales.performance.kinds.${history.kind}`)} — ${history.row.serviceAr}` : ''}
      >
        {history && <Versions cell={history.row[history.kind]} />}
        <div className="mt-4 flex justify-end">
          <Button variant="secondary" onClick={() => setHistory(null)}>
            {t('actions.close')}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}

function Head({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-slate-50 p-3">
      <dt className="text-xs text-slate-600">{label}</dt>
      <dd className="mt-1 font-medium text-slate-900">{value}</dd>
    </div>
  );
}

/** The wording in force with who wrote it and when, and the doors to a new version and to the earlier ones. */
function TypedText({
  cell,
  canWrite,
  onEdit,
  onHistory,
}: {
  cell: PerformanceNoteCell;
  canWrite: boolean;
  onEdit: () => void;
  onHistory: () => void;
}) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const earlier = cell.versions.length - (cell.current ? 1 : 0);
  return (
    <div className="space-y-1">
      {cell.current && (
        <>
          <p className="whitespace-pre-wrap text-sm text-slate-800">{cell.current.text}</p>
          <p className="text-xs text-slate-500">
            {cell.current.byName} — <span className="tabular">{formatDateTime(cell.current.at)}</span>
          </p>
        </>
      )}
      {(canWrite || earlier > 0) && (
        <div className="flex flex-wrap gap-3 text-xs">
          {canWrite && (
            <button
              type="button"
              onClick={onEdit}
              className="inline-flex items-center gap-1 text-brand-700 hover:underline"
            >
              <Pencil className="size-3" aria-hidden />
              {t(cell.current ? 'sales.performance.newVersion' : 'sales.performance.write')}
            </button>
          )}
          {earlier > 0 && (
            <button
              type="button"
              onClick={onHistory}
              className="inline-flex items-center gap-1 text-slate-600 hover:underline"
            >
              <History className="size-3" aria-hidden />
              {t('sales.performance.history', { n: cell.versions.length })}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Versions({ cell }: { cell: PerformanceNoteCell }) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  return (
    <ol className="space-y-3">
      {cell.versions.map((v) => (
        <li key={v.version} className="rounded-lg border border-slate-200 p-3">
          <p className="text-xs text-slate-500">
            {t('sales.performance.versionBy', { version: v.version, name: v.byName })} —{' '}
            <span className="tabular">{formatDateTime(v.at)}</span>
          </p>
          <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">
            {v.text || <span className="text-slate-500">{t('sales.performance.withdrawn')}</span>}
          </p>
        </li>
      ))}
    </ol>
  );
}

function NoteDialog({
  cell,
  window: w,
  onClose,
}: {
  cell: Cell;
  window: PerformanceResponse['window'];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const current = cell.row[cell.kind].current?.text ?? '';
  const [text, setText] = useState(current);
  useEffect(() => setText(current), [current]);
  const save = useMutation({
    mutationFn: () => {
      // The period the report on screen was computed for, month by month — never the clock's month at the time of saving.
      const body: SavePerformanceNote = {
        ...(w.firstMonth === w.lastMonth
          ? { period: w.firstMonth }
          : { from: w.firstMonth, to: w.lastMonth }),
        rowKey: cell.row.key,
        kind: cell.kind,
        text: text.trim(),
      };
      return api('/sales/management/performance/notes', { method: 'POST', body });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sales', 'performance'] });
      toast(t('sales.performance.saved'), 'success');
      onClose();
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const unchanged = text.trim() === current;
  return (
    <Dialog
      open
      onClose={onClose}
      title={`${t(`sales.performance.kinds.${cell.kind}`)} — ${cell.row.serviceAr}`}
    >
      <label className="block space-y-1 text-sm text-slate-700">
        <span>{t(`sales.performance.hints.${cell.kind}`)}</span>
        <Textarea rows={4} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <p className="mt-2 text-xs leading-5 text-slate-500">{t('sales.performance.versionsNote')}</p>
      <FormActions className="mt-4">
        <Button variant="secondary" onClick={onClose}>
          {t('actions.cancel')}
        </Button>
        <Button onClick={() => save.mutate()} disabled={unchanged} loading={save.isPending}>
          {t('actions.save')}
        </Button>
      </FormActions>
    </Dialog>
  );
}
