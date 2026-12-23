import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { ZodTypeAny } from 'zod';
import { get, post } from '@/lib/api';
import { recordLink } from '@/lib/links';
import { Alert, Badge, Button, Card, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea, activeFilterCount } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { FileUploader } from '@/shared/files/FileUploader';
import { cardValue } from '../governance/HomePage';
import { useBdMeta, type BdMeta, type Paged } from './_data';
import { BdNumber, Day, FileList, TAP, When, reason, useBdRefusal } from './_ui';
import { usePeople } from './ProjectsPages';
import { arPlain } from './_format';

/**
 * BD's registers on the web [BD §1.4, §1.7; plan §16; DECISIONS §35 Q20–Q26]: one list, one form and one record page for
 * every kind (operating plans, development opportunities, risks and challenges, recommendations, growth opportunities,
 * documents), each described by a small config; the API decides who reads, who writes and which actions show.
 */
export type FieldKind = 'text' | 'textarea' | 'department' | 'person' | 'date' | 'money' | 'number' | 'year' | 'select' | 'file';
export interface FieldSpec {
  key: string;
  labelKey: string;
  kind: FieldKind;
  required?: boolean;
  /** `select`: the options (code → label key, or a list from BD's meta). */
  options?: (meta: BdMeta | undefined, t: (k: string) => string) => { value: string; label: string }[];
  /** `person`: the department field it depends on. */
  departmentKey?: string;
  wide?: boolean;
}
export interface RegisterConfig {
  name: string;
  ns: string;
  schema: ZodTypeAny;
  states: readonly string[];
  fields: FieldSpec[];
  /** The list's columns after the number. */
  columns: { labelKey: string; cell: (row: Record<string, unknown>, t: (k: string, o?: Record<string, unknown>) => string) => ReactNode }[];
  /** The record page's facts. */
  facts: { labelKey: string; value: (rec: Record<string, unknown>, t: (k: string, o?: Record<string, unknown>) => string) => ReactNode }[];
  /** Fields an action asks for besides its note (code → field specs). */
  actionFields?: Record<string, FieldSpec[]>;
  /** A kind's own section on its record page (a plan's activities, a recommendation's follow-up tasks…). */
  section?: (rec: Record<string, unknown>, refresh: (r: Record<string, unknown>) => void) => ReactNode;
  kindFilter?: (meta: BdMeta | undefined, t: (k: string) => string) => { value: string; label: string }[];
  /** Actions the kind's own section renders (a hand-over with its choices) instead of the generic action card. */
  ownActions?: string[];
  /** The form has its own file field: no separate attachments uploader. */
  noAttachments?: boolean;
  /** Shown under the list (the archive's files of every BD record). */
  listExtra?: () => ReactNode;
  /** A notice on the new-record form above «حفظ», from what is typed (a growth opportunity's entity — owner's walk). */
  formNotice?: (values: Record<string, string>) => ReactNode;
  /**
   * The list's columns a phone card shows, by index (0 the number, then `columns`, then the state); M1's rule when
   * absent (DECISIONS §46 M8).
   */
  cardColumns?: readonly number[];
}
type Row = Record<string, unknown> & { _id: string; number: string; state: string; stateAr: string };
type Rec = Row & { files: { attachmentId: string; fileName: string; size: number; mimeType: string }[]; events: { type: string; note: string; byName: string; at: string }[]; actions: { code: string; labelAr: string; noteRequired: boolean }[] };
const STATE_TONE: Record<string, 'slate' | 'blue' | 'amber' | 'green' | 'red'> = {
  draft: 'slate', approved: 'blue', running: 'blue', closed: 'slate', proposed: 'slate', studying: 'amber', implemented: 'green', rejected: 'red', cancelled: 'slate',
  recorded: 'amber', treating: 'blue', treated: 'green', executing: 'blue', not_implemented: 'red', identified: 'slate', handed_over: 'green', dropped: 'slate', current: 'green',
};
export const sar = (h: unknown, t: (k: string) => string) => (typeof h === 'number' ? cardValue({ value: h, unit: 'halalas' }, t) : '—');
export const pct = (bp: unknown, t: (k: string) => string) => (typeof bp === 'number' ? cardValue({ value: bp, unit: 'bp' }, t) : '—');
/** A shown value; a number in Arabic-Indic digits, without grouping (years, days, weights) — owner's walk 2026-12-09. */
export const text = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : typeof v === 'number' ? arPlain(v) : String(v));

