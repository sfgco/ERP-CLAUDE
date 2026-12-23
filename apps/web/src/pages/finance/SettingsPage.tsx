import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { FIN_APPROVER_ROLES, FIN_PAYEE_KINDS, FIN_SOURCE_TYPES, FIN_STATEMENT_PERIODS } from '@eayni/shared';
import { get, post, put } from '@/lib/api';
import { fieldErrorsFrom } from '@/lib/errors';
import { Alert, Badge, Button, Card, EmptyState, Field, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea, cx } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { FileUploader } from '@/shared/files/FileUploader';
import { finError, useFinMeta, type CostCentre, type FinDepartment, type FinSettingRow } from './_data';
import { MoneyInput, TAP, TAP_ROW } from './_ui';

type Cell = string | number | boolean | null | string[];
type Item = Record<string, Cell>;
interface Column {
  key: string;
  kind: 'code' | 'text' | 'ltr' | 'bool' | 'select' | 'percent' | 'money' | 'multi';
  options?: { value: string; label: string }[];
}

/** The list settings and their columns; a code is typed once and never changed afterwards (records keep it). */
function useColumns(): Record<string, { columns: Column[]; blank: Item }> {
  const { t } = useTranslation();
  const payee = FIN_PAYEE_KINDS.map((k) => ({ value: k, label: t(`fin.settings.payeeKinds.${k}`) }));
  const roles = FIN_APPROVER_ROLES.map((r) => ({ value: r, label: t(`fin.settings.approverRoles.${r}`) }));
  const kinds = FIN_SOURCE_TYPES.map((k) => ({ value: k, label: t(`fin.settings.sourceTypes.${k}`) }));
  return {
    'finance.requestTypes': { columns: [{ key: 'code', kind: 'code' }, { key: 'nameAr', kind: 'text' }, { key: 'payeeKind', kind: 'select', options: payee }, { key: 'invoiceRequired', kind: 'bool' }, { key: 'active', kind: 'bool' }], blank: { code: '', nameAr: '', payeeKind: 'supplier', invoiceRequired: false, active: true } },
    'finance.expenseTypes': { columns: [{ key: 'code', kind: 'code' }, { key: 'nameAr', kind: 'text' }, { key: 'externalCode', kind: 'ltr' }, { key: 'active', kind: 'bool' }], blank: { code: '', nameAr: '', externalCode: '', active: true } },
    'finance.taxCategories': { columns: [{ key: 'code', kind: 'code' }, { key: 'nameAr', kind: 'text' }, { key: 'rateBp', kind: 'percent' }, { key: 'standardCode', kind: 'ltr' }, { key: 'active', kind: 'bool' }], blank: { code: '', nameAr: '', rateBp: 0, standardCode: '', active: true } },
    'finance.payingAccounts': { columns: [{ key: 'code', kind: 'code' }, { key: 'labelAr', kind: 'text' }, { key: 'active', kind: 'bool' }], blank: { code: '', labelAr: '', active: true } },
    'finance.authorityMatrix': { columns: [{ key: 'kinds', kind: 'multi', options: kinds }, { key: 'ceilingHalalas', kind: 'money' }, { key: 'role', kind: 'select', options: roles }], blank: { kinds: [], ceilingHalalas: null, role: 'finance_manager' } },
  };
}

function CellInput({ c, value, onChange, disabled, locked }: { c: Column; value: Cell; onChange: (next: Cell) => void; disabled: boolean; locked: boolean }) {
  const { t } = useTranslation();
  if (c.kind === 'bool') return <input type="checkbox" checked={!!value} disabled={disabled} onChange={(e) => onChange(e.target.checked)} aria-label={t(`fin.settings.columns.${c.key}`)} />;
  if (c.kind === 'select')
    return (
      <Select value={String(value ?? '')} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {c.options?.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>
    );
  if (c.kind === 'multi') {
    const picked = Array.isArray(value) ? value : [];
    return (
      <div className="flex min-w-48 flex-col gap-1 text-xs">
        {picked.length === 0 && <span className="text-slate-500">{t('fin.settings.everyKind')}</span>}
        {c.options?.map((o) => (
          <label key={o.value} className={`flex items-center gap-2 ${TAP_ROW}`}>
            <input type="checkbox" disabled={disabled} checked={picked.includes(o.value)} onChange={(e) => onChange(e.target.checked ? [...picked, o.value] : picked.filter((x) => x !== o.value))} /> {o.label}
          </label>
        ))}
      </div>
    );
  }
  if (c.kind === 'money') return <MoneyInput value={typeof value === 'number' ? value : null} onChange={onChange} disabled={disabled} />;
  if (c.kind === 'percent') return <Input dir="ltr" inputMode="decimal" disabled={disabled} value={typeof value === 'number' ? String(value / 100) : ''} onChange={(e) => onChange(/^\d+(\.\d{1,2})?$/.test(e.target.value) ? Math.round(Number(e.target.value) * 100) : 0)} />;
  return <Input dir={c.kind === 'text' ? undefined : 'ltr'} disabled={disabled || (c.kind === 'code' && locked)} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} />;
}

