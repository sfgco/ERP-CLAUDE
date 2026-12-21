import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Lock } from 'lucide-react';
import { MKT_PROJECT_STATES, MKT_SEGMENTS } from '@eayni/shared';
import { post } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { riyadhToday } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import {
  activeFilterCount,
  Badge,
  Button,
  cx,
  DateInput,
  Dialog,
  EmptyState,
  Field,
  FormActions,
  Input,
  PageHeader,
  QueryError,
  Select,
  Spinner,
  Textarea,
} from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { useToast } from '@/shared/ui/Toast';
import { projectTone, useMarketingMeta, useProjects, type MarketingMeta } from './_data';
import { TeamFilesPanel } from './TeamFilesPanel';
import { TAP_ROW } from './_ui';

/** Tick boxes for a small list of values (platforms, segments, members). */
export function CheckList({
  options,
  value,
  onChange,
}: {
  options: { value: string; label: string }[];
  value: string[];
  onChange: (v: string[]) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => {
        const on = value.includes(o.value);
        return (
          <label
            key={o.value}
            className={cx(
              'flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-sm',
              TAP_ROW,
              on ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-slate-200 text-slate-700',
            )}
          >
            <input
              type="checkbox"
              className="size-4"
              checked={on}
              onChange={() => onChange(on ? value.filter((x) => x !== o.value) : [...value, o.value])}
            />
            {o.label}
          </label>
        );
      })}
    </div>
  );
}

/**
 * «المشاريع» [MKT §7]: the two choices of the spec — open an existing project or create a new one. Every Marketing
 * member sees every project's card; the file opens for the people on it (DECISIONS §25 Q13).
 */
