import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { OPS_RECEIPT_SOURCES, OPS_RECEIPT_SOURCE_AR, SUS_RECEIPT_SOURCE_AR } from '@eayni/shared';
import { api, get, post } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { riyadhToday } from '@/lib/dates';
import { useExportResources } from '@/lib/exportResources';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, DateInput, Dialog, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea, activeFilterCount } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { useToast } from '@/shared/ui/Toast';
import { useCanOpen } from '@/shared/layout/guards';
// Moved from the Sustainability folder in O2 (DECISIONS §28 Q8, Q19): the store and its pages are Operations'; the labels
// stay under `sus.*` (the form is «أوزان الجمعيات والمبادرات») and the Sustainability helpers are reused.
import { KIND_PATH, kg, query, receiptSourceLine, useSusMeta, type ReceiptCard } from '../sustainability/_data';
import { Attachments, FilesInput, useFiles } from '../sustainability/_ui';
import { SheetLabel, TAP_ROW } from './_ui';

/**
 * نموذج «أوزان الجمعيات والمبادرات <السنة>» [SUS §10]: filled by Operations staff after login (no public link — Q2); the
 * fixed address `/ops/weights/new` is the «رابط المخصص». The daily report lists the receipts and their weights; rows are
 * never edited — the Operations manager corrects one with a new row and a reason.
 */
interface Sources {
  title: string;
  entities: { _id: string; nameAr: string; region: string }[];
  initiatives: { _id: string; number: string; label: string; entityName: string; region: string; materialCodes: string[]; open: boolean }[];
  destruction: { _id: string; number: string; label: string; entityName: string; region: string; materialCodes: string[]; open: boolean }[];
}
type SourceType = 'initiative' | 'destruction' | 'entity';

function WeightLines({ lines, onChange, error }: { lines: Record<string, string>; onChange: (next: Record<string, string>) => void; error?: string }) {
  const { t } = useTranslation();
  const meta = useSusMeta();
  const [extra, setExtra] = useState('');
  const name = (code: string) => meta.data?.materials.find((m) => m.code === code)?.nameAr ?? code;
  const others = meta.data?.materials.filter((m) => m.active && !(m.code in lines)) ?? [];
  const total = Object.values(lines).reduce((s, v) => s + (Number(v) || 0), 0);
  return (
    <div className="space-y-2">
      <div className="text-sm font-medium text-slate-700">{t('sus.receipt.weights')}</div>
      {Object.keys(lines).map((code) => (
        <div key={code} className="flex items-center gap-2">
          <span className="w-28 shrink-0 text-sm">{name(code)}</span>
          <Input type="number" dir="ltr" inputMode="numeric" min="0" step="1" placeholder={t('sus.receipt.kg')} value={lines[code]} onChange={(e) => onChange({ ...lines, [code]: e.target.value })} />
        </div>
      ))}
      {others.length > 0 && (
        <div className="flex gap-2">
          <Select value={extra} onChange={(e) => setExtra(e.target.value)} aria-label={t('sus.receipt.addMaterial')}>
            <option value="">{t('sus.receipt.addMaterial')}</option>
            {others.map((m) => (
              <option key={m.code} value={m.code}>
                {m.nameAr}
              </option>
            ))}
          </Select>
          <Button variant="secondary" disabled={!extra} onClick={() => (onChange({ ...lines, [extra]: '' }), setExtra(''))}>
            {t('actions.create')}
          </Button>
        </div>
      )}
      {error && <p className="text-xs text-red-600">{error}</p>}
      <p className="text-sm text-slate-600">
        {t('sus.receipt.total')}: <span className="font-semibold tabular">{kg(total)}</span>
      </p>
    </div>
  );
}
const toLines = (lines: Record<string, string>) =>
  Object.entries(lines)
    .filter(([, v]) => Number(v) > 0)
    .map(([materialCode, v]) => ({ materialCode, weightKg: Number(v) }));

