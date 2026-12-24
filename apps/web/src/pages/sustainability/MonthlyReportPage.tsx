import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { SusMonthlyRow, SusReportNoteKind } from '@eayni/shared';
import { api, get, post } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { riyadhToday } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import {
  Alert,
  Button,
  cx,
  DateInput,
  Dialog,
  Field,
  PageHeader,
  QueryError,
  Spinner,
  Textarea,
} from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { PdfButton } from '@/shared/ui/PdfButton';
import { SusTabs, TAP } from './_ui';
import { IssuedReportPanel, type IssuedMeta, type IssuedPanelData } from './_coding';

/**
 * «التقرير الشهري» [SUS §11; DECISIONS §43 Q10–Q17]: the template «التقرير الشهري لقسم التنمية» — its head, its six rows in
 * order with the target, the actual, the share achieved, the materials with their weights, «موقع الشاهد» and the manager's
 * notes — computed by the server each time it is opened. No impact row. The Excel button downloads the same layout.
 * «إصدار نهائي» (POL-ADM-001; DECISIONS §47 NUM2): the manager issues a finished month as a snapshot with its code
 * `RPT-MON-…`; `?issued=<id>` shows that copy, whose figures never change.
 */
interface NoteVersion {
  text: string;
  version: number;
  byName: string;
  at: string;
}
interface NoteCell {
  current: NoteVersion | null;
  versions: NoteVersion[];
}
interface Row {
  key: SusMonthlyRow;
  labelAr: string;
  target: number | null;
  targetPeriod: 'month' | 'year' | null;
  actual: number | null;
  unit: 'count' | 'kg' | 'halalas';
  actualYearToDate?: number;
  achievementBp: number | null;
  materials: { materialCode: string; materialName: string; kg: number }[] | null;
  revenueHalalas: number | null;
  evidenceLinks: { labelAr: string; link: string }[];
  evidence: NoteCell;
  note: NoteCell;
}
interface Report {
  period: string;
  year: number;
  month: number;
  from: string;
  to: string;
  responsible: string[];
  rows: Row[];
  canWriteNotes: boolean;
  canExport: boolean;
}
type LiveReport = Report & IssuedPanelData;

const nf = new Intl.NumberFormat('ar-SA-u-nu-latn', { maximumFractionDigits: 2 });
const sar = (h: number) => `${nf.format(h / 100)}`;