export function ProjectsPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const [params, setParams] = useSearchParams();
  const state = params.get('state') ?? '';
  const mine = params.get('mine') === 'true';
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const q = useProjects({ state: state || undefined, mine: mine || undefined, q: search || undefined });
  const meta = useMarketingMeta();
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  return (
    <>
      <PageHeader
        title={t('mkt.projects.title')}
        subtitle={t('mkt.projects.subtitle')}
        actions={
          q.data?.canCreate && <Button onClick={() => setCreating(true)}>{t('mkt.projects.new')}</Button>
        }
      />
      {/* On a phone the filters fold behind the filter button [DECISIONS §46 M1, M6]; from `md` up the row as it was. */}
      <FilterBar
        className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-4"
        active={activeFilterCount({ q: search, state, mine })}
        onClear={() => {
          setSearch('');
          setParams(new URLSearchParams(), { replace: true });
        }}
      >
        <Input
          placeholder={t('mkt.projects.search')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label={t('mkt.projects.search')}
        />
        <Select
          value={state}
          onChange={(e) => set('state', e.target.value)}
          aria-label={t('mkt.common.status')}
        >
          <option value="">{t('mkt.projects.allStates')}</option>
          {MKT_PROJECT_STATES.map((s) => (
            <option key={s} value={s}>
              {t(`mkt.projectStates.${s}`)}
            </option>
          ))}
        </Select>
        <label className={cx('flex items-center gap-2 text-sm text-slate-700', TAP_ROW)}>
          <input
            type="checkbox"
            className="size-4"
            checked={mine}
            onChange={(e) => set('mine', e.target.checked ? 'true' : '')}
          />
          {t('mkt.projects.mineOnly')}
        </label>
      </FilterBar>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState
          title={t('mkt.projects.empty')}
          hint={q.data.canCreate ? t('mkt.projects.emptyHint') : undefined}
        />
      ) : (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {q.data.items.map((p) => (
            <li key={p._id}>
              <Link
                to={`/marketing/projects/${p._id}`}
                className="flex h-full flex-col rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-brand-300"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-slate-900">{p.nameAr}</div>
                    <div className="text-xs text-slate-500 tabular">{p.number}</div>
                  </div>
                  <Badge tone={projectTone[p.state]}>{p.stateAr}</Badge>
                </div>
                <dl className="mt-3 space-y-1 text-sm text-slate-600">
                  <div className="flex gap-2">
                    <dt className="text-slate-500">{t('mkt.projects.owner')}:</dt>
                    <dd>{p.ownerName}</dd>
                  </div>
                  <div className="flex gap-2 tabular">
                    <dt className="text-slate-500">{t('mkt.projects.dates')}:</dt>
                    <dd>
                      {formatDate(p.startDate)} — {p.endDate ? formatDate(p.endDate) : t('mkt.projects.open')}
                    </dd>
                  </div>
                </dl>
                <div className="mt-3 flex flex-wrap gap-1">
                  {p.platforms.map((x) => (
                    <Badge key={x}>{x}</Badge>
                  ))}
                </div>
                {!p.canOpen && (
                  <p className="mt-auto flex items-center gap-1 pt-3 text-xs text-slate-500">
                    <Lock className="size-3.5" aria-hidden /> {t('mkt.projects.cardOnly')}
                  </p>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {/* MKT-r2 (c): the general files — the team's files of no project, in the same five folders [DECISIONS §25 MKT-r2]. */}
      <div className="mt-6">
        <TeamFilesPanel
          kind="general"
          title={t('mkt.generalFiles.title')}
          subtitle={t('mkt.generalFiles.subtitle')}
        />
      </div>
      {creating && meta.data && <ProjectDialog meta={meta.data} onClose={() => setCreating(false)} />}
    </>
  );
}

/** «إنشاء مشروع جديد» [MKT §7.1]: the fields of the spec; files (logo, profile, plan, contracts) are added in the project file. */
function ProjectDialog({ meta, onClose }: { meta: MarketingMeta; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [f, setF] = useState({
    nameAr: '',
    strategy: '',
    ownerUserId: '',
    startDate: riyadhToday(),
    endDate: '',
    budget: '',
  });
  const [platforms, setPlatforms] = useState<string[]>([]);
  const [segments, setSegments] = useState<string[]>([]);
  const [members, setMembers] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () =>
      post<{ _id: string }>('/marketing/projects', {
        nameAr: f.nameAr,
        strategy: f.strategy || undefined,
        ownerUserId: f.ownerUserId,
        memberUserIds: members.filter((m) => m !== f.ownerUserId),
        platforms,
        segments,
        startDate: f.startDate,
        endDate: f.endDate || undefined,
        plannedBudgetHalalas: f.budget ? Math.round(Number(f.budget) * 100) : undefined,
      }),
    onSuccess: (p) => {
      qc.invalidateQueries({ queryKey: ['mkt'] });
      toast(t('mkt.projects.created'));
      nav(`/marketing/projects/${p._id}`);
    },
    onError: (e) => {
      setErrors(fieldErrorsFrom(e));
      toast(errorMessage(e), 'error');
    },
  });
  const up = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <Dialog open onClose={onClose} title={t('mkt.projects.new')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label={t('mkt.projects.name')} required error={errors.nameAr}>
          <Input value={f.nameAr} onChange={up('nameAr')} required minLength={2} />
        </Field>
        <Field label={t('mkt.projects.strategy')} hint={t('mkt.projects.strategyHint')}>
          <Textarea rows={3} value={f.strategy} onChange={up('strategy')} />
        </Field>
        <Field label={t('mkt.projects.owner')} required error={errors.ownerUserId}>
          <Select value={f.ownerUserId} onChange={up('ownerUserId')} required>
            <option value="">{t('mkt.common.choose')}</option>
            {meta.members.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.fullNameAr}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('mkt.projects.members')}>
          <CheckList
            options={meta.members
              .filter((m) => m.userId !== f.ownerUserId)
              .map((m) => ({ value: m.userId, label: m.fullNameAr }))}
            value={members}
            onChange={setMembers}
          />
        </Field>
        <Field label={t('mkt.projects.platforms')} error={errors.platforms}>
          <CheckList
            options={meta.lists.platforms.values.map((p) => ({ value: p, label: p }))}
            value={platforms}
            onChange={setPlatforms}
          />
        </Field>
        <Field label={t('mkt.projects.segments')}>
          <CheckList
            options={MKT_SEGMENTS.map((s) => ({ value: s, label: t(`mkt.segments.${s}`) }))}
            value={segments}
            onChange={setSegments}
          />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('mkt.projects.startDate')} required>
            <DateInput value={f.startDate} onChange={up('startDate')} required />
          </Field>
          <Field label={t('mkt.projects.endDate')} error={errors.endDate}>
            <DateInput value={f.endDate} onChange={up('endDate')} />
          </Field>
        </div>
        <Field label={t('mkt.projects.plannedBudget')} hint={t('mkt.projects.plannedBudgetHint')}>
          <Input type="number" dir="ltr" min={0} step="0.01" value={f.budget} onChange={up('budget')} />
        </Field>
        <FormActions className="pt-2">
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
