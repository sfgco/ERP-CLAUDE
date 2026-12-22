import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get, patch, post, put } from '@/lib/api';
import { fieldErrorsFrom } from '@/lib/errors';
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
  Table,
  Td,
  Textarea,
} from '@/shared/ui';
import { Segmented } from '@/shared/ui/Segmented';
import { useToast } from '@/shared/ui/Toast';
import { CodeNumber } from './RegisterPage';
import {
  codingKeys,
  reasonOf,
  useCodingMeta,
  type EditorsAnswer,
  type RegistryAnswer,
  type RegistryRow,
} from './_data';

/**
 * «الترميز» [POL-ADM-001 «التصنيفات الجديدة»; DECISIONS §47 C1, C8, C9]: the registry of document types and
 * classifications. Its editors (`coding.registryEditors`, the Governance manager by default) add a classification and stop
 * or start one; a code is never edited or deleted, a used classification is not renamed. Governance and the executive
 * read it. The API enforces every rule; the screen only shows its answer.
 */
export function CodingSettingsPage() {
  const { t } = useTranslation();
  const meta = useCodingMeta();
  const registry = useQuery({
    queryKey: codingKeys.registry,
    queryFn: () => get<RegistryAnswer>('/coding/registry'),
    enabled: !!meta.data?.registry,
  });
  const [adding, setAdding] = useState(false);
  const [stopping, setStopping] = useState<RegistryRow | null>(null);
  const [renaming, setRenaming] = useState<RegistryRow | null>(null);

  if (meta.isLoading) return <Spinner />;
  if (meta.isError) return <QueryError error={meta.error} onRetry={() => meta.refetch()} />;
  if (!meta.data?.registry) return <Alert kind="warning">{t('coding.settings.noPlace')}</Alert>;
  if (registry.isLoading) return <Spinner />;
  if (registry.error || !registry.data)
    return <QueryError error={registry.error} onRetry={() => registry.refetch()} />;
  const { canEdit, items, types } = registry.data;
  const groups = [...new Set(items.map((r) => r.groupAr))];

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('coding.settings.title')}
        subtitle={canEdit ? t('coding.settings.subtitle') : t('coding.settings.subtitleRead')}
        actions={
          canEdit ? <Button onClick={() => setAdding(true)}>{t('coding.settings.add')}</Button> : undefined
        }
      />
      <Alert kind="info">{t('coding.settings.policyNote')}</Alert>
      <EditorsCard />
      {groups.map((g) => (
        <Card key={g} title={g}>
          <Table
            head={[
              t('coding.settings.code'),
              t('coding.settings.nameAr'),
              t('coding.settings.state'),
              t('coding.settings.used'),
              t('coding.settings.nameEn'),
              ...(canEdit ? [t('common.actions')] : []),
            ]}
          >
            {items
              .filter((r) => r.groupAr === g)
              .map((r) => (
                <ClassificationRow
                  key={r.code}
                  row={r}
                  canEdit={canEdit}
                  onStop={() => setStopping(r)}
                  onRename={() => setRenaming(r)}
                />
              ))}
          </Table>
        </Card>
      ))}
      {adding && <AddDialog types={types} onClose={() => setAdding(false)} />}
      {stopping && <StopDialog row={stopping} onClose={() => setStopping(null)} />}
      {renaming && <RenameDialog row={renaming} onClose={() => setRenaming(null)} />}
    </div>
  );
}

function useRefresh() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: codingKeys.registry });
    void qc.invalidateQueries({ queryKey: codingKeys.meta });
  };
}

