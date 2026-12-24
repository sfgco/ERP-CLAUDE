import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { PrcRequestType } from '@eayni/shared';
import { get, put } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { Alert, Badge, Button, Card, EmptyState, Field, Input, PageHeader, QueryError, Spinner, Textarea } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { sar, type PrcSettingRow, type PrcSettings } from './_data';
import { PRICES_KEY } from './_prices';
import { MoneyInput } from '../finance/_ui';

/**
 * «إعدادات المشتريات» (plan §3.10; DECISIONS §31): request types, units, the stage targets and — P2 — the quotes rule
 * and the direct-purchase ceiling (Q5, Q6). The Procurement manager
 * edits; Procurement's employees and the executive read. A type used on a request is deactivated, never removed. Every
 * value the owner has not given stays empty and «مؤقت حتى اعتماد المالك».
 */
export function PrcSettingsPage() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['procurement', 'settings'], queryFn: () => get<PrcSettings>('/procurement/settings') });
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  const s = q.data!;
  const row = (key: PrcSettingRow['key']) => s.items.find((i) => i.key === key)!;
  return (
    <>
      <PageHeader title={t('prc.settings.title')} subtitle={s.canEdit ? t('prc.settings.subtitleManager') : t('prc.settings.subtitleReader')} />
      <div className="space-y-4">
        <TypesCard row={row('procurement.requestTypes')} canEdit={s.canEdit} />
        <UnitsCard row={row('procurement.units')} canEdit={s.canEdit} />
        <TargetsCard row={row('procurement.stageTargetDays')} stages={s.targetStages} canEdit={s.canEdit} />
        <QuoteRulesCard row={row('procurement.quoteRules')} ceiling={row('procurement.directPurchaseCeilingHalalas')} canEdit={s.canEdit} />
        <SupplyCard rows={[row('procurement.deliveryAlertDays'), row('procurement.quoteExpiryAlertDays'), row('procurement.receiptTolerancePercent')]} buyer={row('procurement.buyerMayReceive')} canEdit={s.canEdit} />
        <InvoicingCard rows={[row('procurement.matchToleranceHalalas'), row('procurement.orderRequiredAboveHalalas')]} criteria={row('procurement.evaluationCriteria')} canEdit={s.canEdit} />
        <PricesCard markup={row('procurement.prices.markupPercent')} vat={row('procurement.prices.deliveryIncludesVat')} note={row('procurement.prices.indoorNote')} canEdit={s.canEdit} />
      </div>
    </>
  );
}

function useSave(key: string) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (value: unknown) => put<PrcSettings>(`/procurement/settings/${key}`, { value }),
    onSuccess: (next) => {
      qc.setQueryData(['procurement', 'settings'], next);
      qc.invalidateQueries({ queryKey: ['procurement', 'meta'] });
      qc.invalidateQueries({ queryKey: PRICES_KEY });
      toast(t('prc.settings.saved'));
    },
  });
}

function Head({ row }: { row: PrcSettingRow }) {
  const { t } = useTranslation();
  return (
    <span className="flex flex-wrap items-center gap-2">
      {row.labelAr}
      {row.provisional && <Badge tone="amber">{t('prc.settings.provisional')}</Badge>}
    </span>
  );
}