export function WeightsFormPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [sp] = useSearchParams();
  const sources = useQuery({ queryKey: ['sus', 'receipts', 'sources'], queryFn: () => get<Sources>('/ops/weights/sources') });
  const [type, setType] = useState<SourceType>((sp.get('type') as SourceType) || 'initiative');
  const [sourceId, setSourceId] = useState(sp.get('id') ?? '');
  const [receivedAt, setReceivedAt] = useState(riyadhToday());
  const [lines, setLines] = useState<Record<string, string>>({});
  const [photos, setPhotos] = useFiles();
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const options = type === 'entity' ? (sources.data?.entities.map((e) => ({ _id: e._id, label: `${e.nameAr} — ${e.region}`, materialCodes: [] as string[] })) ?? []) : (sources.data?.[type === 'initiative' ? 'initiatives' : 'destruction'].map((r) => ({ _id: r._id, label: `${r.label} (${r.entityName})`, materialCodes: r.materialCodes })) ?? []);
  const pick = (id: string) => {
    setSourceId(id);
    // The materials of the request are offered as the first lines; Operations add any other material received.
    setLines(Object.fromEntries((options.find((o) => o._id === id)?.materialCodes ?? []).map((c) => [c, ''])));
  };
  const save = useMutation({
    mutationFn: () => post<ReceiptCard>('/ops/weights', { sourceType: type, ...(type === 'entity' ? { entityId: sourceId } : { sourceId }), receivedAt, lines: toLines(lines), photoAttachmentIds: photos.map((p) => p.attachmentId), ...(notes.trim() ? { notes: notes.trim() } : {}) }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['sus'] });
      toast(t('sus.weights.saved', { number: r.number }));
      nav(`/ops/weights?from=${r.receivedOn}&to=${r.receivedOn}`);
    },
    onError: (err) => {
      setErrors(fieldErrorsFrom(err));
      toast(errorMessage(err), 'error');
    },
  });
  if (sources.isError) return <QueryError error={sources.error} onRetry={() => sources.refetch()} />;
  if (sources.isLoading || !sources.data) return <Spinner />;
  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title={sources.data.title} subtitle={t('sus.weights.formSubtitle')} />
      <Card>
        <div className="space-y-3">
          <Field label={t('sus.weights.source')} required>
            <div className="flex flex-wrap gap-2" role="tablist">
              {(['initiative', 'destruction', 'entity'] as const).map((k) => (
                <Button key={k} variant={k === type ? 'primary' : 'secondary'} role="tab" aria-selected={k === type} onClick={() => (setType(k), setSourceId(''), setLines({}))}>
                  {OPS_RECEIPT_SOURCE_AR[k]}
                </Button>
              ))}
            </div>
          </Field>
          <Field label={SUS_RECEIPT_SOURCE_AR[type]} required error={errors.sourceId ?? errors.entityId}>
            <Select value={sourceId} onChange={(e) => pick(e.target.value)}>
              <option value="">{t('sus.common.choose')}</option>
              {options.map((o) => (
                <option key={o._id} value={o._id}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('sus.receipt.date')} required error={errors.receivedAt}>
            <DateInput max={riyadhToday()} value={receivedAt} onChange={(e) => setReceivedAt(e.target.value)} />
          </Field>
          <WeightLines lines={lines} onChange={setLines} error={errors.lines} />
          <Field label={t('sus.receipt.photos')}>
            <FilesInput files={photos} onChange={setPhotos} label={t('sus.receipt.addPhoto')} />
          </Field>
          <Field label={t('sus.common.notes')}>
            <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          {/* On a phone the bar stays at the bottom while the form scrolls (DECISIONS §46 M1, M2). */}
          <FormActions>
            <Link to="/ops/weights">
              <Button variant="secondary" className="max-md:w-full">
                {t('sus.weights.daily')}
              </Button>
            </Link>
            <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!sourceId || !toLines(lines).length}>
              {t('sus.weights.submit')}
            </Button>
          </FormActions>
        </div>
      </Card>
    </div>
  );
}

