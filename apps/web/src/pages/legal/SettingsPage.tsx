import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { DEPARTMENT_NAMES_AR, LEGAL_SENDER_DEFAULT_NAMES_AR } from '@eayni/shared';
import { get, put } from '@/lib/api';
import { Alert, Badge, Button, Card, EmptyState, Field, Input, PageHeader, QueryError, Spinner, Textarea } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { useLegalMeta } from './_data';
import { reason } from './_ui';

interface SettingRow {
  key: string;
  labelAr: string;
  descriptionAr: string;
  value: unknown;
  provisional: boolean;
}
/** An active department of the org chart (Legal itself excluded), offered by its Arabic name; its code is stored. */
interface DepartmentOption {
  code: string;
  nameAr: string;
}

const lines = (s: string) =>
  s
    .split(/[\n,]/)
    .map((x) => x.trim())
    .filter(Boolean);
const asText = (key: string, v: unknown): string => {
  if (key === 'legal.senderDepartmentCodes') return '';
  if (Array.isArray(v)) return v.join('\n');
  if (key === 'legal.noReplyAlertDays') return '';
  return v === null || v === undefined ? '' : String(v);
};

/**
 * «الإدارات التي ترسل طلبات قانونية» (owner's walk 2026-12-07, point 1): a checkbox per active department by its Arabic
 * name, never a box of codes. A saved code that names no active department is listed by name so the manager sees it
 * leave on the next save.
 */
function DepartmentChecks({ options, picked, onChange, disabled, missing }: { options: DepartmentOption[]; picked: string[]; onChange: (codes: string[]) => void; disabled: boolean; missing: string[] }) {
  const { t } = useTranslation();
  if (!options.length) return <p className="text-sm text-slate-600">{t('legal.settings.noDepartments')}</p>;
  return (
    <fieldset>
      <legend className="mb-2 text-sm text-slate-600">{t('legal.settings.pickDepartments')}</legend>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {options.map((d) => (
          <label key={d.code} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm">
            <input type="checkbox" checked={picked.includes(d.code)} disabled={disabled} onChange={(e) => onChange(e.target.checked ? [...picked, d.code] : picked.filter((c) => c !== d.code))} />
            {d.nameAr}
          </label>
        ))}
      </div>
      {missing.length > 0 && <p className="mt-2 text-sm text-amber-700">{t('legal.settings.missingDepartments', { names: new Intl.ListFormat('ar', { type: 'conjunction' }).format(missing) })}</p>}
    </fieldset>
  );
}

function Editor({ row, canEdit, departments }: { row: SettingRow; canEdit: boolean; departments: DepartmentOption[] }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const days = (row.value ?? {}) as { normal?: number; urgent?: number };
  const [text, setText] = useState(asText(row.key, row.value));
  const [normal, setNormal] = useState(days.normal ? String(days.normal) : '');
  const [urgent, setUrgent] = useState(days.urgent ? String(days.urgent) : '');
  const [error, setError] = useState('');
  const saved = row.key === 'legal.senderDepartmentCodes' && Array.isArray(row.value) ? (row.value as string[]) : [];
  const known = new Set(departments.map((d) => d.code));
  const [picked, setPicked] = useState<string[]>(saved.filter((c) => known.has(c)));
  // A code saved before it left the options (e.g. «الإدارة التنفيذية» — DECISIONS §38.2) is named, then leaves on save.
  const missing = saved.filter((c) => !known.has(c)).map((c) => LEGAL_SENDER_DEFAULT_NAMES_AR[c] ?? (DEPARTMENT_NAMES_AR as Record<string, string>)[c] ?? t('legal.settings.unknownDepartment'));
  const valueOf = (): unknown => {
    if (row.key === 'legal.senderDepartmentCodes') return picked;
    if (row.key === 'legal.representativeEmails') return lines(text);
    if (row.key === 'legal.mailboxAddress') return text.trim();
    if (row.key === 'legal.maxAttachmentMb') return text.trim() ? Number(text) : null;
    return { ...(normal.trim() ? { normal: Number(normal) } : {}), ...(urgent.trim() ? { urgent: Number(urgent) } : {}) };
  };
  const save = useMutation({
    mutationFn: () => put(`/legal/settings/${row.key}`, { value: valueOf() }),
    onSuccess: () => {
      setError('');
      qc.invalidateQueries({ queryKey: ['legal'] });
      toast(t('legal.settings.saved'));
    },
    onError: (e) => setError(reason(e)),
  });
  return (
    <Card
      title={
        <span className="flex flex-wrap items-center gap-2">
          {row.labelAr} {row.provisional && <Badge tone="amber">{t('admin.settings.provisionalOwner')}</Badge>}
        </span>
      }
    >
      {row.descriptionAr && <p className="mb-2 text-sm text-slate-600">{row.descriptionAr}</p>}
      {error && <Alert kind="error">{error}</Alert>}
      {row.key === 'legal.noReplyAlertDays' ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Field label={t('legal.settings.daysNormal')}>
            <Input type="number" min={1} value={normal} onChange={(e) => setNormal(e.target.value)} disabled={!canEdit} placeholder={t('legal.settings.empty')} />
          </Field>
          <Field label={t('legal.settings.daysUrgent')}>
            <Input type="number" min={1} value={urgent} onChange={(e) => setUrgent(e.target.value)} disabled={!canEdit} placeholder={t('legal.settings.empty')} />
          </Field>
        </div>
      ) : row.key === 'legal.senderDepartmentCodes' ? (
        <DepartmentChecks options={departments} picked={picked} onChange={setPicked} disabled={!canEdit} missing={missing} />
      ) : row.key === 'legal.representativeEmails' ? (
        <Field label={t('legal.settings.onePerLine')}>
          <Textarea rows={3} dir="ltr" value={text} onChange={(e) => setText(e.target.value)} disabled={!canEdit} placeholder={t('legal.settings.empty')} />
        </Field>
      ) : (
        <Input dir="ltr" type={row.key === 'legal.maxAttachmentMb' ? 'number' : 'text'} value={text} onChange={(e) => setText(e.target.value)} disabled={!canEdit} placeholder={t('legal.settings.empty')} />
      )}
      {canEdit && (
        <div className="mt-2">
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            {t('actions.save')}
          </Button>
        </div>
      )}
    </Card>
  );
}

/**
 * «إعدادات الشؤون القانونية» [DECISIONS §33 Q5, Q14, Q20, Q21]: read by Legal, edited by the legal manager only. The help
 * texts come from the setting definitions and carry no internal reference (owner's walk 2026-12-07, point 2).
 */
export function LegalSettingsPage() {
  const { t } = useTranslation();
  const meta = useLegalMeta();
  const q = useQuery({ queryKey: ['legal', 'settings'], queryFn: () => get<{ canEdit: boolean; departments: DepartmentOption[]; items: SettingRow[] }>('/legal/settings'), enabled: !!meta.data?.officer });
  if (meta.isLoading) return <Spinner />;
  if (meta.isError) return <QueryError error={meta.error} onRetry={() => meta.refetch()} />;
  if (!meta.data!.officer) return <EmptyState title={meta.data!.noPlaceAr ?? t('legal.settings.noReach')} />;
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  return (
    <>
      <PageHeader title={t('legal.settings.title')} subtitle={q.data.canEdit ? t('legal.settings.subtitleManager') : t('legal.settings.subtitleOfficer')} />
      <div className="space-y-3">
        {q.data.items.map((row) => (
          <Editor key={`${row.key}:${JSON.stringify(row.value)}`} row={row} canEdit={q.data.canEdit} departments={q.data.departments} />
        ))}
      </div>
    </>
  );
}
