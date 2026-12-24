import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { ItAssetType, ItChecklistItem, ItCodeItem, ItPriority, ItTargetHours } from '@eayni/shared';
import { get, put } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { Alert, Badge, Button, Card, Input, PageHeader, QueryError, Spinner, Textarea } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';

interface SettingItem {
  key: string;
  labelAr: string;
  descriptionAr: string;
  value: unknown;
  provisional: boolean;
}
interface ItSettings {
  canEdit: boolean;
  priorities: { code: ItPriority; labelAr: string }[];
  /** Procurement's purchase-request types, for the choice of the ones that count as IT devices (DECISIONS §32 Q13). */
  requestTypes: { code: string; nameAr: string; active: boolean }[];
  items: SettingItem[];
}

/**
 * «إعدادات التقنية» (plan §3.11): the IT manager's own values — empty until the owner gives them, and nothing is late on
 * an empty rule (DECISIONS §32). The executive and IT staff read them.
 */
export function ItSettingsPage() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['it', 'settings'], queryFn: () => get<ItSettings>('/it/settings') });
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  const s = q.data;
  const item = (key: string) => s.items.find((i) => i.key === key)!;
  return (
    <>
      <PageHeader title={t('it.settings.title')} subtitle={t('it.settings.subtitle')} />
      {!s.canEdit && <Alert kind="info">{t('it.settings.readOnly')}</Alert>}
      <div className="space-y-4">
        <TargetHours item={item('it.support.targetHours')} priorities={s.priorities} canEdit={s.canEdit} />
        <ChecklistEditor item={item('it.offboarding.checklist')} canEdit={s.canEdit} />
        {/* it2 [IT §7.3, closing note; DECISIONS §32 Q16, Q21] */}
        <AssetTypesEditor item={item('it.assetTypes')} canEdit={s.canEdit} />
        <DaysSetting item={item('it.assets.warrantyAlertDays')} canEdit={s.canEdit} />
        <PreventiveDays item={item('it.assets.preventiveIntervalDays')} types={(item('it.assetTypes').value ?? []) as ItAssetType[]} canEdit={s.canEdit} />
        {/* The owner's walk 2026-12-07, point 4 [DECISIONS §32 Q13] */}
        <RequestTypesSetting item={item('it.assets.deviceRequestTypes')} types={s.requestTypes} canEdit={s.canEdit} />
        <TextSetting item={item('it.assets.custodyAcknowledgmentAr')} canEdit={s.canEdit} />
        <KindsEditor item={item('it.subscriptions.kinds')} canEdit={s.canEdit} />
        <DaysSetting item={item('it.subscriptions.renewalAlertDays')} canEdit={s.canEdit} />
        {/* it3 [IT §7.4, §7.5, §7.6; DECISIONS §32 Q17, Q20, Q22–Q24] */}
        <CodeListEditor item={item('it.contracts.services')} canEdit={s.canEdit} />
        <DaysSetting item={item('it.contracts.renewalAlertDays')} canEdit={s.canEdit} />
        <CodeListEditor item={item('it.systems.kinds')} canEdit={s.canEdit} />
        <CodeListEditor item={item('it.outages.kinds')} canEdit={s.canEdit} />
        <BoolSetting item={item('it.infra.camerasOwnedByIt')} canEdit={s.canEdit} />
        {/* it5 [IT §7.5; DECISIONS §32 Q26, Q27] */}
        <BackupDays item={item('it.backups.expectedEveryDays')} canEdit={s.canEdit} />
        <DaysSetting item={item('it.accessReviews.everyDays')} canEdit={s.canEdit} />
      </div>
    </>
  );
}

function useSave(key: string) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (value: unknown) => put<ItSettings>(`/it/settings/${key}`, { value }),
    onSuccess: (next) => {
      qc.setQueryData(['it', 'settings'], next);
      qc.invalidateQueries({ queryKey: ['it', 'support'] });
      qc.invalidateQueries({ queryKey: ['it', 'assets'] });
      toast(t('it.settings.saved'));
    },
  });
}

function Head({ item }: { item: SettingItem }) {
  const { t } = useTranslation();
  return (
    <>
      {item.provisional && <Badge tone="amber">{t('it.settings.provisional')}</Badge>}
      {item.descriptionAr && <p className="mt-1 text-sm text-slate-600">{item.descriptionAr}</p>}
    </>
  );
}