type MaterialKg = { materialCode: string; materialName: string; kg: number };
/** `countedKg`: what the row adds to the totals — the receipt, or the chosen material's kilograms. */
type DailyRow = ReceiptCard & { countedKg: number };
interface Daily {
  items: DailyRow[];
  /** Live receipts of the whole filter; the rows shown stop at a thousand (`truncated`). */
  total: number;
  totalKg: number;
  byMaterial: MaterialKg[];
  bySource: { sourceType: string; labelAr: string; receipts: number; kg: number; byMaterial: MaterialKg[] }[];
  /** Corrected rows shown on request; they are in no total. */
  corrected: number;
  truncated: boolean;
  can: { add: boolean; correct: boolean; export: boolean };
}
const tonFormat = new Intl.NumberFormat('ar-SA-u-nu-latn', { maximumFractionDigits: 3 });

/**
 * The page's export [OPS §5, §6; DECISIONS §44 N6 — Q31–Q35]: the core export builder with the page's own filters. The
 * file carries what the page shows — a row for each receipt, a column for each material received in the period — and
 * the rest is offered in «الحقول المصدَّرة». The column «صُحّح بسجل أحدث» goes with the box that shows those rows.
 */
const DAILY_EXPORT = 'ops.weights.daily';
const OFFERED_ONLY = ['sourceLabel', 'at', 'notes', 'correctionReason'];
function DailyExport({ filters, materials }: { filters: Record<string, string>; materials: string[] }) {
  const { t } = useTranslation();
  const toast = useToast();
  const resources = useExportResources();
  const def = resources.data?.items.find((r) => r.resource === DAILY_EXPORT);
  const withCorrected = filters.includeCorrected === 'true';
  const [picked, setPicked] = useState<string[] | null>(null);
  const [open, setOpen] = useState(false);
  const offered = (def?.fields ?? []).filter((x) => x.key !== 'corrected');
  const chosen = picked ?? offered.filter((x) => (x.key.startsWith('m:') ? materials.includes(x.key.slice(2)) : !OFFERED_ONLY.includes(x.key))).map((x) => x.key);
  const fields = (def?.fields ?? []).filter((x) => (x.key === 'corrected' ? withCorrected : chosen.includes(x.key))).map((x) => x.key);
  const download = useMutation({
    mutationFn: async (format: 'xlsx' | 'pdf') => {
      const { includeCorrected: _box, ...rest } = filters;
      const body = { resource: DAILY_EXPORT, fields, filters: { ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v)), ...(withCorrected ? { includeCorrected: true } : {}) }, format, limit: 5000 };
      const res = await api<Response>('/export', { method: 'POST', body, raw: true });
      const blob = await res.blob();
      const url = URL.createObjectURL(format === 'pdf' ? new Blob([blob], { type: 'text/html' }) : blob);
      if (format === 'pdf') window.open(url, '_blank', 'noopener');
      else {
        const a = document.createElement('a');
        a.href = url;
        a.download = `daily-weights-${filters.from}-${filters.to}.xlsx`;
        a.click();
      }
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  if (!def) return null;
  return (
    <div className="mb-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-600">{t('sus.weights.exportHint')}</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" aria-expanded={open} onClick={() => setOpen(!open)}>
            {t('sus.weights.exportFields', { n: fields.length })}
          </Button>
          <Button variant="secondary" loading={download.isPending && download.variables === 'xlsx'} disabled={!chosen.length || download.isPending} onClick={() => download.mutate('xlsx')}>
            {t('ops.reports.excel')}
          </Button>
          <Button variant="secondary" loading={download.isPending && download.variables === 'pdf'} disabled={!chosen.length || download.isPending} onClick={() => download.mutate('pdf')}>
            {t('ops.reports.pdf')}
          </Button>
        </div>
      </div>
      {open && (
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-slate-100 pt-3">
          {offered.map((x) => (
            <label key={x.key} className={`flex items-center gap-1 text-sm ${TAP_ROW}`}>
              <input type="checkbox" checked={chosen.includes(x.key)} onChange={(e) => setPicked(e.target.checked ? [...chosen, x.key] : chosen.filter((k) => k !== x.key))} />
              {x.labelAr}
            </label>
          ))}
          {withCorrected && (
            <label className={`flex items-center gap-1 text-sm text-slate-500 ${TAP_ROW}`}>
              <input type="checkbox" checked disabled />
              {t('sus.receipt.corrected')}
            </label>
          )}
        </div>
      )}
    </div>
  );
}
export function DailyWeightsPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const canOpen = useCanOpen();
  const meta = useSusMeta();
  const [sp, setSp] = useSearchParams();
  const today = riyadhToday();
  const ton = (v: number) => `${tonFormat.format(v / 1000)} ${t('sus.units.ton')}`;
  const f = { from: sp.get('from') ?? today, to: sp.get('to') ?? today, region: sp.get('region') ?? '', materialCode: sp.get('materialCode') ?? '', sourceType: sp.get('sourceType') ?? '', includeCorrected: sp.get('includeCorrected') ?? '' };
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(sp);
    if (v) next.set(k, v);
    else next.delete(k);
    if (!next.get('from')) next.set('from', f.from);
    if (!next.get('to')) next.set('to', f.to);
    setSp(next, { replace: true });
  };
  const q = useQuery({ queryKey: ['sus', 'receipts', f], queryFn: () => get<Daily>(`/ops/weights${query({ ...f, includeCorrected: f.includeCorrected === 'true' ? true : undefined })}`) });
  const [fixing, setFixing] = useState<ReceiptCard | null>(null);
  const [open, setOpen] = useState<ReceiptCard | null>(null);
  // With a material chosen the page speaks of that material alone: its lines, its kilograms, its totals (DECISIONS §44 N6).
  const chosenMaterial = f.materialCode ? (meta.data?.materials.find((m) => m.code === f.materialCode)?.nameAr ?? f.materialCode) : '';
  // Every source of the one store (Q8): Sustainability records open their page; Sales and CS records open the Operations request.
  const link = (r: ReceiptCard) => (r.sourceType === 'entity' || !r.sourceId ? null : r.sourceType === 'initiative' || r.sourceType === 'destruction' ? `/sustainability/${KIND_PATH[r.sourceType]}/${r.sourceId}` : `/ops/requests/${r.sourceType}/${r.sourceId}`);
  // QA-c OPS-2 [OPS §7; SUS §10]: the Operations request opens for Operations' readers; Sustainability reads its number.
  const sourceCell = (r: ReceiptCard) => {
    const to = link(r);
    const label = receiptSourceLine(r);
    if (!to) return OPS_RECEIPT_SOURCE_AR.entity;
    return canOpen(to) ? <Link className="text-brand-700 hover:underline" to={to}>{label}</Link> : label;
  };
  return (
    <>
      <PageHeader
        title={t('sus.weights.dailyTitle')}
        subtitle={t('sus.weights.dailySubtitle')}
        actions={
          q.data?.can.add && (
            <Link to="/ops/weights/new">
              <Button>{t('sus.weights.new')}</Button>
            </Link>
          )
        }
      />
      {/* On a phone the filters fold behind one filter button; today's period is not counted as a filter (DECISIONS §46 M1, M2). */}
      <FilterBar
        className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-5"
        active={activeFilterCount(f, { ignore: ['includeCorrected'], defaults: { from: today, to: today } })}
        // Clearing empties the sheet's filters; the box under the table that shows the corrected rows stays as set.
        onClear={() => setSp(new URLSearchParams({ from: today, to: today, ...(f.includeCorrected ? { includeCorrected: f.includeCorrected } : {}) }), { replace: true })}
      >
        <SheetLabel label={t('sus.reports.from')}>
          <DateInput aria-label={t('sus.reports.from')} value={f.from} onChange={(e) => set('from', e.target.value)} />
        </SheetLabel>
        <SheetLabel label={t('sus.reports.to')}>
          <DateInput aria-label={t('sus.reports.to')} value={f.to} onChange={(e) => set('to', e.target.value)} />
        </SheetLabel>
        <Select value={f.sourceType} onChange={(e) => set('sourceType', e.target.value)} aria-label={t('sus.weights.source')}>
          <option value="">{t('sus.weights.allSources')}</option>
          {OPS_RECEIPT_SOURCES.map((k) => (
            <option key={k} value={k}>
              {OPS_RECEIPT_SOURCE_AR[k]}
            </option>
          ))}
        </Select>
        <Select value={f.region} onChange={(e) => set('region', e.target.value)} aria-label={t('sus.common.region')}>
          <option value="">{t('sus.common.allRegions')}</option>
          {meta.data?.regions.map((x) => <option key={x}>{x}</option>)}
        </Select>
        <Select value={f.materialCode} onChange={(e) => set('materialCode', e.target.value)} aria-label={t('sus.common.material')}>
          <option value="">{t('sus.common.allMaterials')}</option>
          {meta.data?.materials.map((m) => (
            <option key={m.code} value={m.code}>
              {m.nameAr}
            </option>
          ))}
        </Select>
      </FilterBar>
      {q.data?.can.export && <DailyExport filters={f} materials={q.data.byMaterial.map((m) => m.materialCode)} />}
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          {chosenMaterial && <Alert kind="info">{t('sus.weights.materialOnly', { name: chosenMaterial })}</Alert>}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
              <div className="text-xs text-slate-500">{t('sus.weights.totalReceived')}</div>
              <div className="text-xl font-bold tabular">{kg(q.data.totalKg)}</div>
              <div className="text-sm text-slate-600 tabular">{ton(q.data.totalKg)}</div>
              <div className="text-xs text-slate-500">{t('sus.weights.receipts', { n: q.data.total })}</div>
            </div>
            {q.data.byMaterial.map((m) => (
              <div key={m.materialCode} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
                <div className="text-xs text-slate-500">{m.materialName}</div>
                <div className="text-xl font-bold tabular">{kg(m.kg)}</div>
                <div className="text-sm text-slate-600 tabular">{ton(m.kg)}</div>
              </div>
            ))}
          </div>
          {q.data.bySource.length > 0 && (
            <section aria-label={t('sus.weights.bySource')}>
              <h2 className="mb-2 text-sm font-semibold text-slate-700">{t('sus.weights.bySource')}</h2>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                {q.data.bySource.map((s) => (
                  <div key={s.sourceType} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
                    <div className="text-xs text-slate-500">{s.labelAr}</div>
                    <div className="text-lg font-bold tabular">{kg(s.kg)}</div>
                    <div className="text-sm text-slate-600 tabular">{ton(s.kg)}</div>
                    <div className="text-xs text-slate-500">{t('sus.weights.receipts', { n: s.receipts })}</div>
                  </div>
                ))}
              </div>
            </section>
          )}
          {q.data.truncated && <Alert kind="info">{t('sus.weights.truncated', { shown: q.data.items.length, n: q.data.total })}</Alert>}
          {q.data.corrected > 0 && <Alert kind="info">{t('sus.weights.correctedShown', { n: q.data.corrected })}</Alert>}
          {!q.data.items.length ? (
            <EmptyState title={t('sus.weights.empty')} />
          ) : (
            <Table primary={[0, 1, 3, 6]} head={[t('sus.receipt.date'), t('sus.weights.number'), t('sus.weights.source'), t('sus.common.entity'), t('sus.common.region'), t('sus.receipt.weights'), t('sus.receipt.total'), t('sus.weights.by'), '']}>
              {q.data.items.map((r) => (
                <tr key={r._id} className={r.corrected ? 'opacity-60' : ''}>
                  <Td className="tabular">{formatDate(r.receivedOn)}</Td>
                  <Td>
                    <button type="button" className="font-medium text-brand-700 hover:underline tabular" onClick={() => setOpen(r)}>
                      {r.number}
                    </button>
                    {r.corrected && <Badge tone="amber">{t('sus.receipt.corrected')}</Badge>}
                  </Td>
                  <Td>{sourceCell(r)}</Td>
                  <Td>{r.entityName}</Td>
                  <Td>{r.region}</Td>
                  <Td>
                    {(f.materialCode ? r.lines.filter((l) => l.materialCode === f.materialCode) : r.lines).map((l) => `${l.materialName}: ${kg(l.weightKg)}`).join(' · ')}
                  </Td>
                  <Td className="font-semibold tabular">{kg(r.countedKg)}</Td>
                  <Td>{r.byName}</Td>
                  <Td>
                    {q.data!.can.correct && !r.corrected && (
                      <Button variant="secondary" onClick={() => setFixing(r)}>
                        {t('sus.weights.correct')}
                      </Button>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
          )}
          <label className={`flex items-center gap-2 text-sm text-slate-600 ${TAP_ROW}`}>
            <input type="checkbox" checked={f.includeCorrected === 'true'} onChange={(e) => set('includeCorrected', e.target.checked ? 'true' : '')} />
            {t('sus.weights.showCorrected')}
          </label>
        </div>
      )}
      {open && (
        <Dialog open onClose={() => setOpen(null)} title={`${t('sus.weights.number')} ${open.number}`}>
          <div className="space-y-2 text-sm">
            <p>{[formatDate(open.receivedOn), open.entityName, open.region].filter(Boolean).join(' — ')}</p>
            <ul>
              {open.lines.map((l) => (
                <li key={l.materialCode} className="flex justify-between">
                  <span>{l.materialName}</span>
                  <span className="tabular">{kg(l.weightKg)}</span>
                </li>
              ))}
            </ul>
            {open.notes && <p className="text-slate-600">{open.notes}</p>}
            {open.correctionReason && <Alert kind="info">{`${t('sus.receipt.correction')}: ${open.correctionReason}`}</Alert>}
            <Attachments ids={open.photoAttachmentIds} labelKey="sus.receipt.photo" />
            <div className="flex justify-end">
              <Button variant="secondary" onClick={() => setOpen(null)}>
                {t('actions.close')}
              </Button>
            </div>
          </div>
        </Dialog>
      )}
      {fixing && <CorrectDialog receipt={fixing} onClose={() => setFixing(null)} />}
    </>
  );
}

function CorrectDialog({ receipt, onClose }: { receipt: ReceiptCard; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [receivedAt, setReceivedAt] = useState(receipt.receivedOn);
  const [lines, setLines] = useState<Record<string, string>>(Object.fromEntries(receipt.lines.map((l) => [l.materialCode, String(l.weightKg)])));
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () => post(`/ops/weights/${receipt._id}/correct`, { receivedAt, lines: toLines(lines), reason: reason.trim(), ...(receipt.notes ? { notes: receipt.notes } : {}) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sus'] });
      toast(t('sus.common.saved'));
      onClose();
    },
    onError: (err) => {
      setErrors(fieldErrorsFrom(err));
      toast(errorMessage(err), 'error');
    },
  });
  return (
    <Dialog open onClose={onClose} title={`${t('sus.weights.correct')} — ${receipt.number}`}>
      <div className="space-y-3">
        <Alert kind="info">{t('sus.weights.correctHint')}</Alert>
        <Field label={t('sus.receipt.date')} required error={errors.receivedAt}>
          <DateInput max={riyadhToday()} value={receivedAt} onChange={(e) => setReceivedAt(e.target.value)} />
        </Field>
        <WeightLines lines={lines} onChange={setLines} error={errors.lines} />
        <Field label={t('sus.receipt.correction')} required error={errors.reason}>
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={reason.trim().length < 3 || !toLines(lines).length}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}