export function BdRegisterPage({ cfg }: { cfg: RegisterConfig }) {
  const { t } = useTranslation();
  const meta = useBdMeta();
  const [sp, setSp] = useSearchParams();
  const qs = sp.toString();
  const list = useQuery({ queryKey: ['bd', cfg.name, qs], queryFn: () => get<Paged<Row> & { counts: Record<string, number>; canCreate: boolean }>(`/bd/${cfg.name}?${qs}`) });
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    n.delete('page');
    setSp(n, { replace: true });
  };
  return (
    <div className="space-y-4">
      <PageHeader title={t(`${cfg.ns}.title`)} subtitle={t(`${cfg.ns}.subtitle`)} actions={list.data?.canCreate ? <Link to={`/bd/${cfg.name}/new`}><Button>{t(`${cfg.ns}.new`)}</Button></Link> : null} />
      <Card>
        {/* On a phone the filters fold behind the filter button; the counts stay in the card (DECISIONS §46 M1, M8). */}
        <FilterBar className="grid gap-3 sm:grid-cols-4" active={activeFilterCount(sp)} onClear={() => setSp({}, { replace: true })}>
          <Field label={t('bd.common.search')}>
            <Input key={sp.get('q') ?? ''} defaultValue={sp.get('q') ?? ''} onBlur={(e) => set('q', e.target.value.trim())} />
          </Field>
          <Field label={t('bd.common.state')}>
            <Select value={sp.get('state') ?? ''} onChange={(e) => set('state', e.target.value)}>
              <option value="">{t('bd.common.all')}</option>
              {cfg.states.map((s) => (
                <option key={s} value={s}>
                  {t(`${cfg.ns}.states.${s}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('bd.door.department')}>
            <Select value={sp.get('departmentId') ?? ''} onChange={(e) => set('departmentId', e.target.value)}>
              <option value="">{t('bd.common.all')}</option>
              {(meta.data?.departments ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.nameAr}
                </option>
              ))}
            </Select>
          </Field>
          {cfg.kindFilter && (
            <Field label={t('bd.common.kind')}>
              <Select value={sp.get('kind') ?? ''} onChange={(e) => set('kind', e.target.value)}>
                <option value="">{t('bd.common.all')}</option>
                {cfg.kindFilter(meta.data, t).map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </FilterBar>
        {list.data && <p className="mt-2 text-sm text-slate-500 max-md:mt-0">{cfg.states.map((s) => `${t(`${cfg.ns}.states.${s}`)}: ${list.data.counts[s] ?? 0}`).join(' · ')}</p>}
      </Card>
      {list.isLoading ? (
        <Spinner />
      ) : list.error ? (
        <QueryError error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.items.length ? (
        <EmptyState title={t(`${cfg.ns}.empty`)} />
      ) : (
        <Card>
          <Table primary={cfg.cardColumns} head={[t('bd.common.number'), ...cfg.columns.map((c) => t(c.labelKey)), t('bd.common.state')]}>
            {list.data.items.map((row) => (
              <tr key={row._id}>
                <Td>
                  <BdNumber value={row.number} to={`/bd/${cfg.name}/${row._id}`} />
                </Td>
                {cfg.columns.map((c, i) => (
                  <Td key={i}>{c.cell(row, t)}</Td>
                ))}
                <Td>
                  <Badge tone={STATE_TONE[row.state] ?? 'slate'}>{row.stateAr}</Badge>
                </Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
      {cfg.listExtra?.()}
    </div>
  );
}

/** One field of a form, by its spec (the API's own Arabic message under it). */
export function SpecField({ spec, value, values, set, error, meta }: { spec: FieldSpec; value: string; values: Record<string, string>; set: (k: string, v: string) => void; error?: string; meta: BdMeta | undefined }) {
  const { t } = useTranslation();
  const dept = spec.departmentKey ? values[spec.departmentKey] ?? '' : '';
  const people = usePeople(spec.kind === 'person' ? dept : '');
  const bdId = meta?.departments.find((d) => d.code === 'business_development')?.id ?? '';
  const bdPeople = usePeople(spec.kind === 'person' && dept !== bdId ? bdId : '');
  const body = (() => {
    switch (spec.kind) {
      case 'textarea':
        return <Textarea rows={3} value={value} onChange={(e) => set(spec.key, e.target.value)} />;
      case 'department':
        return (
          <Select value={value} onChange={(e) => set(spec.key, e.target.value)}>
            <option value="">{spec.required ? t('bd.common.choose') : t('bd.common.wholeAssociation')}</option>
            {(meta?.departments ?? []).map((d) => (
              <option key={d.id} value={d.id}>
                {d.nameAr}
              </option>
            ))}
          </Select>
        );
      case 'person': {
        const all = [...(people.data?.items ?? []), ...(bdPeople.data?.items ?? []).filter((p) => !(people.data?.items ?? []).some((x) => x.userId === p.userId))];
        return (
          <Select value={value} onChange={(e) => set(spec.key, e.target.value)}>
            <option value="">{t('bd.common.choose')}</option>
            {all.map((p) => (
              <option key={p.userId} value={p.userId}>
                {p.nameAr}
              </option>
            ))}
          </Select>
        );
      }
      case 'select':
        return (
          <Select value={value} onChange={(e) => set(spec.key, e.target.value)}>
            <option value="">{t('bd.common.choose')}</option>
            {(spec.options?.(meta, t) ?? []).map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        );
      case 'date':
        return <Input type="date" value={value} onChange={(e) => set(spec.key, e.target.value)} />;
      case 'file':
        return (
          <div className="space-y-1">
            {value && <p className="text-sm text-slate-600">{t('bd.common.fileAttached')}</p>}
            <FileUploader onUploaded={(x) => set(spec.key, x.attachmentId)} label={t('bd.common.attach')} />
          </div>
        );
      case 'money':
      case 'number':
      case 'year':
        return <Input type="number" inputMode="decimal" value={value} onChange={(e) => set(spec.key, e.target.value)} />;
      default:
        return <Input value={value} onChange={(e) => set(spec.key, e.target.value)} />;
    }
  })();
  return (
    <div className={spec.wide ? 'sm:col-span-2' : undefined}>
      <Field label={t(spec.labelKey)} required={spec.required} error={error}>
        {body}
      </Field>
    </div>
  );
}
/** What a form sends: money in halalas, numbers as numbers, empty optional values left out. */
export function bodyOf(fields: FieldSpec[], values: Record<string, string>) {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const v = (values[f.key] ?? '').trim();
    if (f.kind === 'money') out[f.key] = v === '' ? null : Math.round(Number(v) * 100);
    else if (f.kind === 'number' || f.kind === 'year') out[f.key] = v === '' ? (f.required ? '' : null) : Number(v);
    else if (v !== '' || f.required) out[f.key] = v;
  }
  return out;
}

export function BdNewRecordPage({ cfg }: { cfg: RegisterConfig }) {
  const { t } = useTranslation();
  const meta = useBdMeta();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [values, setValues] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<{ attachmentId: string; fileName: string }[]>([]);
  const body = { ...bodyOf(cfg.fields, values), attachmentIds: files.map((f) => f.attachmentId) };
  const { errors, refusal, refused } = useBdRefusal(body, cfg.schema);
  const save = useMutation({
    mutationFn: () => post<Rec>(`/bd/${cfg.name}`, body),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['bd', cfg.name] });
      nav(`/bd/${cfg.name}/${r._id}`);
    },
    onError: refused,
  });
  if (meta.isLoading) return <Spinner />;
  if (!meta.data?.member) return <Alert kind="warning">{t('bd.common.membersOnly')}</Alert>;
  const set = (k: string, v: string) => setValues((x) => ({ ...x, [k]: v, ...Object.fromEntries(cfg.fields.filter((f) => f.departmentKey === k).map((f) => [f.key, ''])) }));
  return (
    <div className="space-y-4">
      <PageHeader title={t(`${cfg.ns}.new`)} subtitle={t(`${cfg.ns}.newSubtitle`)} />
      {refusal && <Alert kind="error">{refusal}</Alert>}
      <Card>
        <div className="grid gap-3 sm:grid-cols-2">
          {cfg.fields.map((f) => (
            <SpecField key={f.key} spec={f} value={values[f.key] ?? ''} values={values} set={set} error={errors[f.key]} meta={meta.data} />
          ))}
        </div>
        {!cfg.noAttachments && (
          <div className="mt-3 space-y-2">
            <FileList files={files.map((x) => ({ ...x, size: 0, mimeType: '' }))} />
            <FileUploader onUploaded={(x) => setFiles((s) => [...s, x])} label={t('bd.common.attach')} />
          </div>
        )}
        {cfg.formNotice && <div className="mt-3">{cfg.formNotice(values)}</div>}
        {/* On a phone the bar stays at the bottom while the form scrolls; from `md` up where it was (DECISIONS §46 M8). */}
        <FormActions className="mt-4 md:justify-start">
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            {t('bd.common.save')}
          </Button>
          <Link to={`/bd/${cfg.name}`}>
            <Button variant="secondary" className="max-md:w-full">
              {t('bd.common.cancel')}
            </Button>
          </Link>
        </FormActions>
      </Card>
    </div>
  );
}

function ActionForm({ cfg, rec, action, done }: { cfg: RegisterConfig; rec: Rec; action: Rec['actions'][number]; done: (r: Rec) => void }) {
  const { t } = useTranslation();
  const meta = useBdMeta();
  const extra = cfg.actionFields?.[action.code] ?? [];
  const [values, setValues] = useState<Record<string, string>>({});
  const [err, setErr] = useState('');
  const run = useMutation({
    mutationFn: () => post<Rec>(`/bd/${cfg.name}/${rec._id}/actions/${action.code}`, { ...bodyOf(extra, values), ...(values.note ? { note: values.note } : {}) }),
    onSuccess: (r) => {
      setErr('');
      setValues({});
      done(r);
    },
    onError: (e) => setErr(reason(e)),
  });
  return (
    <div className="space-y-2 rounded-lg border border-slate-200 p-3">
      <div className="grid gap-2 sm:grid-cols-2">
        {extra.map((f) => (
          <SpecField key={f.key} spec={f} value={values[f.key] ?? ''} values={values} set={(k, v) => setValues((x) => ({ ...x, [k]: v }))} meta={meta.data} />
        ))}
        <Field label={action.noteRequired ? t('bd.common.reasonRequired') : t('bd.common.noteOptional')}>
          <Input value={values.note ?? ''} onChange={(e) => setValues((x) => ({ ...x, note: e.target.value }))} />
        </Field>
      </div>
      {err && <Alert kind="error">{err}</Alert>}
      <Button loading={run.isPending} onClick={() => run.mutate()}>
        {action.labelAr}
      </Button>
    </div>
  );
}

export function BdRecordPage({ cfg }: { cfg: RegisterConfig }) {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['bd', cfg.name, 'one', id], queryFn: () => get<Rec>(`/bd/${cfg.name}/${id}`) });
  const done = (r: Record<string, unknown>) => {
    qc.setQueryData(['bd', cfg.name, 'one', id], r);
    void qc.invalidateQueries({ queryKey: ['bd', cfg.name] });
  };
  if (q.isLoading) return <Spinner />;
  if (q.error || !q.data) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  const rec = q.data;
  return (
    <div className="space-y-4">
      <PageHeader title={text(rec.title ?? rec.text ?? rec.number)} subtitle={text(rec.departmentNameAr || rec.createdByName)} actions={<Badge tone={STATE_TONE[rec.state] ?? 'slate'}>{rec.stateAr}</Badge>} />
      <Card title={<BdNumber value={rec.number} />}>
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          {cfg.facts.map((f, i) => (
            <div key={i}>
              <dt className="text-slate-500">{t(f.labelKey)}</dt>
              <dd className="whitespace-pre-wrap">{f.value(rec, t)}</dd>
            </div>
          ))}
          <div>
            <dt className="text-slate-500">{t('bd.common.createdBy')}</dt>
            <dd>
              {text(rec.createdByName)} · <When at={rec.createdAt as string} />
            </dd>
          </div>
        </dl>
      </Card>
      {cfg.section?.(rec, done)}
      {rec.actions.some((a) => !cfg.ownActions?.includes(a.code)) && (
        <Card title={t('bd.common.actions')}>
          <div className="grid gap-3 sm:grid-cols-2">
            {rec.actions.filter((a) => !cfg.ownActions?.includes(a.code)).map((a) => (
              <ActionForm key={a.code} cfg={cfg} rec={rec} action={a} done={done} />
            ))}
          </div>
        </Card>
      )}
      <Card title={t('bd.common.files')}>
        <FileList files={rec.files} />
      </Card>
      <Card title={t('bd.common.history')}>
        <ul className="space-y-1 text-sm">
          {rec.events.map((e, i) => (
            <li key={i}>
              <span className="font-medium">{t(`bd.events.${e.type}`, e.type)}</span> — {e.byName} · <When at={e.at} />
              {e.note && <span className="block text-slate-600">{e.note}</span>}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

/** A record's platform tasks (a recommendation's follow-up, a plan's activity tasks). */
export function TasksCard({ title, tasks }: { title: string; tasks: { _id: string; number: string; title: string; assigneeName: string; statusAr: string; dueAt: string | null }[] }) {
  const { t } = useTranslation();
  return (
    <Card title={title}>
      {!tasks.length ? (
        <p className="text-sm text-slate-500">{t('bd.common.noTasks')}</p>
      ) : (
        <Table head={[t('bd.tasks.number'), t('bd.tasks.title'), t('bd.tasks.assignee'), t('bd.tasks.due'), t('bd.tasks.status')]}>
          {tasks.map((x) => (
            <tr key={x._id}>
              <Td>
                <BdNumber value={x.number} to={`/tasks/${x._id}`} />
              </Td>
              <Td>{x.title}</Td>
              <Td>{x.assigneeName}</Td>
              <Td>{x.dueAt ? <When at={x.dueAt} /> : '—'}</Td>
              <Td>{x.statusAr}</Td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}
export const linkTo = (type: string, id: unknown, label: ReactNode) => (id ? <Link className={`text-brand-700 hover:underline ${TAP}`} to={recordLink(type, String(id)) ?? '#'}>{label}</Link> : '—');
export { Day };
