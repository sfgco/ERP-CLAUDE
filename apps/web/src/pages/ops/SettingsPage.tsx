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

interface SettingRow {
  key: string;
  labelAr: string;
  descriptionAr: string;
  value: unknown;
  provisional: boolean;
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
              {s.data.items.map((row) => (
                <SettingEditor key={row.key} row={row} canEdit={s.data.canEdit} />
              ))}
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