function TargetHours({ item, priorities, canEdit }: { item: SettingItem; priorities: { code: ItPriority; labelAr: string }[]; canEdit: boolean }) {
  const { t } = useTranslation();
  const current = (item.value ?? {}) as ItTargetHours;
  const [values, setValues] = useState<Record<string, string>>(Object.fromEntries(priorities.map((p) => [p.code, current[p.code] ? String(current[p.code]) : ''])));
  const m = useSave(item.key);
  return (
    <Card title={item.labelAr}>
      <Head item={item} />
      {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {priorities.map((p) => (
          <label key={p.code} className="text-sm">
            <span className="mb-1 block text-slate-600">{p.labelAr}</span>
            <Input type="number" dir="ltr" inputMode="numeric" min="1" disabled={!canEdit} placeholder={t('it.settings.empty')} value={values[p.code] ?? ''} onChange={(e) => setValues({ ...values, [p.code]: e.target.value })} />
          </label>
        ))}
      </div>
      {canEdit && (
        <div className="mt-3">
          <Button loading={m.isPending} onClick={() => m.mutate(Object.fromEntries(priorities.map((p) => [p.code, values[p.code]?.trim() ? Number(values[p.code]) : null])))}>
            {t('actions.save')}
          </Button>
        </div>
      )}
    </Card>
  );
}

function ChecklistEditor({ item, canEdit }: { item: SettingItem; canEdit: boolean }) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<ItChecklistItem[]>((item.value ?? []) as ItChecklistItem[]);
  const m = useSave(item.key);
  const setRow = (i: number, next: Partial<ItChecklistItem>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...next } : r)));
  return (
    <Card title={item.labelAr}>
      <Head item={item} />
      {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
      <ul className="mt-3 space-y-2">
        {rows.map((r, i) => (
          <li key={i} className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 p-2 sm:grid-cols-[10rem_1fr_auto]">
            <Input dir="ltr" disabled={!canEdit} value={r.code} placeholder={t('it.settings.code')} onChange={(e) => setRow(i, { code: e.target.value })} />
            <Input disabled={!canEdit} value={r.labelAr} placeholder={t('it.settings.label')} onChange={(e) => setRow(i, { labelAr: e.target.value })} />
            <label className="inline-flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" disabled={!canEdit} checked={r.active} onChange={(e) => setRow(i, { active: e.target.checked })} />
              {t('it.settings.active')}
            </label>
          </li>
        ))}
      </ul>
      {canEdit && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setRows([...rows, { code: '', labelAr: '', active: true }])}>
            {t('it.settings.addItem')}
          </Button>
          <Button loading={m.isPending} onClick={() => m.mutate(rows)}>
            {t('actions.save')}
          </Button>
        </div>
      )}
    </Card>
  );
}

function Save({ m, onSave }: { m: ReturnType<typeof useSave>; onSave: () => void }) {
  const { t } = useTranslation();
  return (
    <Button loading={m.isPending} onClick={onSave}>
      {t('actions.save')}
    </Button>
  );
}

/** «نوع الجهاز» (IT §7.3, §7.6): «بنية تحتية» puts the type on the branch card. */
function AssetTypesEditor({ item, canEdit }: { item: SettingItem; canEdit: boolean }) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<ItAssetType[]>((item.value ?? []) as ItAssetType[]);
  const m = useSave(item.key);
  const setRow = (i: number, next: Partial<ItAssetType>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...next } : r)));
  return (
    <Card title={item.labelAr}>
      <Head item={item} />
      {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
      <ul className="mt-3 space-y-2">
        {rows.map((r, i) => (
          <li key={i} className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 p-2 sm:grid-cols-[10rem_1fr_auto_auto]">
            <Input dir="ltr" disabled={!canEdit} value={r.code} placeholder={t('it.settings.code')} onChange={(e) => setRow(i, { code: e.target.value })} />
            <Input disabled={!canEdit} value={r.labelAr} placeholder={t('it.settings.label')} onChange={(e) => setRow(i, { labelAr: e.target.value })} />
            <label className="inline-flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" disabled={!canEdit} checked={r.infra} onChange={(e) => setRow(i, { infra: e.target.checked })} />
              {t('it.settings.infra')}
            </label>
            <label className="inline-flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" disabled={!canEdit} checked={r.active} onChange={(e) => setRow(i, { active: e.target.checked })} />
              {t('it.settings.active')}
            </label>
          </li>
        ))}
      </ul>
      {canEdit && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setRows([...rows, { code: '', labelAr: '', infra: false, active: true }])}>
            {t('it.settings.addItem')}
          </Button>
          <Save m={m} onSave={() => m.mutate(rows)} />
        </div>
      )}
    </Card>
  );
}