function ClassificationRow({
  row,
  canEdit,
  onStop,
  onRename,
}: {
  row: RegistryRow;
  canEdit: boolean;
  onStop: () => void;
  onRename: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const refresh = useRefresh();
  const start = useMutation({
    mutationFn: () => post(`/coding/registry/${row.code}/activate`, {}),
    onSuccess: () => {
      toast(t('coding.settings.activated', { code: row.code }));
      refresh();
    },
    onError: (e) => toast(reasonOf(e), 'error'),
  });
  return (
    <tr>
      <Td>
        <CodeNumber value={row.code} />
      </Td>
      <Td>
        {row.nameAr}
        {row.seeded && (
          <span className="ms-2">
            <Badge tone="slate">{t('coding.settings.seeded')}</Badge>
          </span>
        )}
      </Td>
      <Td>
        <Badge tone={row.active ? 'green' : 'red'}>
          {row.active ? t('coding.settings.active') : t('coding.settings.inactive')}
        </Badge>
        {!row.active && row.deactivationNote && (
          <span className="mt-1 block text-xs text-slate-500">{row.deactivationNote}</span>
        )}
      </Td>
      <Td className="whitespace-nowrap">
        {row.used ? (
          <Badge tone="blue">{t('coding.settings.usedN', { n: row.used })}</Badge>
        ) : (
          t('coding.settings.unused')
        )}
      </Td>
      <Td>
        <bdi dir="ltr">{row.nameEn}</bdi>
        {row.approvalRef && (
          <span className="mt-1 block text-xs text-slate-500">
            {t('coding.settings.approvalRefShort', { ref: row.approvalRef })}
          </span>
        )}
      </Td>
      {canEdit && (
        <Td>
          <span className="flex flex-wrap gap-2">
            {row.active ? (
              <Button variant="secondary" onClick={onStop}>
                {t('coding.settings.deactivate')}
              </Button>
            ) : (
              <Button variant="secondary" loading={start.isPending} onClick={() => start.mutate()}>
                {t('coding.settings.activate')}
              </Button>
            )}
            {row.renamable && (
              <Button variant="ghost" onClick={onRename}>
                {t('coding.settings.rename')}
              </Button>
            )}
          </span>
        </Td>
      )}
    </tr>
  );
}

/** `coding.registryEditors`: the roles that manage the registry — changed by one of them only. */
function EditorsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: codingKeys.settings,
    queryFn: () => get<EditorsAnswer>('/coding/settings'),
  });
  const [value, setValue] = useState<string[]>([]);
  const [refusal, setRefusal] = useState('');
  useEffect(() => {
    if (q.data) setValue(q.data.registryEditors.value);
  }, [q.data]);
  const save = useMutation({
    mutationFn: () => put<EditorsAnswer>('/coding/settings/registryEditors', { value }),
    onSuccess: () => {
      setRefusal('');
      toast(t('coding.settings.saved'));
      void qc.invalidateQueries({ queryKey: codingKeys.settings });
      void qc.invalidateQueries({ queryKey: codingKeys.registry });
      void qc.invalidateQueries({ queryKey: codingKeys.meta });
    },
    onError: (e) => setRefusal(reasonOf(e)),
  });
  if (q.isLoading) return <Spinner />;
  if (q.error || !q.data) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  const s = q.data.registryEditors;
  const names = new Map(s.roles.map((r) => [r.code, r.nameAr]));
  return (
    <Card
      title={s.labelAr}
      actions={s.provisional ? <Badge tone="amber">{t('coding.settings.provisional')}</Badge> : null}
    >
      <p className="mb-3 text-sm text-slate-600">{s.descriptionAr}</p>
      {refusal && <Alert kind="error">{refusal}</Alert>}
      {q.data.canEdit ? (
        <>
          <fieldset className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
            <legend className="sr-only">{s.labelAr}</legend>
            {s.roles.map((r) => (
              <label key={r.code} className="flex min-h-11 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={value.includes(r.code)}
                  onChange={(e) => {
                    setRefusal('');
                    setValue((v) => (e.target.checked ? [...v, r.code] : v.filter((x) => x !== r.code)));
                  }}
                />
                {r.nameAr}
              </label>
            ))}
          </fieldset>
          <div className="mt-3 flex justify-end">
            <Button loading={save.isPending} onClick={() => save.mutate()}>
              {t('coding.settings.saveEditors')}
            </Button>
          </div>
        </>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {s.value.map((code) => (
            <li key={code}>
              <Badge tone="brand">{names.get(code) ?? code}</Badge>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** A new classification, under a known type or a new one (then with its group). */
function AddDialog({ types, onClose }: { types: RegistryAnswer['types']; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const refresh = useRefresh();
  const [mode, setMode] = useState<'existing' | 'new'>('existing');
  const [form, setForm] = useState({
    type: types[0]?.type ?? '',
    classification: '',
    nameAr: '',
    nameEn: '',
    groupAr: '',
    approvalRef: '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [refusal, setRefusal] = useState('');
  const setField = (k: keyof typeof form, v: string) => {
    setForm((f) => ({ ...f, [k]: v }));
    setErrors((e) => ({ ...e, [k]: '' }));
    setRefusal('');
  };
  const code = useMemo(
    () => `${form.type.trim().toUpperCase() || '…'}-${form.classification.trim().toUpperCase() || '…'}`,
    [form.type, form.classification],
  );
  const add = useMutation({
    mutationFn: () =>
      post('/coding/registry', {
        type: form.type,
        classification: form.classification,
        nameAr: form.nameAr,
        nameEn: form.nameEn,
        ...(mode === 'new' ? { groupAr: form.groupAr } : {}),
        ...(form.approvalRef.trim() ? { approvalRef: form.approvalRef } : {}),
      }),
    onSuccess: () => {
      toast(t('coding.settings.added', { code }));
      refresh();
      onClose();
    },
    onError: (e) => {
      setErrors(fieldErrorsFrom(e));
      setRefusal(reasonOf(e));
    },
  });
  return (
    <Dialog open onClose={onClose} title={t('coding.settings.add')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        {refusal && <Alert kind="error">{refusal}</Alert>}
        <Segmented
          value={mode}
          onChange={(v) => {
            setMode(v);
            setField('type', v === 'existing' ? (types[0]?.type ?? '') : '');
          }}
          items={[
            { key: 'existing', label: t('coding.settings.existingType') },
            { key: 'new', label: t('coding.settings.newType') },
          ]}
          label={t('coding.settings.typeMode')}
        />
        {mode === 'existing' ? (
          <Field label={t('coding.settings.type')} error={errors.type} required>
            <Select value={form.type} onChange={(e) => setField('type', e.target.value)}>
              {types.map((x) => (
                <option key={x.type} value={x.type}>
                  {x.groupAr} ({x.type})
                </option>
              ))}
            </Select>
          </Field>
        ) : (
          <>
            <Field
              label={t('coding.settings.type')}
              hint={t('coding.settings.codeHint')}
              error={errors.type}
              required
            >
              <Input
                dir="ltr"
                maxLength={3}
                value={form.type}
                onChange={(e) => setField('type', e.target.value)}
              />
            </Field>
            <Field label={t('coding.settings.group')} error={errors.groupAr} required>
              <Input value={form.groupAr} onChange={(e) => setField('groupAr', e.target.value)} />
            </Field>
          </>
        )}
        <Field
          label={t('coding.settings.classification')}
          hint={t('coding.settings.codeHint')}
          error={errors.classification}
          required
        >
          <Input
            dir="ltr"
            maxLength={3}
            value={form.classification}
            onChange={(e) => setField('classification', e.target.value)}
          />
        </Field>
        <p className="text-sm text-slate-600">
          {t('coding.settings.preview')} <CodeNumber value={code} />
        </p>
        <Field label={t('coding.settings.nameAr')} error={errors.nameAr} required>
          <Input value={form.nameAr} onChange={(e) => setField('nameAr', e.target.value)} />
        </Field>
        <Field label={t('coding.settings.nameEn')} error={errors.nameEn} required>
          <Input dir="ltr" value={form.nameEn} onChange={(e) => setField('nameEn', e.target.value)} />
        </Field>
        <Field label={t('coding.settings.approvalRef')} error={errors.approvalRef}>
          <Input value={form.approvalRef} onChange={(e) => setField('approvalRef', e.target.value)} />
        </Field>
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={add.isPending}>
            {t('coding.settings.add')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

function StopDialog({ row, onClose }: { row: RegistryRow; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const refresh = useRefresh();
  const [note, setNote] = useState('');
  const [refusal, setRefusal] = useState('');
  const stop = useMutation({
    mutationFn: () => post(`/coding/registry/${row.code}/deactivate`, note.trim() ? { note } : {}),
    onSuccess: () => {
      toast(t('coding.settings.deactivated', { code: row.code }));
      refresh();
      onClose();
    },
    onError: (e) => setRefusal(reasonOf(e)),
  });
  return (
    <Dialog open onClose={onClose} title={t('coding.settings.deactivateTitle', { code: row.code })}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          stop.mutate();
        }}
      >
        <Alert kind="warning">{t('coding.settings.deactivateHint')}</Alert>
        {refusal && <Alert kind="error">{refusal}</Alert>}
        <Field label={t('coding.settings.note')}>
          <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" variant="danger" loading={stop.isPending}>
            {t('coding.settings.deactivate')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

function RenameDialog({ row, onClose }: { row: RegistryRow; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const refresh = useRefresh();
  const [nameAr, setNameAr] = useState(row.nameAr);
  const [nameEn, setNameEn] = useState(row.nameEn);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [refusal, setRefusal] = useState('');
  const save = useMutation({
    mutationFn: () => patch(`/coding/registry/${row.code}`, { nameAr, nameEn }),
    onSuccess: () => {
      toast(t('coding.settings.saved'));
      refresh();
      onClose();
    },
    onError: (e) => {
      setErrors(fieldErrorsFrom(e));
      setRefusal(reasonOf(e));
    },
  });
  return (
    <Dialog open onClose={onClose} title={t('coding.settings.renameTitle', { code: row.code })}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Alert kind="info">{t('coding.settings.renameHint')}</Alert>
        {refusal && <Alert kind="error">{refusal}</Alert>}
        <Field label={t('coding.settings.nameAr')} error={errors.nameAr} required>
          <Input value={nameAr} onChange={(e) => setNameAr(e.target.value)} />
        </Field>
        <Field label={t('coding.settings.nameEn')} error={errors.nameEn} required>
          <Input dir="ltr" value={nameEn} onChange={(e) => setNameEn(e.target.value)} />
        </Field>
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={save.isPending}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}