export function MonthlyReportPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const [sp, setSp] = useSearchParams();
  const period = sp.get('period') ?? riyadhToday().slice(0, 7);
  const issuedId = sp.get('issued');
  const q = useQuery({
    queryKey: ['sus', 'monthly', period],
    queryFn: () => get<LiveReport>(`/sustainability/reports/monthly?period=${period}`),
    enabled: /^\d{4}-\d{2}$/.test(period),
  });
  // An issued copy: its snapshot read as the page reads the live report, with nothing to write.
  const copy = useQuery({
    queryKey: ['sus', 'issued', issuedId],
    queryFn: () => get<IssuedMeta & { report: Report }>(`/sustainability/reports/issued/${issuedId}`),
    enabled: !!issuedId,
  });
  const view = (id: string | null) => setSp({ period, ...(id ? { issued: id } : {}) }, { replace: true });
  const [editing, setEditing] = useState<{ row: Row; kind: SusReportNoteKind } | null>(null);
  const download = useMutation({
    mutationFn: async () => {
      const res = await api<Response>(`/sustainability/reports/monthly/xlsx?period=${period}`, { raw: true });
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = `monthly-report-${period}.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
    onError: (err) => toast(errorMessage(err), 'error'),
  });
  const live = q.data;
  // The copy is shown only on its own page: a monthly report of this month (another id is an error, never a crash).
  const foreign = !!copy.data && (copy.data.kind !== 'monthly' || copy.data.period !== period);
  const d: Report | undefined = issuedId
    ? copy.data && !foreign
      ? { ...copy.data.report, canWriteNotes: false, canExport: false }
      : undefined
    : live;
  const failed = issuedId ? copy : q;
  const value = (r: Row, v: number | null) =>
    v === null
      ? '—'
      : r.unit === 'halalas'
        ? `${sar(v)} ${t('sus.monthly.sar')}`
        : r.unit === 'kg'
          ? `${nf.format(v)} ${t('sus.monthly.kg')}`
          : nf.format(v);
  return (
    <>
      <SusTabs group="reports" />
      <PageHeader
        title={t('sus.monthly.title')}
        subtitle={t('sus.monthly.subtitle')}
        actions={
          <>
            <DateInput
              className="max-w-40"
              type="month"
              aria-label={t('sus.monthly.month')}
              value={period}
              onChange={(e) => e.target.value && setSp({ period: e.target.value }, { replace: true })}
            />
            {live?.canExport && !issuedId && (
              <Button variant="secondary" onClick={() => download.mutate()} loading={download.isPending}>
                {t('sus.monthly.excel')}
              </Button>
            )}
            {/* The issued copy's figures as issued, or the live month's [DECISIONS §52 ط]. */}
            {issuedId ? (
              <PdfButton kind="sustainability.monthly-issued" id={issuedId} />
            ) : (
              <PdfButton kind="sustainability.monthly" id={period} />
            )}
          </>
        }
      />
      {failed.isError ? (
        <QueryError error={failed.error} onRetry={() => failed.refetch()} />
      ) : issuedId && foreign ? (
        <div className="space-y-2">
          <Alert kind="error">{t('sus.coding.foreignCopy')}</Alert>
          <Button variant="secondary" onClick={() => view(null)}>
            {t('sus.coding.viewLive')}
          </Button>
        </div>
      ) : !d ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          <dl className="grid grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-white p-3 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-xs text-slate-500">{t('sus.monthly.year')}</dt>
              <dd className="tabular font-medium">{d.year}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">{t('sus.monthly.month')}</dt>
              <dd className="tabular font-medium">{d.month}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">{t('sus.monthly.period')}</dt>
              <dd className="tabular font-medium" dir="ltr">
                {d.from} — {d.to}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">{t('sus.monthly.responsible')}</dt>
              <dd className="font-medium">{d.responsible.join(t('common.listSeparator')) || '—'}</dd>
            </div>
          </dl>
          {live && (
            <IssuedReportPanel
              kind="monthly"
              period={period}
              data={live}
              viewing={issuedId}
              onView={view}
              canExport={live.canExport}
            />
          )}
          {/* A matrix (ten columns, merged headings): on a phone it scrolls sideways inside its own box, never the page
              (DECISIONS §46 M0, M1, M6). */}
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white max-md:overscroll-x-contain">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-600">
                <tr>
                  <th rowSpan={2} className="p-2 text-start">
                    {t('sus.monthly.cols.item')}
                  </th>
                  <th rowSpan={2} className="p-2 text-start">
                    {t('sus.monthly.cols.target')}
                  </th>
                  <th rowSpan={2} className="p-2 text-start">
                    {t('sus.monthly.cols.actual')}
                  </th>
                  <th rowSpan={2} className="p-2 text-start">
                    {t('sus.monthly.cols.achievement')}
                  </th>
                  <th colSpan={3} className="border-b border-slate-200 p-2 text-center">
                    {t('sus.monthly.cols.materials')}
                  </th>
                  <th rowSpan={2} className="p-2 text-start">
                    {t('sus.monthly.cols.evidence')}
                  </th>
                  <th rowSpan={2} className="p-2 text-start">
                    {t('sus.monthly.cols.notes')}
                  </th>
                </tr>
                <tr>
                  <th className="p-2 text-start">{t('sus.monthly.cols.material')}</th>
                  <th className="p-2 text-start">{t('sus.monthly.cols.weight')}</th>
                  <th className="p-2 text-start">{t('sus.monthly.cols.revenue')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 align-top">
                {d.rows.map((r) => (
                  <tr key={r.key}>
                    <td className="p-2 font-medium">{r.labelAr}</td>
                    <td className="tabular p-2">
                      {r.target === null ? '—' : value(r, r.target)}
                      {r.targetPeriod === 'year' && (
                        <div className="text-[11px] text-slate-500">{t('sus.monthly.yearly')}</div>
                      )}
                    </td>
                    <td className="tabular p-2">
                      {value(r, r.actual)}
                      {r.actualYearToDate !== undefined && (
                        <div className="text-[11px] text-slate-500">
                          {t('sus.monthly.yearToDate', { n: nf.format(r.actualYearToDate) })}
                        </div>
                      )}
                    </td>
                    <td className="tabular p-2">
                      {r.achievementBp === null ? '—' : `\u2066${nf.format(r.achievementBp / 100)}%\u2069`}
                    </td>
                    <td className="p-2" colSpan={3}>
                      {r.materials?.length ? (
                        <table className="w-full text-xs">
                          <tbody>
                            {r.materials.map((m, i) => (
                              <tr key={m.materialCode}>
                                <td className="py-0.5 pe-2">{m.materialName}</td>
                                <td className="tabular py-0.5 pe-2">{nf.format(m.kg)}</td>
                                <td className="tabular py-0.5" title={t('sus.monthly.revenuePerMaterial')}>
                                  {i === 0 && r.revenueHalalas !== null ? sar(r.revenueHalalas) : '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="p-2">
                      <ul className="space-y-0.5 text-xs">
                        {r.evidenceLinks.map((e) => (
                          <li key={e.link}>
                            <Link className={cx('text-brand-700 hover:underline', TAP)} to={e.link}>
                              {e.labelAr}
                            </Link>
                          </li>
                        ))}
                      </ul>
                      {r.evidence.current && (
                        <p className="mt-1 text-xs text-slate-600">{r.evidence.current.text}</p>
                      )}
                      {d.canWriteNotes && (
                        <button
                          type="button"
                          className={cx('mt-1 text-xs text-brand-700 hover:underline', TAP)}
                          onClick={() => setEditing({ row: r, kind: 'evidence' })}
                        >
                          {t('sus.monthly.editEvidence')}
                        </button>
                      )}
                    </td>
                    <td className="p-2">
                      {r.note.current ? (
                        <p className="text-xs">{r.note.current.text}</p>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                      {(d.canWriteNotes || r.note.versions.length > 0) && (
                        <button
                          type="button"
                          className={cx('mt-1 text-xs text-brand-700 hover:underline', TAP)}
                          onClick={() => setEditing({ row: r, kind: 'note' })}
                        >
                          {d.canWriteNotes ? t('sus.monthly.editNote') : t('sus.monthly.history')}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-slate-500">{t('sus.monthly.hint')}</p>
        </div>
      )}
      {editing && d && (
        <NoteDialog
          period={period}
          row={editing.row}
          kind={editing.kind}
          canWrite={d.canWriteNotes}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

function NoteDialog({
  period,
  row,
  kind,
  canWrite,
  onClose,
}: {
  period: string;
  row: Row;
  kind: SusReportNoteKind;
  canWrite: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const { formatDateTime } = usePrefs();
  const cell = kind === 'note' ? row.note : row.evidence;
  const [text, setText] = useState(cell.current?.text ?? '');
  const save = useMutation({
    mutationFn: () =>
      post('/sustainability/reports/monthly/notes', { period, rowKey: row.key, kind, text: text.trim() }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sus', 'monthly'] });
      toast(t('sus.common.saved'));
      onClose();
    },
    onError: (err) => toast(errorMessage(err), 'error'),
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title={`${t(kind === 'note' ? 'sus.monthly.cols.notes' : 'sus.monthly.evidenceTyped')} — ${row.labelAr}`}
    >
      {canWrite && (
        <>
          <Field label={t(kind === 'note' ? 'sus.monthly.cols.notes' : 'sus.monthly.evidenceTyped')}>
            <Textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
          <div className="mt-2 flex justify-end">
            <Button onClick={() => save.mutate()} loading={save.isPending}>
              {t('actions.save')}
            </Button>
          </div>
        </>
      )}
      {cell.versions.length > 0 && (
        <div className="mt-3">
          <div className="mb-1 text-xs font-medium text-slate-600">{t('sus.monthly.versions')}</div>
          <ul className="space-y-1 text-xs">
            {cell.versions.map((v) => (
              <li key={v.version} className="rounded bg-slate-50 p-2">
                <div className="text-slate-500">
                  {t('sus.monthly.versionBy', {
                    version: v.version,
                    name: v.byName,
                    at: formatDateTime(v.at),
                  })}
                </div>
                <div>{v.text || t('sus.monthly.withdrawn')}</div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Dialog>
  );
}