function RowsEditor({ row, columns, blank, onSave, saving }: { row: FinSettingRow; columns: Column[]; blank: Item; onSave: (value: unknown) => void; saving: boolean }) {
  const { t } = useTranslation();
  const stored = (row.value as Item[]) ?? [];
  const [items, setItems] = useState<Item[]>(stored);
  const [dirty, setDirty] = useState(false);
  const change = (next: Item[]) => {
    setItems(next);
    setDirty(true);
  };
  const storedCodes = new Set(stored.map((x) => x.code).filter(Boolean));
  const hasCode = columns.some((c) => c.kind === 'code');
  return (
    <div className="space-y-2">
      {items.length === 0 ? (
        <p className="text-sm text-slate-500">{t('fin.settings.emptyList')}</p>
      ) : (
        <Table head={[...columns.map((c) => t(`fin.settings.columns.${c.key}`)), '']}>
          {items.map((it, i) => (
            <tr key={i}>
              {columns.map((c) => (
                <Td key={c.key}>
                  <CellInput c={c} value={it[c.key]} disabled={!row.canEdit} locked={storedCodes.has(it.code)} onChange={(v) => change(items.map((x, j) => (j === i ? { ...x, [c.key]: v } : x)))} />
                </Td>
              ))}
              <Td>
                {row.canEdit && (!hasCode || !storedCodes.has(it.code)) && (
                  <button type="button" className={cx('text-xs text-red-700 hover:underline', TAP)} onClick={() => change(items.filter((_, j) => j !== i))}>
                    {t('actions.remove')}
                  </button>
                )}
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {row.canEdit && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" onClick={() => change([...items, { ...blank }])}>
            {t('fin.settings.addRow')}
          </Button>
          {dirty && (
            <Button type="button" loading={saving} onClick={() => onSave(items)}>
              {t('actions.save')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function ScalarEditor({ row, departments, onSave, saving }: { row: FinSettingRow; departments: FinDepartment[]; onSave: (value: unknown) => void; saving: boolean }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<unknown>(row.value);
  const [text, setText] = useState(Array.isArray(row.value) ? (row.value as number[]).join(', ') : row.value === null || row.value === undefined ? '' : String(row.value));
  const [dirty, setDirty] = useState(false);
  const touch = (next: unknown) => {
    setDraft(next);
    setDirty(true);
  };
  const saveButton = row.canEdit && dirty && (
    <Button type="button" loading={saving} onClick={() => onSave(draft)}>
      {t('actions.save')}
    </Button>
  );
  if (row.key === 'finance.sod') {
    // `issuerMayCollect` absent = on [DECISIONS §30 Q6].
    const v = (draft as { reviewerMayPay: boolean; issuerMayCollect?: boolean }) ?? { reviewerMayPay: true };
    return (
      <div className="space-y-2">
        <label className={`flex items-center gap-2 text-sm ${TAP_ROW}`}>
          <input type="checkbox" disabled={!row.canEdit} checked={v.reviewerMayPay} onChange={(e) => touch({ ...v, reviewerMayPay: e.target.checked })} /> {t('fin.settings.reviewerMayPay')}
        </label>
        <label className={`flex items-center gap-2 text-sm ${TAP_ROW}`}>
          <input type="checkbox" disabled={!row.canEdit} checked={v.issuerMayCollect !== false} onChange={(e) => touch({ ...v, issuerMayCollect: e.target.checked })} /> {t('fin.settings.issuerMayCollect')}
        </label>
        {saveButton}
      </div>
    );
  }
  if (row.key === 'finance.sellerProfile') {
    // «البيانات الرسمية للجمعية» [FIN §7 ب; DECISIONS §30 Q10]: typed here by the Finance manager, never in the code.
    const v = (draft as Record<string, string>) ?? {};
    const fields = [
      ['legalNameAr', 'rtl'],
      ['legalNameEn', 'ltr'],
      ['vatNumber', 'ltr'],
      ['crNumber', 'ltr'],
      ['nationalAddress', 'rtl'],
      ['phone', 'ltr'],
      ['email', 'ltr'],
    ] as const;
    // R6 [DECISIONS §39, §42 Q14]: the logo the documents print; without one they print the committed lockup.
    const stored = row.logo && row.logo.attachmentId === v.logoAttachmentId ? row.logo : null;
    const dropLogo = () => {
      const next = { ...v };
      delete next.logoAttachmentId;
      touch(next);
    };
    return (
      <div className="space-y-2">
        <div className="grid gap-2 sm:grid-cols-2">
          {fields.map(([k, dir]) => (
            <Field key={k} label={t(`fin.settings.seller.${k}`)}>
              <Input
                dir={dir}
                disabled={!row.canEdit}
                value={v[k] ?? ''}
                onChange={(e) => {
                  const next = { ...v, [k]: e.target.value };
                  if (!e.target.value.trim()) delete next[k];
                  touch(next);
                }}
              />
            </Field>
          ))}
        </div>
        <Field label={t('fin.settings.seller.logo')} hint={t('fin.settings.seller.logoHint')}>
          <div className="flex flex-wrap items-center gap-3">
            {stored ? (
              <img src={stored.dataUri} alt={t('fin.settings.seller.logoAlt')} className="h-14 max-w-full rounded border border-slate-200 bg-white object-contain p-1" />
            ) : v.logoAttachmentId ? (
              <span className="text-sm text-amber-700">{t('fin.settings.seller.logoPending')}</span>
            ) : (
              <span className="text-sm text-slate-500">{t('fin.settings.seller.logoDefault')}</span>
            )}
            {row.canEdit && <FileUploader label={v.logoAttachmentId ? t('fin.settings.seller.logoReplace') : t('fin.settings.seller.logoUpload')} onUploaded={(a) => touch({ ...v, logoAttachmentId: a.attachmentId })} />}
            {row.canEdit && v.logoAttachmentId && (
              <Button type="button" variant="secondary" onClick={dropLogo}>
                {t('fin.settings.seller.logoRemove')}
              </Button>
            )}
          </div>
        </Field>
        {saveButton}
      </div>
    );
  }
  if (row.key === 'finance.statementPeriods') {
    const v = (draft as Record<string, string>) ?? {};
    return (
      <div className="space-y-2">
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {departments.map((d) => (
            <Field key={d._id} label={d.nameAr}>
              <Select
                disabled={!row.canEdit}
                value={v[d.code] ?? ''}
                onChange={(e) => {
                  const next = { ...v };
                  if (e.target.value) next[d.code] = e.target.value;
                  else delete next[d.code];
                  touch(next);
                }}
              >
                <option value="">{t('fin.settings.noStatement')}</option>
                {FIN_STATEMENT_PERIODS.map((p) => (
                  <option key={p} value={p}>
                    {t(`fin.statements.periods.${p}`)}
                  </option>
                ))}
              </Select>
            </Field>
          ))}
        </div>
        {saveButton}
      </div>
    );
  }
  if (typeof row.value === 'boolean')
    return (
      <div className="space-y-2">
        <label className={`flex items-center gap-2 text-sm ${TAP_ROW}`}>
          <input type="checkbox" disabled={!row.canEdit} checked={!!draft} onChange={(e) => touch(e.target.checked)} /> {t('common.yes')}
        </label>
        {saveButton}
      </div>
    );
  if (row.key === 'finance.custodyCeilingHalalas')
    return (
      <div className="flex max-w-xs flex-col gap-2">
        <MoneyInput value={typeof draft === 'number' ? draft : null} disabled={!row.canEdit} onChange={touch} />
        {saveButton}
      </div>
    );
  // F7 [DECISIONS §30 Q7]: the credit-note reasons, one per line — empty until the owner approves them («مؤقت»).
  if (row.key === 'finance.creditNoteReasons') {
    const lines = Array.isArray(draft) ? (draft as string[]) : [];
    return (
      <div className="flex max-w-md flex-col gap-2">
        <Textarea
          rows={4}
          disabled={!row.canEdit}
          defaultValue={lines.join('\n')}
          placeholder={t('fin.settings.reasonsList')}
          onChange={(e) =>
            touch(
              e.target.value
                .split('\n')
                .map((x) => x.trim())
                .filter(Boolean),
            )
          }
        />
        {saveButton}
      </div>
    );
  }
  if (Array.isArray(row.value))
    return (
      <div className="flex max-w-xs flex-col gap-2">
        <Input
          dir="ltr"
          disabled={!row.canEdit}
          value={text}
          placeholder={t('fin.settings.daysList')}
          onChange={(e) => {
            setText(e.target.value);
            touch(
              e.target.value
                .split(/[,\u060C\s]+/)
                .filter(Boolean)
                .map(Number)
                .filter((n) => Number.isInteger(n)),
            );
          }}
        />
        {saveButton}
      </div>
    );
  return (
    <div className="flex max-w-xs flex-col gap-2">
      <Input
        dir="ltr"
        inputMode="numeric"
        disabled={!row.canEdit}
        value={text}
        placeholder={t('fin.settings.notSet')}
        onChange={(e) => {
          setText(e.target.value);
          touch(e.target.value.trim() === '' ? null : Number(e.target.value));
        }}
      />
      {saveButton}
    </div>
  );
}

/**
 * «إعدادات المالية» [FIN §3, §4, §6, §12; DECISIONS §29]: the Finance manager edits the lists; the authority matrix and
 * the limits are the executive's alone; the system admin has no hand here. Whatever the owner has not decided is empty.
 */
export function FinSettingsPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const meta = useFinMeta();
  const lists = useColumns();
  const allowed = !!meta.data && (meta.data.finance || meta.data.executive);
  const q = useQuery({ queryKey: ['finance', 'settings'], queryFn: () => get<{ items: FinSettingRow[] }>('/finance/settings'), enabled: allowed });
  const centres = useQuery({ queryKey: ['finance', 'cost-centres'], queryFn: () => get<{ items: CostCentre[]; canEdit: boolean }>('/finance/cost-centres'), enabled: allowed });
  const [error, setError] = useState<string>();
  const [version, setVersion] = useState(0);
  const [centre, setCentre] = useState({ code: '', nameAr: '', externalCode: '' });
  const save = useMutation({
    mutationFn: (v: { key: string; value: unknown }) => put(`/finance/settings/${v.key}`, { value: v.value }),
    onSuccess: async () => {
      toast(t('actions.save'));
      setError(undefined);
      await qc.invalidateQueries({ queryKey: ['finance'] });
      setVersion((n) => n + 1);
    },
    onError: (e) => setError([finError(e), ...Object.values(fieldErrorsFrom(e))].join(' — ')),
  });
  const refreshCentres = () => {
    toast(t('actions.save'));
    setError(undefined);
    setCentre({ code: '', nameAr: '', externalCode: '' });
    qc.invalidateQueries({ queryKey: ['finance'] });
  };
  const sync = useMutation({ mutationFn: () => post('/finance/cost-centres/sync'), onSuccess: refreshCentres, onError: (e) => setError(finError(e)) });
  const addCentre = useMutation({ mutationFn: () => post('/finance/cost-centres', { code: centre.code.trim(), nameAr: centre.nameAr.trim(), externalCode: centre.externalCode.trim() || undefined }), onSuccess: refreshCentres, onError: (e) => setError(finError(e)) });
  const editCentre = useMutation({ mutationFn: (c: CostCentre) => put(`/finance/cost-centres/${c._id}`, { code: c.code, nameAr: c.nameAr, departmentId: c.departmentId, externalCode: c.externalCode ?? '', active: c.active }), onSuccess: refreshCentres, onError: (e) => setError(finError(e)) });
  if (meta.isLoading) return <Spinner />;
  if (meta.isError) return <QueryError error={meta.error} onRetry={() => meta.refetch()} />;
  if (!allowed) return <EmptyState title={t('fin.settings.noReach')} />;
  return (
    <>
      <PageHeader
        title={t('fin.settings.title')}
        subtitle={t('fin.settings.subtitle')}
        actions={
          <Link to="/financial-requests/delegates">
            <Button variant="secondary">{t('fin.delegates.title')}</Button>
          </Link>
        }
      />
      <div className="space-y-4">
        {error && <Alert kind="error">{error}</Alert>}
        {q.isError ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : q.isLoading ? (
          <Spinner />
        ) : (
          q.data?.items.map((row) => (
            <Card
              key={`${row.key}:${version}`}
              title={row.labelAr}
              actions={
                <span className="flex flex-wrap gap-1">
                  {row.provisional && <Badge tone="amber">{t('fin.settings.provisional')}</Badge>}
                  <Badge tone={row.owner === 'executive' ? 'brand' : 'slate'}>{t(`fin.settings.owners.${row.owner}`)}</Badge>
                </span>
              }
            >
              {row.descriptionAr && <p className="mb-3 text-xs text-slate-500">{row.descriptionAr}</p>}
              {lists[row.key] ? (
                <RowsEditor row={row} columns={lists[row.key].columns} blank={lists[row.key].blank} saving={save.isPending} onSave={(value) => save.mutate({ key: row.key, value })} />
              ) : (
                <ScalarEditor row={row} departments={meta.data?.allDepartments ?? []} saving={save.isPending} onSave={(value) => save.mutate({ key: row.key, value })} />
              )}
            </Card>
          ))
        )}
        <Card
          title={t('fin.settings.costCentres')}
          actions={
            centres.data?.canEdit && (
              <Button variant="secondary" loading={sync.isPending} onClick={() => sync.mutate()}>
                {t('fin.settings.syncCentres')}
              </Button>
            )
          }
        >
          <p className="mb-3 text-xs text-slate-500">{t('fin.settings.costCentresHint')}</p>
          {centres.isError ? (
            <QueryError error={centres.error} onRetry={() => centres.refetch()} />
          ) : !centres.data?.items.length ? (
            <p className="text-sm text-slate-500">{t('fin.settings.emptyList')}</p>
          ) : (
            <Table head={[t('fin.settings.columns.code'), t('fin.settings.columns.nameAr'), t('fin.fields.department'), t('fin.settings.columns.externalCode'), t('fin.settings.columns.active')]}>
              {centres.data.items.map((c) => (
                <tr key={c._id}>
                  <Td className="font-mono text-xs">
                    <span dir="ltr">{c.code}</span>
                  </Td>
                  <Td>{c.nameAr}</Td>
                  <Td className="text-xs">{c.departmentAr || '—'}</Td>
                  <Td className="text-xs">
                    <span dir="ltr">{c.externalCode || '—'}</span>
                  </Td>
                  <Td>
                    <input type="checkbox" checked={c.active !== false} disabled={!centres.data.canEdit || editCentre.isPending} onChange={(e) => editCentre.mutate({ ...c, active: e.target.checked })} aria-label={t('fin.settings.columns.active')} />
                  </Td>
                </tr>
              ))}
            </Table>
          )}
          {centres.data?.canEdit && (
            <form
              className="mt-3 grid items-end gap-2 sm:grid-cols-4"
              onSubmit={(e) => {
                e.preventDefault();
                addCentre.mutate();
              }}
            >
              <Field label={t('fin.settings.columns.code')} required>
                <Input dir="ltr" value={centre.code} onChange={(e) => setCentre((s) => ({ ...s, code: e.target.value }))} required />
              </Field>
              <Field label={t('fin.settings.columns.nameAr')} required>
                <Input value={centre.nameAr} onChange={(e) => setCentre((s) => ({ ...s, nameAr: e.target.value }))} required />
              </Field>
              <Field label={t('fin.settings.columns.externalCode')}>
                <Input dir="ltr" value={centre.externalCode} onChange={(e) => setCentre((s) => ({ ...s, externalCode: e.target.value }))} />
              </Field>
              <Button type="submit" variant="secondary" loading={addCentre.isPending}>
                {t('fin.settings.addCentre')}
              </Button>
            </form>
          )}
        </Card>
      </div>
    </>
  );
}