/** One number of days — empty means no alert (DECISIONS §32 Q16, Q21). */
function DaysSetting({ item, canEdit }: { item: SettingItem; canEdit: boolean }) {
  const { t } = useTranslation();
  const [value, setValue] = useState(item.value ? String(item.value) : '');
  const m = useSave(item.key);
  return (
    <Card title={item.labelAr}>
      <Head item={item} />
      {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
      <div className="mt-3 flex max-w-xs items-end gap-2">
        <Input type="number" dir="ltr" inputMode="numeric" min="1" disabled={!canEdit} placeholder={t('it.settings.empty')} value={value} onChange={(e) => setValue(e.target.value)} aria-label={item.labelAr} />
        {canEdit && <Save m={m} onSave={() => m.mutate(value.trim() ? Number(value) : null)} />}
      </div>
    </Card>
  );
}

/** A text printed on a document (the custody form's acknowledgment — DECISIONS §52 ط); empty prints nothing. */
function TextSetting({ item, canEdit }: { item: SettingItem; canEdit: boolean }) {
  const [value, setValue] = useState(typeof item.value === 'string' ? item.value : '');
  const m = useSave(item.key);
  return (
    <Card title={item.labelAr}>
      <Head item={item} />
      {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
      <div className="mt-3 space-y-2">
        <Textarea rows={3} maxLength={1000} disabled={!canEdit} value={value} onChange={(e) => setValue(e.target.value)} aria-label={item.labelAr} />
        {canEdit && <Save m={m} onSave={() => m.mutate(value.trim())} />}
      </div>
    </Card>
  );
}

function PreventiveDays({ item, types, canEdit }: { item: SettingItem; types: ItAssetType[]; canEdit: boolean }) {
  const { t } = useTranslation();
  const current = (item.value ?? {}) as Record<string, number | null>;
  const active = types.filter((x) => x.active);
  const [values, setValues] = useState<Record<string, string>>(Object.fromEntries(active.map((x) => [x.code, current[x.code] ? String(current[x.code]) : ''])));
  const m = useSave(item.key);
  return (
    <Card title={item.labelAr}>
      <Head item={item} />
      {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {active.map((x) => (
          <label key={x.code} className="text-sm">
            <span className="mb-1 block text-slate-600">{x.labelAr}</span>
            <Input type="number" dir="ltr" inputMode="numeric" min="1" disabled={!canEdit} placeholder={t('it.settings.empty')} value={values[x.code] ?? ''} onChange={(e) => setValues({ ...values, [x.code]: e.target.value })} />
          </label>
        ))}
      </div>
      {canEdit && (
        <div className="mt-3">
          <Save m={m} onSave={() => m.mutate(Object.fromEntries(active.map((x) => [x.code, values[x.code]?.trim() ? Number(values[x.code]) : null])))} />
        </div>
      )}
    </Card>
  );
}

/** «النسخ الاحتياطي كل (أيام)» per system: a system without days is never «فائت» (Q26). */
function BackupDays({ item, canEdit }: { item: SettingItem; canEdit: boolean }) {
  const { t } = useTranslation();
  const systems = useQuery({ queryKey: ['it', 'systems', 'all'], queryFn: () => get<{ items: { _id: string; nameAr: string }[] }>('/it/systems') });
  const current = (item.value ?? {}) as Record<string, number>;
  const [values, setValues] = useState<Record<string, string>>(Object.fromEntries(Object.entries(current).map(([k, v]) => [k, String(v)])));
  const m = useSave(item.key);
  return (
    <Card title={item.labelAr}>
      <Head item={item} />
      {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
      {!systems.data?.items.length ? (
        <p className="mt-3 text-sm text-slate-500">{t('it.settings.noSystems')}</p>
      ) : (
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {systems.data.items.map((x) => (
            <label key={x._id} className="text-sm">
              <span className="mb-1 block text-slate-600">{x.nameAr}</span>
              <Input type="number" dir="ltr" inputMode="numeric" min="1" disabled={!canEdit} placeholder={t('it.settings.empty')} value={values[x._id] ?? ''} onChange={(e) => setValues({ ...values, [x._id]: e.target.value })} />
            </label>
          ))}
        </div>
      )}
      {canEdit && !!systems.data?.items.length && (
        <div className="mt-3">
          <Save m={m} onSave={() => m.mutate(Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim()).map(([k, v]) => [k, Number(v)])))} />
        </div>
      )}
    </Card>
  );
}

function KindsEditor({ item, canEdit }: { item: SettingItem; canEdit: boolean }) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<string[]>((item.value ?? []) as string[]);
  const m = useSave(item.key);
  return (
    <Card title={item.labelAr}>
      <Head item={item} />
      {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
      <ul className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {rows.map((r, i) => (
          <li key={i}>
            <Input disabled={!canEdit} value={r} placeholder={t('it.settings.label')} onChange={(e) => setRows(rows.map((x, j) => (j === i ? e.target.value : x)))} />
          </li>
        ))}
      </ul>
      {canEdit && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setRows([...rows, ''])}>
            {t('it.settings.addItem')}
          </Button>
          <Save m={m} onSave={() => m.mutate(rows.map((x) => x.trim()).filter(Boolean))} />
        </div>
      )}
    </Card>
  );
}