function TypesCard({ row, canEdit }: { row: PrcSettingRow; canEdit: boolean }) {
  const { t } = useTranslation();
  const stored = (row.value as PrcRequestType[]) ?? [];
  const [items, setItems] = useState<PrcRequestType[]>(stored);
  const save = useSave(row.key);
  const storedCodes = new Set(stored.map((x) => x.code));
  const upd = (i: number, next: Partial<PrcRequestType>) => setItems(items.map((x, j) => (j === i ? { ...x, ...next } : x)));
  return (
    <Card title={<Head row={row} />}>
      {row.descriptionAr && <p className="mb-2 text-xs text-slate-500">{row.descriptionAr}</p>}
      {save.isError && <Alert kind="error">{errorMessage(save.error)}</Alert>}
      <ul className="space-y-2">
        {items.map((x, i) => (
          <li key={i} className="grid grid-cols-1 items-end gap-2 rounded-lg border border-slate-200 p-2 sm:grid-cols-[10rem_1fr_auto_auto]">
            <Field label={t('prc.settings.code')}>
              <Input dir="ltr" value={x.code} disabled={!canEdit || storedCodes.has(x.code)} onChange={(e) => upd(i, { code: e.target.value })} />
            </Field>
            <Field label={t('prc.settings.nameAr')}>
              <Input value={x.nameAr} disabled={!canEdit} onChange={(e) => upd(i, { nameAr: e.target.value })} />
            </Field>
            <label className="inline-flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" checked={x.active} disabled={!canEdit} onChange={(e) => upd(i, { active: e.target.checked })} />
              {t('prc.settings.active')}
            </label>
            {canEdit && !storedCodes.has(x.code) && (
              <button type="button" className="min-h-11 text-xs text-red-700 hover:underline" onClick={() => setItems(items.filter((_, j) => j !== i))}>
                {t('actions.remove')}
              </button>
            )}
          </li>
        ))}
      </ul>
      {canEdit && (
        <div className="mt-3 flex flex-wrap justify-between gap-2">
          <Button type="button" variant="secondary" onClick={() => setItems([...items, { code: '', nameAr: '', active: true }])}>
            {t('prc.settings.addType')}
          </Button>
          <Button loading={save.isPending} onClick={() => save.mutate(items)}>
            {t('actions.save')}
          </Button>
        </div>
      )}
      {canEdit && <p className="mt-2 text-xs text-slate-500">{t('prc.settings.typesHint')}</p>}
    </Card>
  );
}

function UnitsCard({ row, canEdit }: { row: PrcSettingRow; canEdit: boolean }) {
  const { t } = useTranslation();
  const [text, setText] = useState(((row.value as string[]) ?? []).join('\u060C '));
  const save = useSave(row.key);
  return (
    <Card title={<Head row={row} />}>
      {row.descriptionAr && <p className="mb-2 text-xs text-slate-500">{row.descriptionAr}</p>}
      {save.isError && <Alert kind="error">{errorMessage(save.error)}</Alert>}
      <Field label={t('prc.settings.units')} hint={t('prc.settings.unitsHint')}>
        <Input value={text} disabled={!canEdit} onChange={(e) => setText(e.target.value)} />
      </Field>
      {canEdit && (
        <div className="mt-3 flex justify-end">
          <Button
            loading={save.isPending}
            onClick={() =>
              save.mutate(
                text
                  .split(/[\u060C,]/)
                  .map((x) => x.trim())
                  .filter(Boolean),
              )
            }
          >
            {t('actions.save')}
          </Button>
        </div>
      )}
    </Card>
  );
}

function TargetsCard({ row, stages, canEdit }: { row: PrcSettingRow; stages: { code: string; labelAr: string }[]; canEdit: boolean }) {
  const { t } = useTranslation();
  const stored = (row.value as Record<string, number>) ?? {};
  const [values, setValues] = useState<Record<string, string>>(Object.fromEntries(stages.map((s) => [s.code, stored[s.code] != null ? String(stored[s.code]) : ''])));
  const save = useSave(row.key);
  if (!stages.length) return <EmptyState title={row.labelAr} />;
  return (
    <Card title={<Head row={row} />}>
      {row.descriptionAr && <p className="mb-2 text-xs text-slate-500">{row.descriptionAr}</p>}
      {save.isError && <Alert kind="error">{errorMessage(save.error)}</Alert>}
      <div className="grid gap-3 sm:grid-cols-3">
        {stages.map((s) => (
          <Field key={s.code} label={s.labelAr} hint={t('prc.settings.daysHint')}>
            <Input dir="ltr" inputMode="numeric" value={values[s.code] ?? ''} disabled={!canEdit} onChange={(e) => setValues({ ...values, [s.code]: e.target.value })} />
          </Field>
        ))}
      </div>
      {canEdit && (
        <div className="mt-3 flex justify-end">
          <Button loading={save.isPending} onClick={() => save.mutate(Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim() !== '').map(([k, v]) => [k, Number(v)])))}>
            {t('actions.save')}
          </Button>
        </div>
      )}
      <p className="mt-2 text-xs text-slate-500">{t('prc.settings.targetsHint')}</p>
    </Card>
  );
}

/**
 * «عدد عروض الأسعار المطلوبة حسب القيمة» and «سقف الشراء المباشر» (Q5, Q6): empty until the owner gives them — one quote is
 * enough and every file says «قاعدة عدد العروض غير محددة». Rows read «from this total (with VAT), at least N quotes».
 */
