import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get, post, put } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import {
  Alert,
  Badge,
  Button,
  Card,
  Dialog,
  Field,
  Input,
  PageHeader,
  QueryError,
  Select,
  Spinner,
  Textarea,
} from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { useOpsMeta } from './_data';
import { opsSettingKind } from './settingKinds';
import {
  DEFAULT_OPS_VISIT_PHOTO_FIELDS,
  OPS_VISIT_PHOTO_TITLE_AR,
  OPS_VISIT_TYPES,
  type OpsPhotoField,
  type OpsVisitType,
} from '@eayni/shared';

interface SettingRow {
  key: string;
  labelAr: string;
  descriptionAr: string;
  value: unknown;
  provisional: boolean;
  /** OR6: what the monthly report's areas may hold (the cities list) and its paper items (the price list's materials). */
  options?: { value: string; labelAr: string }[];
}
interface Team {
  _id: string;
  nameAr: string;
  active: boolean;
  leaderUserId: string | null;
  leaderName: string;
  members: { userId: string; fullNameAr: string }[];
}

/** إعدادات التشغيل والفرق [OPS §7; DECISIONS §28 Q5, Q10, Q12]: the manager edits; staff read. */
export function OpsSettingsPage() {
  const { t } = useTranslation();
  const s = useQuery({
    queryKey: ['ops', 'settings'],
    queryFn: () => get<{ canEdit: boolean; items: SettingRow[] }>('/ops/settings'),
  });
  const teams = useQuery({
    queryKey: ['ops', 'teams'],
    queryFn: () => get<{ canEdit: boolean; items: Team[] }>('/ops/teams'),
  });
  const [editing, setEditing] = useState<Team | 'new' | null>(null);
  return (
    <>
      <PageHeader title={t('ops.settings.title')} subtitle={t('ops.settings.subtitle')} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title={t('ops.settings.rules')}>
          {s.isError ? (
            <QueryError error={s.error} onRetry={() => s.refetch()} />
          ) : !s.data ? (
            <Spinner />
          ) : (
            <div className="space-y-4">
              {s.data.items.map((row) =>
                opsSettingKind(row.key) === 'areas' ? (
                  <AreasEditor key={row.key} row={row} canEdit={s.data.canEdit} />
                ) : opsSettingKind(row.key) === 'itemList' ? (
                  <ItemsEditor key={row.key} row={row} canEdit={s.data.canEdit} />
                ) : opsSettingKind(row.key) === 'photoFields' ? (
                  <PhotoFieldsEditor key={row.key} row={row} canEdit={s.data.canEdit} />
                ) : (
                  <SettingEditor key={row.key} row={row} canEdit={s.data.canEdit} />
                ),
              )}
            </div>
          )}
        </Card>
        <Card
          title={t('ops.settings.teams')}
          actions={
            teams.data?.canEdit ? (
              <Button onClick={() => setEditing('new')}>{t('ops.settings.newTeam')}</Button>
            ) : undefined
          }
        >
          {teams.isError ? (
            <QueryError error={teams.error} onRetry={() => teams.refetch()} />
          ) : !teams.data ? (
            <Spinner />
          ) : !teams.data.items.length ? (
            <p className="text-sm text-slate-500">{t('ops.settings.noTeams')}</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {teams.data.items.map((tm) => (
                <li key={tm._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div>
                    <div className="font-medium">
                      {tm.nameAr} {!tm.active && <Badge tone="slate">{t('ops.settings.inactive')}</Badge>}
                    </div>
                    <div className="text-xs text-slate-500">
                      {t('ops.settings.leader')}: {tm.leaderName || '—'} —{' '}
                      {tm.members.map((m) => m.fullNameAr).join(t('ops.common.sep'))}
                    </div>
                  </div>
                  {teams.data!.canEdit && (
                    <Button variant="secondary" onClick={() => setEditing(tm)}>
                      {t('actions.edit')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <div className="mt-4">
        <MaterialsCard />
      </div>
      {editing && <TeamDialog team={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function useSaveSetting(key: string) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (value: unknown) => put(`/ops/settings/${key}`, { value }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['ops'] });
      toast(t('ops.job.saved'));
    },
  });
}
function SettingHead({ row }: { row: SettingRow }) {
  const { t } = useTranslation();
  return (
    <>
      <div className="block text-sm font-medium">
        {row.labelAr} {row.provisional && <Badge tone="amber">{t('ops.settings.provisional')}</Badge>}
      </div>
      <p className="text-xs text-slate-500">{row.descriptionAr}</p>
    </>
  );
}

/**
 * «خانات التصوير في الزيارة لكل نوع» (OR10; DECISIONS §44 N11, Q43): for each visit type its fields, each with a name and
 * whether finishing needs it. Today's two fields stay (their names may change); a field added gets a code once saved.
 */
type PhotoFieldRow = OpsPhotoField;
function PhotoFieldsEditor({ row, canEdit }: { row: SettingRow; canEdit: boolean }) {
  const { t } = useTranslation();
  const save = useSaveSetting(row.key);
  const [value, setValue] = useState<Record<OpsVisitType, PhotoFieldRow[]>>(
    () => ({ ...DEFAULT_OPS_VISIT_PHOTO_FIELDS, ...((row.value ?? {}) as Partial<Record<OpsVisitType, PhotoFieldRow[]>>) }),
  );
  const set = (type: OpsVisitType, list: PhotoFieldRow[]) => setValue({ ...value, [type]: list });
  const nextKey = (list: PhotoFieldRow[]) => {
    let n = list.length + 1;
    while (list.some((f) => f.key === `field${n}`)) n += 1;
    return `field${n}`;
  };
  return (
    <div className="space-y-2 border-b border-slate-100 pb-3 last:border-0">
      <SettingHead row={row} />
      {OPS_VISIT_TYPES.map((type) => (
        <fieldset key={type} className="space-y-1 rounded-lg border border-slate-100 p-2">
          <legend className="px-1 text-sm font-medium">{OPS_VISIT_PHOTO_TITLE_AR[type]}</legend>
          {value[type].map((f, i) => (
            <div key={f.key} className="flex flex-wrap items-center gap-2">
              <Input
                aria-label={t('ops.settings.photoFieldName')}
                className="min-w-0 flex-1"
                disabled={!canEdit}
                value={f.labelAr}
                onChange={(e) => set(type, value[type].map((x, j) => (j === i ? { ...x, labelAr: e.target.value } : x)))}
              />
              <label className="flex items-center gap-1 text-xs text-slate-600">
                <input
                  type="checkbox"
                  disabled={!canEdit}
                  checked={f.required}
                  onChange={(e) => set(type, value[type].map((x, j) => (j === i ? { ...x, required: e.target.checked } : x)))}
                />
                {t('ops.settings.photoFieldRequired')}
              </label>
            </div>
          ))}
          {canEdit && (
            <Button
              variant="ghost"
              onClick={() => set(type, [...value[type], { key: nextKey(value[type]), labelAr: '', required: false }])}
            >
              {t('ops.settings.photoFieldAdd')}
            </Button>
          )}
        </fieldset>
      ))}
      {save.isError && <Alert kind="error">{errorMessage(save.error)}</Alert>}
      {canEdit && (
        <Button variant="secondary" disabled={save.isPending} onClick={() => save.mutate(value)}>
          {t('actions.save')}
        </Button>
      )}
    </div>
  );
}

interface Area {
  key: string;
  nameAr: string;
  active: boolean;
  cities: string[];
}
/**
 * «مناطق التقرير الشهري» (OR6; DECISIONS §44 Q27, Q48 reworded, O8): an area is added, renamed or stopped — a saved one is
 * never removed (the server refuses it) — and its cities are chosen from the cities list, each under one area only.
 */
function AreasEditor({ row, canEdit }: { row: SettingRow; canEdit: boolean }) {
  const { t } = useTranslation();
  const saved = listOf(row.value) as Area[];
  const [areas, setAreas] = useState<Area[]>(() =>
    saved.map((a) => ({ ...a, cities: [...(a.cities ?? [])] })),
  );
  const m = useSaveSetting(row.key);
  const savedKeys = new Set(saved.map((a) => a.key));
  const options = row.options ?? [];
  const holder = (city: string, self: string) => areas.find((a) => a.key !== self && a.cities.includes(city));
  const patch = (i: number, next: Partial<Area>) =>
    setAreas(areas.map((a, j) => (j === i ? { ...a, ...next } : a)));
  return (
    <div className="space-y-1.5 border-b border-slate-100 pb-3 last:border-0">
      <SettingHead row={row} />
      {!options.length && <p className="text-xs text-amber-700">{t('ops.settings.noCities')}</p>}
      <ul className="space-y-2">
        {areas.map((a, i) => (
          <li key={a.key} className="rounded-lg border border-slate-200 p-2">
            <div className="flex flex-wrap items-center gap-2">
              <Input
                className="min-w-0 flex-1"
                aria-label={t('ops.settings.areaName')}
                disabled={!canEdit}
                value={a.nameAr}
                onChange={(e) => patch(i, { nameAr: e.target.value })}
              />
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  disabled={!canEdit}
                  checked={a.active}
                  onChange={(e) => patch(i, { active: e.target.checked })}
                />
                {t('ops.settings.areaActive')}
              </label>
              {canEdit && !savedKeys.has(a.key) && (
                <button
                  type="button"
                  className="text-xs text-red-700 hover:underline"
                  onClick={() => setAreas(areas.filter((_, j) => j !== i))}
                >
                  {t('actions.remove')}
                </button>
              )}
            </div>
            {options.length > 0 && (
              <details className="mt-1">
                <summary className="min-h-8 cursor-pointer text-xs text-slate-600">
                  {t('ops.settings.areaCities')} ({a.cities.length})
                </summary>
                <div className="mt-1 grid grid-cols-2 gap-1 sm:grid-cols-3">
                  {options.map((o) => {
                    const other = holder(o.value, a.key);
                    return (
                      <label
                        key={o.value}
                        className={`flex min-h-9 items-center gap-2 text-xs ${other ? 'text-slate-400' : ''}`}
                      >
                        <input
                          type="checkbox"
                          disabled={!canEdit || !!other}
                          checked={a.cities.includes(o.value)}
                          onChange={(e) =>
                            patch(i, {
                              cities: e.target.checked
                                ? [...a.cities, o.value]
                                : a.cities.filter((c) => c !== o.value),
                            })
                          }
                        />
                        {o.labelAr}
                        {other && ` (${other.nameAr})`}
                      </label>
                    );
                  })}
                </div>
              </details>
            )}
          </li>
        ))}
      </ul>
      {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            onClick={() =>
              setAreas([
                ...areas,
                { key: `area_${Date.now().toString(36)}`, nameAr: '', active: true, cities: [] },
              ])
            }
          >
            {t('ops.settings.addArea')}
          </Button>
          <Button
            variant="secondary"
            disabled={m.isPending}
            onClick={() => m.mutate(areas.map((a) => ({ ...a, nameAr: a.nameAr.trim() })))}
          >
            {t('actions.save')}
          </Button>
        </div>
      )}
    </div>
  );
}

/** «أصناف الكرتون والورق» (OR6; DECISIONS §44 Q25): the price list's material items the row covers — empty until chosen. */
function ItemsEditor({ row, canEdit }: { row: SettingRow; canEdit: boolean }) {
  const { t } = useTranslation();
  const [ids, setIds] = useState<string[]>(() => listOf(row.value).map(String));
  const m = useSaveSetting(row.key);
  const options = row.options ?? [];
  return (
    <div className="space-y-1.5 border-b border-slate-100 pb-3 last:border-0">
      <SettingHead row={row} />
      {!options.length ? (
        <p className="text-xs text-slate-500">{t('ops.settings.noItems')}</p>
      ) : (
        <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
          {options.map((o) => (
            <label key={o.value} className="flex min-h-9 items-center gap-2 text-sm">
              <input
                type="checkbox"
                disabled={!canEdit}
                checked={ids.includes(o.value)}
                onChange={(e) =>
                  setIds(e.target.checked ? [...ids, o.value] : ids.filter((x) => x !== o.value))
                }
              />
              {o.labelAr}
            </label>
          ))}
        </div>
      )}
      {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
      {canEdit && options.length > 0 && (
        <Button variant="secondary" disabled={m.isPending} onClick={() => m.mutate(ids)}>
          {t('actions.save')}
        </Button>
      )}
    </div>
  );
}

function SettingEditor({ row, canEdit }: { row: SettingRow; canEdit: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const meta = useOpsMeta();
  const kind = opsSettingKind(row.key);
  const initial = (): string => {
    switch (kind) {
      case 'cities':
        return '';
      case 'boolean':
        return String(row.value === true);
      case 'numberList':
        return listOf(row.value).join(', ');
      case 'textList':
        return listOf(row.value).join('\n');
      default:
        return row.value === null || row.value === undefined ? '' : String(row.value);
    }
  };
  const [text, setText] = useState(initial);
  const [cities, setCities] = useState<Record<string, string>>(() =>
    kind === 'cities' && row.value && typeof row.value === 'object' && !Array.isArray(row.value)
      ? Object.fromEntries(
          Object.entries(row.value as Record<string, unknown>).map(([k, v]) => [k, listOf(v).join('\n')]),
        )
      : {},
  );
  const m = useMutation({
    mutationFn: () => {
      let value: unknown;
      if (kind === 'cities')
        value = Object.fromEntries(
          Object.entries(cities)
            .map(
              ([k, v]) =>
                [
                  k,
                  v
                    .split('\n')
                    .map((x) => x.trim())
                    .filter(Boolean),
                ] as const,
            )
            .filter(([, v]) => v.length),
        );
      else if (kind === 'boolean') value = text === 'true';
      else if (kind === 'numberList')
        value = text.trim()
          ? text
              .split(/[\u060C,\s]+/)
              .filter(Boolean)
              .map(Number)
          : null;
      else if (kind === 'textList')
        value = text
          .split('\n')
          .map((x) => x.trim())
          .filter(Boolean);
      else value = text.trim() ? Number(text) : null;
      return put(`/ops/settings/${row.key}`, { value });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['ops'] });
      toast(t('ops.job.saved'));
    },
  });
  const inputId = `ops-setting-${row.key}`;
  return (
    <div className="space-y-1.5 border-b border-slate-100 pb-3 last:border-0">
      <label htmlFor={kind === 'cities' ? undefined : inputId} className="block text-sm font-medium">
        {row.labelAr} {row.provisional && <Badge tone="amber">{t('ops.settings.provisional')}</Badge>}
      </label>
      <p className="text-xs text-slate-500">{row.descriptionAr}</p>
      {kind === 'cities' ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {meta.data?.regions.map((r) => (
            <Field key={r} label={r}>
              <Textarea
                rows={2}
                disabled={!canEdit}
                value={cities[r] ?? ''}
                onChange={(e) => setCities({ ...cities, [r]: e.target.value })}
                placeholder={t('ops.settings.citiesHint')}
              />
            </Field>
          ))}
        </div>
      ) : kind === 'boolean' ? (
        <Select id={inputId} disabled={!canEdit} value={text} onChange={(e) => setText(e.target.value)}>
          <option value="false">{t('ops.settings.off')}</option>
          <option value="true">{t('ops.settings.on')}</option>
        </Select>
      ) : kind === 'textList' ? (
        <Textarea
          id={inputId}
          rows={3}
          disabled={!canEdit}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t('ops.settings.listHint')}
        />
      ) : (
        <Input
          id={inputId}
          dir="ltr"
          disabled={!canEdit}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t('ops.settings.empty')}
        />
      )}
      {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
      {canEdit && (
        <Button variant="secondary" disabled={m.isPending} onClick={() => m.mutate()}>
          {t('actions.save')}
        </Button>
      )}
    </div>
  );
}

function TeamDialog({ team, onClose }: { team: Team | null; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const meta = useOpsMeta();
  const [nameAr, setName] = useState(team?.nameAr ?? '');
  const [leader, setLeader] = useState(team?.leaderUserId ?? '');
  const [members, setMembers] = useState<string[]>(team?.members.map((m) => m.userId) ?? []);
  const [active, setActive] = useState(team?.active ?? true);
  const m = useMutation({
    mutationFn: () => {
      const body = { nameAr, ...(leader ? { leaderUserId: leader } : {}), memberUserIds: members, active };
      return team ? put(`/ops/teams/${team._id}`, body) : post('/ops/teams', body);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['ops'] });
      onClose();
    },
  });
  return (
    <Dialog open onClose={onClose} title={team ? team.nameAr : t('ops.settings.newTeam')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        <Field label={t('ops.settings.teamName')} required>
          <Input value={nameAr} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('ops.settings.leader')}>
          <Select value={leader} onChange={(e) => setLeader(e.target.value)}>
            <option value="">—</option>
            {meta.data?.people.map((p) => (
              <option key={p.userId} value={p.userId}>
                {p.fullNameAr}
              </option>
            ))}
          </Select>
        </Field>
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium text-slate-700">{t('ops.settings.members')}</legend>
          {meta.data?.people.map((p) => (
            <label key={p.userId} className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={members.includes(p.userId)}
                onChange={(e) =>
                  setMembers(
                    e.target.checked ? [...members, p.userId] : members.filter((x) => x !== p.userId),
                  )
                }
              />
              {p.fullNameAr}
            </label>
          ))}
        </fieldset>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          {t('ops.settings.active')}
        </label>
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" disabled={m.isPending}>
            {t('actions.save')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

interface Material {
  code: string;
  nameAr: string;
  active: boolean;
}
/** «نوع المادة» — one list for every source (DECISIONS §28 Q8); a material with weights is deactivated, not removed. */
function MaterialsCard() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({
    queryKey: ['ops', 'materials'],
    queryFn: () => get<{ items: Material[]; canEdit: boolean }>('/ops/materials'),
  });
  const [draft, setDraft] = useState<Material[] | null>(null);
  const items = draft ?? q.data?.items ?? [];
  const [code, setCode] = useState('');
  const [nameAr, setNameAr] = useState('');
  const m = useMutation({
    mutationFn: () =>
      put('/ops/materials', {
        items: items.map((x) => ({ code: x.code, nameAr: x.nameAr, active: x.active })),
      }),
    onSuccess: () => {
      setDraft(null);
      qc.invalidateQueries({ queryKey: ['ops'] });
      toast(t('ops.job.saved'));
    },
  });
  if (!q.data) return null;
  const canEdit = q.data.canEdit;
  return (
    <Card title={t('ops.materials.title')}>
      <p className="mb-2 text-xs text-slate-500">{t('ops.materials.hint')}</p>
      <ul className="divide-y divide-slate-100 text-sm">
        {items.map((x, i) => (
          <li key={x.code} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
            <span>
              {x.nameAr}{' '}
              <span className="font-mono text-xs text-slate-500" dir="ltr">
                {x.code}
              </span>
            </span>
            <label className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                disabled={!canEdit}
                checked={x.active}
                onChange={(e) =>
                  setDraft(items.map((y, j) => (j === i ? { ...y, active: e.target.checked } : y)))
                }
              />
              {t('ops.materials.active')}
            </label>
          </li>
        ))}
      </ul>
      {canEdit && (
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Input
            dir="ltr"
            placeholder={t('ops.materials.code')}
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <Input
            placeholder={t('ops.materials.name')}
            value={nameAr}
            onChange={(e) => setNameAr(e.target.value)}
          />
          <Button
            variant="secondary"
            disabled={!code || !nameAr}
            onClick={() => (
              setDraft([...items, { code: code.trim(), nameAr: nameAr.trim(), active: true }]),
              setCode(''),
              setNameAr('')
            )}
          >
            {t('ops.materials.add')}
          </Button>
        </div>
      )}
      {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
      {canEdit && draft && (
        <Button className="mt-2" disabled={m.isPending} onClick={() => m.mutate()}>
          {t('actions.save')}
        </Button>
      )}
    </Card>
  );
}