/** A list of codes with Arabic labels (services, system kinds, outage kinds): a code in use is turned off, not removed. */
function CodeListEditor({ item, canEdit }: { item: SettingItem; canEdit: boolean }) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<ItCodeItem[]>((item.value ?? []) as ItCodeItem[]);
  const m = useSave(item.key);
  const setRow = (i: number, next: Partial<ItCodeItem>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...next } : r)));
  return (
    <Card title={item.labelAr}>
      <Head item={item} />
      {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
      <ul className="mt-3 space-y-2">
        {rows.map((r, i) => (
          <li key={i} className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 p-2 sm:grid-cols-[10rem_1fr_auto]">
            <Input dir="ltr" disabled={!canEdit} value={r.code} placeholder={t('it.settings.code')} onChange={(e) => setRow(i, { code: e.target.value })} />
            <Input disabled={!canEdit} value={r.labelAr} placeholder={t('it.settings.label')} onChange={(e) => setRow(i, { labelAr: e.target.value })} />
            <label className="inline-flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" disabled={!canEdit} checked={r.active} onChange={(e) => setRow(i, { active: e.target.checked })} />
              {t('it.settings.active')}
            </label>
          </li>
        ))}
      </ul>
      {canEdit && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setRows([...rows, { code: '', labelAr: '', active: true }])}>
            {t('it.settings.addItem')}
          </Button>
          <Save m={m} onSave={() => m.mutate(rows)} />
        </div>
      )}
    </Card>
  );
}

/** A yes/no rule (cameras on the branch card only while they are IT's — IT §7.6 «إن كانت ضمن مسؤولية التقنية»). */
/** The purchase-request types whose receipts count as IT devices — empty until the owner names them (Q13). */
function RequestTypesSetting({ item, types, canEdit }: { item: SettingItem; types: ItSettings['requestTypes']; canEdit: boolean }) {
  const [value, setValue] = useState<string[]>(Array.isArray(item.value) ? (item.value as string[]) : []);
  const m = useSave(item.key);
  const shown = types.filter((x) => x.active || value.includes(x.code));
  return (
    <Card title={item.labelAr}>
      <Head item={item} />
      {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {shown.map((x) => (
          <label key={x.code} className="inline-flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" disabled={!canEdit} checked={value.includes(x.code)} onChange={(e) => setValue(e.target.checked ? [...value, x.code] : value.filter((c) => c !== x.code))} />
            {x.nameAr}
          </label>
        ))}
        {canEdit && <Save m={m} onSave={() => m.mutate(value)} />}
      </div>
    </Card>
  );
}

function BoolSetting({ item, canEdit }: { item: SettingItem; canEdit: boolean }) {
  const { t } = useTranslation();
  const [value, setValue] = useState(!!item.value);
  const m = useSave(item.key);
  return (
    <Card title={item.labelAr}>
      <Head item={item} />
      {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <label className="inline-flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" disabled={!canEdit} checked={value} onChange={(e) => setValue(e.target.checked)} />
          {t('it.settings.yes')}
        </label>
        {canEdit && <Save m={m} onSave={() => m.mutate(value)} />}
      </div>
    </Card>
  );
}