function QuoteRulesCard({ row, ceiling, canEdit }: { row: PrcSettingRow; ceiling: PrcSettingRow; canEdit: boolean }) {
  const { t } = useTranslation();
  const stored = (row.value as { fromHalalas: number; minQuotes: number }[]) ?? [];
  const [rows, setRows] = useState<{ from: number | null; min: string }[]>(stored.map((r) => ({ from: r.fromHalalas, min: String(r.minQuotes) })));
  const [cap, setCap] = useState<number | null>((ceiling.value as number | null) ?? null);
  const save = useSave(row.key);
  const saveCap = useSave(ceiling.key);
  return (
    <Card title={<Head row={row} />}>
      {row.descriptionAr && <p className="mb-2 text-xs text-slate-500">{row.descriptionAr}</p>}
      {save.isError && <Alert kind="error">{errorMessage(save.error)}</Alert>}
      {!rows.length && <p className="mb-2 text-sm text-slate-600">{t('prc.settings.rulesEmpty')}</p>}
      <ul className="space-y-2">
        {rows.map((r, i) => (
          <li key={i} className="grid grid-cols-1 items-end gap-2 sm:grid-cols-3">
            <Field label={t('prc.settings.fromAmount')}>
              <MoneyInput value={r.from} disabled={!canEdit} onChange={(n) => setRows(rows.map((x, j) => (j === i ? { ...x, from: n } : x)))} />
            </Field>
            <Field label={t('prc.settings.minQuotes')}>
              <Input dir="ltr" inputMode="numeric" value={r.min} disabled={!canEdit} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, min: e.target.value } : x)))} />
            </Field>
            {canEdit && (
              <Button variant="secondary" onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                {t('actions.remove')}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {canEdit && (
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={() => setRows([...rows, { from: rows.length ? null : 0, min: '' }])}>
            {t('prc.settings.addRule')}
          </Button>
          <Button loading={save.isPending} onClick={() => save.mutate(rows.map((r) => ({ fromHalalas: r.from ?? 0, minQuotes: Number(r.min) })))}>
            {t('actions.save')}
          </Button>
        </div>
      )}
      <div className="mt-4 border-t border-slate-100 pt-3">
        <div className="mb-1 text-sm font-medium text-slate-700">
          <Head row={ceiling} />
        </div>
        <Field label={t('prc.settings.ceilingAmount')} hint={ceiling.descriptionAr}>
          <MoneyInput value={cap} disabled={!canEdit} onChange={setCap} />
        </Field>
        {saveCap.isError && <Alert kind="error">{errorMessage(saveCap.error)}</Alert>}
        {!canEdit && <p className="text-sm text-slate-600">{cap != null ? `${sar(cap)} ${t('common.currency')}` : t('prc.settings.ceilingEmpty')}</p>}
        {canEdit && (
          <div className="mt-2 flex justify-end">
            <Button loading={saveCap.isPending} onClick={() => saveCap.mutate(cap && cap > 0 ? cap : null)}>
              {t('actions.save')}
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}

/** P3 [DECISIONS §31 Q11, Q17, Q19]: alert days and the receipt tolerance (empty), and whether a buyer receives his order. */
function SupplyCard({ rows, buyer, canEdit }: { rows: PrcSettingRow[]; buyer: PrcSettingRow; canEdit: boolean }) {
  const { t } = useTranslation();
  return (
    <Card title={t('prc.settings.supply')}>
      <div className="space-y-3">
        {rows.map((r) => (
          <NumberSetting key={r.key} row={r} canEdit={canEdit} />
        ))}
        <BuyerSetting row={buyer} canEdit={canEdit} />
      </div>
    </Card>
  );
}
function NumberSetting({ row, canEdit }: { row: PrcSettingRow; canEdit: boolean }) {
  const { t } = useTranslation();
  const [v, setV] = useState(row.value == null ? '' : String(row.value));
  const save = useSave(row.key);
  return (
    <div className="border-b border-slate-100 pb-3 last:border-0">
      <Field label={row.labelAr} hint={row.descriptionAr}>
        <Input dir="ltr" inputMode="decimal" value={v} disabled={!canEdit} placeholder={t('prc.settings.ceilingEmpty')} onChange={(e) => setV(e.target.value)} />
      </Field>
      {row.provisional && <Badge tone="amber">{t('prc.settings.provisional')}</Badge>}
      {save.isError && <Alert kind="error">{errorMessage(save.error)}</Alert>}
      {canEdit && (
        <div className="mt-2 flex justify-end">
          <Button loading={save.isPending} onClick={() => save.mutate(v.trim() === '' ? null : Number(v))}>
            {t('actions.save')}
          </Button>
        </div>
      )}
    </div>
  );
}
function BuyerSetting({ row, canEdit }: { row: PrcSettingRow; canEdit: boolean }) {
  const { t } = useTranslation();
  const save = useSave(row.key);
  const on = row.value === true;
  return (
    <div>
      <div className="mb-1 text-sm font-medium text-slate-700">
        <Head row={row} />
      </div>
      {row.descriptionAr && <p className="mb-2 text-xs text-slate-500">{row.descriptionAr}</p>}
      <p className="text-sm text-slate-700">{on ? t('prc.settings.on') : t('prc.settings.off')}</p>
      {save.isError && <Alert kind="error">{errorMessage(save.error)}</Alert>}
      {canEdit && (
        <div className="mt-2 flex justify-end">
          <Button variant="secondary" loading={save.isPending} onClick={() => save.mutate(!on)}>
            {on ? t('prc.settings.turnOff') : t('prc.settings.turnOn')}
          </Button>
        </div>
      )}
    </div>
  );
}

/** P4 [DECISIONS §31 Q13, Q16, Q24]: the match tolerance and the order-required amount (empty), and the criteria list. */
function InvoicingCard({ rows, criteria, canEdit }: { rows: PrcSettingRow[]; criteria: PrcSettingRow; canEdit: boolean }) {
  const { t } = useTranslation();
  const [text, setText] = useState(((criteria.value as string[]) ?? []).join('\n'));
  const save = useSave(criteria.key);
  return (
    <Card title={t('prc.settings.invoicing')}>
      <div className="space-y-3">
        {rows.map((r) => (
          <NumberSetting key={r.key} row={r} canEdit={canEdit} />
        ))}
        <div>
          <div className="mb-1 text-sm font-medium text-slate-700">
            <Head row={criteria} />
          </div>
          {criteria.descriptionAr && <p className="mb-2 text-xs text-slate-500">{criteria.descriptionAr}</p>}
          <Field label={t('prc.settings.criteria')} hint={t('prc.settings.criteriaHint')}>
            <Textarea rows={4} value={text} disabled={!canEdit} onChange={(e) => setText(e.target.value)} />
          </Field>
          {save.isError && <Alert kind="error">{errorMessage(save.error)}</Alert>}
          {canEdit && (
            <div className="mt-2 flex justify-end">
              <Button
                loading={save.isPending}
                onClick={() =>
                  save.mutate(
                    text
                      .split('\n')
                      .map((x) => x.trim())
                      .filter(Boolean),
                  )
                }
              >
                {t('actions.save')}
              </Button>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}

/** DECISIONS §51: the markup of the minimum selling price, whether the delivery rates include VAT, the indoor list's note. */
function PricesCard({ markup, vat, note, canEdit }: { markup: PrcSettingRow; vat: PrcSettingRow; note: PrcSettingRow; canEdit: boolean }) {
  const { t } = useTranslation();
  const [text, setText] = useState(String(note.value ?? ''));
  const save = useSave(note.key);
  return (
    <Card title={t('prc.settings.prices')}>
      <div className="space-y-3">
        <NumberSetting row={markup} canEdit={canEdit} />
        <BuyerSetting row={vat} canEdit={canEdit} />
        <div className="border-t border-slate-100 pt-3">
          <Field label={note.labelAr} hint={note.descriptionAr}>
            <Textarea rows={3} value={text} disabled={!canEdit} placeholder={t('prc.settings.indoorNoteEmpty')} onChange={(e) => setText(e.target.value)} />
          </Field>
          {save.isError && <Alert kind="error">{errorMessage(save.error)}</Alert>}
          {canEdit && (
            <div className="mt-2 flex justify-end">
              <Button loading={save.isPending} onClick={() => save.mutate(text)}>
                {t('actions.save')}
              </Button>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
