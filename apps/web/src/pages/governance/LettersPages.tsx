import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { govLetterInputSchema, govReturnSchema, type GovLetterNote } from '@eayni/shared';
import { api, get, post, put } from '@/lib/api';
import { openSignedUrl } from '@/lib/download';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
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
  activeFilterCount,
} from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { FileUploader } from '@/shared/files/FileUploader';
import type { Paged } from './_data';
import { FILTER_CARD, When, reason, useGovRefusal } from './_ui';

/**
 * «الخطابات الصادرة» [GOV; DECISIONS §34 GOV-r د]: «رقم الصادر» NNNNN/ع held by the draft, Governance's review, the
 * executive's approval, the print page and the Word file. The API decides who sees and does what (`can`); the screens
 * only follow it.
 */
interface LettersMeta {
  author: boolean;
  governance: boolean;
  executive: boolean;
  reader: boolean;
  departments: { id: string; nameAr: string }[];
  types: string[];
  states: { code: string; labelAr: string }[];
}
interface LetterRow {
  _id: string;
  departmentNameAr: string;
  subject: string;
  letterType: string;
  state: string;
  stateAr: string;
  number: string | null;
  /** POL-ADM-001 (DECISIONS §47 NUM2): the code once approved, «مسودة» before, none on a cancelled letter. */
  numberStatus: 'approved' | 'draft' | 'none';
  date: string | null;
  gregorianAr: string;
  hijriAr: string;
  createdByName: string;
  createdAt: string;
  approvedAt: string | null;
}
interface Letter extends LetterRow {
  body: string;
  attachmentsNote: string;
  approvedByName: string | null;
  returnReason: string | null;
  sealed: { signature: boolean; stamp: boolean } | null;
  events: { type: string; typeAr: string; number: string; note: string; byName: string; at: string }[];
  /** FLW-22 (DECISIONS §50): who wrote the letter's text — its creator, then whoever edited it. */
  writers: string[];
  /** Why the API refuses the caller a step the page therefore hides (FLW-22). */
  notes: GovLetterNote[];
  can: {
    edit: boolean;
    submit: boolean;
    return: boolean;
    forward: boolean;
    approve: boolean;
    cancel: boolean;
  };
}

const STATE_TONE: Record<string, 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'brand'> = {
  draft: 'slate',
  in_review: 'blue',
  returned: 'amber',
  with_executive: 'brand',
  approved: 'green',
  cancelled: 'red',
};
const useLettersMeta = () =>
  useQuery({
    queryKey: ['governance', 'letters', 'meta'],
    queryFn: () => get<LettersMeta>('/governance/letters/meta'),
    staleTime: 30_000,
  });

/**
 * «رقم الصادر» as issued: `LTR-OUT-2026-001` (a letter approved before POL-ADM-001 keeps its `00042/ع`). Before approval a
 * letter has no number — «مسودة» (DECISIONS §47 NUM2 G2).
 */
export function OutgoingNumber({
  value,
  status,
}: {
  value: string | null;
  status?: LetterRow['numberStatus'];
}) {
  const { t } = useTranslation();
  if (!value)
    return (
      <span className="text-slate-500">
        {t(status === 'draft' ? 'gov.letters.draftNumber' : 'gov.letters.noNumber')}
      </span>
    );
  // `bdi` takes its direction from the text: a code reads left to right, an old `00042/ع` right to left, as written.
  return <bdi className="whitespace-nowrap font-mono">{value}</bdi>;
}

/**
 * Why a step is not offered (FLW-22, the owner's decision of 2026-12-24 — DECISIONS §50): the writer of a letter's text
 * neither reviews, raises nor returns it; when every member of Governance wrote it nobody may; a draft is cancelled by its
 * writer or the Governance manager. The API decides (`notes`); the page only says why.
 */
export function LetterNotes({ notes }: { notes: readonly GovLetterNote[] }) {
  const { t } = useTranslation();
  if (!notes.length) return null;
  const copy: Record<GovLetterNote, string> = {
    writer: t('gov.letters.flw22.writer'),
    no_reviewer: t('gov.letters.flw22.noReviewer'),
    cancel_by_creator: t('gov.letters.flw22.cancelByCreator'),
  };
  return (
    <div className="space-y-2">
      {notes.map((n) => (
        <Alert key={n} kind={n === 'no_reviewer' ? 'warning' : 'info'}>
          {copy[n]}
        </Alert>
      ))}
    </div>
  );
}

// ---- The register ------------------------------------------------------------------------------------------------
export function GovLettersPage() {
  const { t } = useTranslation();
  const meta = useLettersMeta();
  const [sp, setSp] = useSearchParams();
  const qs = sp.toString();
  const list = useQuery({
    queryKey: ['governance', 'letters', 'list', qs],
    queryFn: () => get<Paged<LetterRow>>(`/governance/letters?${qs}`),
    enabled: !!meta.data?.reader,
  });
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    setSp(n);
  };
  if (meta.isLoading) return <Spinner />;
  if (!meta.data?.reader) return <Alert kind="warning">{t('gov.letters.noPlace')}</Alert>;
  return (
    <div className="space-y-4">
      <PageHeader
        title={t('gov.letters.title')}
        subtitle={t('gov.letters.subtitle')}
        actions={
          meta.data.author ? (
            <Link to="/governance/letters/new">
              <Button>{t('gov.letters.new')}</Button>
            </Link>
          ) : null
        }
      />
      {/* On a phone the filters fold behind the filter button (DECISIONS §46 M1, M8). */}
      <Card className={FILTER_CARD}>
        <FilterBar
          className="grid gap-3 sm:grid-cols-2"
          active={activeFilterCount(sp)}
          onClear={() => setSp({})}
        >
          <Field label={t('gov.common.search')}>
            <Input
              key={sp.get('q') ?? ''}
              defaultValue={sp.get('q') ?? ''}
              onBlur={(e) => set('q', e.target.value.trim())}
            />
          </Field>
          <Field label={t('gov.letters.state')}>
            <Select value={sp.get('state') ?? ''} onChange={(e) => set('state', e.target.value)}>
              <option value="">{t('gov.common.all')}</option>
              {meta.data.states.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.labelAr}
                </option>
              ))}
            </Select>
          </Field>
        </FilterBar>
      </Card>
      {list.isLoading ? (
        <Spinner />
      ) : list.error ? (
        <QueryError error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.items.length ? (
        <EmptyState title={t('gov.letters.empty')} />
      ) : (
        <Card>
          <Table
            head={[
              t('gov.letters.number'),
              t('gov.letters.subject'),
              t('gov.letters.department'),
              t('gov.letters.type'),
              t('gov.letters.state'),
              t('gov.letters.date'),
              t('gov.letters.author'),
            ]}
          >
            {list.data.items.map((l) => (
              <tr key={l._id}>
                <Td>
                  <Link to={`/governance/letters/${l._id}`} className="text-brand-700 hover:underline">
                    <OutgoingNumber value={l.number} status={l.numberStatus} />
                  </Link>
                </Td>
                <Td className="min-w-48">
                  <Link to={`/governance/letters/${l._id}`} className="hover:underline">
                    {l.subject}
                  </Link>
                </Td>
                <Td>{l.departmentNameAr}</Td>
                <Td>{l.letterType || '—'}</Td>
                <Td>
                  <Badge tone={STATE_TONE[l.state] ?? 'slate'}>{l.stateAr}</Badge>
                </Td>
                <Td>{l.gregorianAr || '—'}</Td>
                <Td>{l.createdByName}</Td>
              </tr>
            ))}
          </Table>
          <p className="mt-2 text-sm text-slate-500">{t('gov.common.total', { n: list.data.total })}</p>
        </Card>
      )}
    </div>
  );
}

// ---- The form (new letter, or the author's edit) -------------------------------------------------------------------
interface FormValue {
  departmentId: string;
  subject: string;
  body: string;
  attachmentsNote: string;
  letterType: string;
}
function LetterForm({
  meta,
  initial,
  withDepartment,
  pending,
  refusal,
  errors,
  onChange,
  onSave,
  onCancel,
  saveLabel,
}: {
  meta: LettersMeta;
  initial: FormValue;
  withDepartment: boolean;
  pending: boolean;
  refusal: string;
  errors: Record<string, string>;
  onChange: (v: FormValue) => void;
  onSave: () => void;
  onCancel: () => void;
  saveLabel: string;
}) {
  const { t } = useTranslation();
  const upd = (k: keyof FormValue, v: string) => onChange({ ...initial, [k]: v });
  return (
    <Card>
      {refusal && <Alert kind="error">{refusal}</Alert>}
      <div className="grid gap-4 md:grid-cols-2">
        {withDepartment && meta.departments.length > 1 && (
          <Field label={t('gov.letters.department')} required error={errors.departmentId}>
            <Select value={initial.departmentId} onChange={(e) => upd('departmentId', e.target.value)}>
              <option value="">{t('gov.common.choose')}</option>
              {meta.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.nameAr}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field
          label={t('gov.letters.type')}
          required={meta.types.length > 0}
          error={errors.letterType}
          hint={meta.types.length ? undefined : t('gov.letters.typeEmpty')}
        >
          <Select
            value={initial.letterType}
            disabled={!meta.types.length}
            onChange={(e) => upd('letterType', e.target.value)}
          >
            <option value="">{t('gov.common.choose')}</option>
            {meta.types.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label={t('gov.letters.attachments')}
          hint={t('gov.letters.attachmentsHint')}
          error={errors.attachmentsNote}
        >
          <Input
            value={initial.attachmentsNote}
            maxLength={200}
            onChange={(e) => upd('attachmentsNote', e.target.value)}
          />
        </Field>
        <div className="md:col-span-2">
          <Field label={t('gov.letters.subject')} required error={errors.subject}>
            <Input value={initial.subject} maxLength={200} onChange={(e) => upd('subject', e.target.value)} />
          </Field>
        </div>
        <div className="md:col-span-2">
          <Field label={t('gov.letters.body')} required error={errors.body}>
            <Textarea rows={12} value={initial.body} onChange={(e) => upd('body', e.target.value)} />
          </Field>
        </div>
      </div>
      {/* On a phone the bar stays at the bottom while the form scrolls; from `md` up where it was (DECISIONS §46 M8). */}
      <FormActions className="mt-4 flex-wrap md:justify-start">
        <Button loading={pending} onClick={onSave}>
          {saveLabel}
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          {t('gov.common.cancel')}
        </Button>
      </FormActions>
    </Card>
  );
}

export function GovNewLetterPage() {
  const { t } = useTranslation();
  const meta = useLettersMeta();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [form, setForm] = useState<FormValue>({
    departmentId: '',
    subject: '',
    body: '',
    attachmentsNote: '',
    letterType: '',
  });
  const { errors, refusal, refused } = useGovRefusal({ ...form }, govLetterInputSchema);
  const create = useMutation({
    mutationFn: () => post<Letter>('/governance/letters', form),
    onSuccess: (l) => {
      void qc.invalidateQueries({ queryKey: ['governance', 'letters'] });
      nav(`/governance/letters/${l._id}`);
    },
    onError: refused,
  });
  if (meta.isLoading) return <Spinner />;
  if (!meta.data?.author) return <Alert kind="warning">{t('gov.letters.authorsOnly')}</Alert>;
  return (
    <div className="space-y-4">
      <PageHeader title={t('gov.letters.new')} subtitle={t('gov.letters.newSubtitle')} />
      <LetterForm
        meta={meta.data}
        initial={form}
        withDepartment
        pending={create.isPending}
        refusal={refusal}
        errors={errors}
        onChange={setForm}
        onSave={() => create.mutate()}
        onCancel={() => nav('/governance/letters')}
        saveLabel={t('gov.letters.create')}
      />
    </div>
  );
}

// ---- One letter ----------------------------------------------------------------------------------------------------
/** The Word file through the API client (its session), saved under the name the server gives. */
async function downloadDocx(id: string) {
  const res = await api<Response>(`/governance/letters/${id}/docx`, { raw: true });
  const cd = res.headers.get('content-disposition') ?? '';
  const m = /filename\*=UTF-8''([^;]+)/i.exec(cd);
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = m ? decodeURIComponent(m[1]) : 'letter.docx';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function GovLetterPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const meta = useLettersMeta();
  const q = useQuery({
    queryKey: ['governance', 'letters', 'one', id],
    queryFn: () => get<Letter>(`/governance/letters/${id}`),
  });
  const [editing, setEditing] = useState<FormValue | null>(null);
  const [returning, setReturning] = useState(false);
  const [returnReason, setReturnReason] = useState('');
  const [outputError, setOutputError] = useState('');
  const edit = useGovRefusal({ ...(editing ?? {}) }, govLetterInputSchema);
  const back = useGovRefusal({ reason: returnReason }, govReturnSchema);
  const refresh = () => void qc.invalidateQueries({ queryKey: ['governance', 'letters'] });
  const act = useMutation({
    mutationFn: (path: string) => post<Letter>(`/governance/letters/${id}/${path}`),
    onSuccess: () => {
      back.clear();
      refresh();
    },
    onError: back.refused,
  });
  const save = useMutation({
    mutationFn: () =>
      put<Letter>(`/governance/letters/${id}`, {
        subject: editing!.subject,
        body: editing!.body,
        attachmentsNote: editing!.attachmentsNote,
        letterType: editing!.letterType,
      }),
    onSuccess: () => {
      setEditing(null);
      edit.clear();
      refresh();
    },
    onError: edit.refused,
  });
  const ret = useMutation({
    mutationFn: () => post<Letter>(`/governance/letters/${id}/return`, { reason: returnReason }),
    onSuccess: () => {
      setReturning(false);
      setReturnReason('');
      back.clear();
      refresh();
    },
    onError: back.refused,
  });
  const docx = useMutation({
    mutationFn: () => downloadDocx(id),
    onSuccess: () => {
      setOutputError('');
      refresh();
    },
    onError: (e) => setOutputError(reason(e)),
  });
  const print = () => {
    void openSignedUrl(() => Promise.resolve(`/api/v1/governance/letters/${id}/print`)).then(() =>
      setTimeout(refresh, 1500),
    );
  };
  if (q.isLoading || meta.isLoading) return <Spinner />;
  if (q.error || !q.data || !meta.data) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  const l = q.data;
  if (editing)
    return (
      <div className="space-y-4">
        <PageHeader title={t('gov.letters.edit')} subtitle={l.subject} />
        <LetterForm
          meta={{
            ...meta.data,
            types:
              l.letterType && !meta.data.types.includes(l.letterType)
                ? [l.letterType, ...meta.data.types]
                : meta.data.types,
          }}
          initial={editing}
          withDepartment={false}
          pending={save.isPending}
          refusal={edit.refusal}
          errors={edit.errors}
          onChange={setEditing}
          onSave={() => save.mutate()}
          onCancel={() => setEditing(null)}
          saveLabel={t('gov.letters.save')}
        />
      </div>
    );
  return (
    <div className="space-y-4">
      <PageHeader
        title={l.subject}
        subtitle={t('gov.letters.by', { name: l.createdByName })}
        actions={<Badge tone={STATE_TONE[l.state] ?? 'slate'}>{l.stateAr}</Badge>}
      />
      {back.refusal && <Alert kind="error">{back.refusal}</Alert>}
      {outputError && <Alert kind="error">{outputError}</Alert>}
      {l.returnReason && (
        <Alert kind="warning">{t('gov.letters.returnedBecause', { reason: l.returnReason })}</Alert>
      )}
      <LetterNotes notes={l.notes} />
      <Card>
        <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-slate-500">{t('gov.letters.number')}</dt>
            <dd className="text-base font-semibold">
              <OutgoingNumber value={l.number} status={l.numberStatus} />
            </dd>
            {l.numberStatus === 'draft' && (
              <dd className="text-xs text-slate-500">{t('gov.letters.numberAtApproval')}</dd>
            )}
            {l.numberStatus === 'approved' && (
              <dd className="text-xs text-emerald-700">{t('gov.letters.final')}</dd>
            )}
          </div>
          <div>
            <dt className="text-slate-500">{t('gov.letters.date')}</dt>
            <dd>
              {l.gregorianAr
                ? t('gov.letters.dateLine', { gregorian: l.gregorianAr, hijri: l.hijriAr })
                : '—'}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('gov.letters.attachments')}</dt>
            <dd>{l.attachmentsNote || '—'}</dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('gov.letters.type')}</dt>
            <dd>{l.letterType || '—'}</dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('gov.letters.department')}</dt>
            <dd>{l.departmentNameAr}</dd>
          </div>
          {l.writers.length > 0 && (
            <div>
              <dt className="text-slate-500">{t('gov.letters.flw22.writers')}</dt>
              <dd className="break-words">{l.writers.join(t('common.listSeparator'))}</dd>
            </div>
          )}
          {l.approvedByName && (
            <div>
              <dt className="text-slate-500">{t('gov.letters.approvedBy', { name: l.approvedByName })}</dt>
              <dd>
                <When at={l.approvedAt} />
              </dd>
            </div>
          )}
        </dl>
        <h2 className="mt-5 font-semibold">
          {t('gov.letters.subject')}: {l.subject}
        </h2>
        <p className="mt-2 whitespace-pre-wrap leading-8 text-slate-800">{l.body}</p>
        <p className="mt-4 text-xs text-slate-500">
          {l.sealed
            ? l.sealed.signature || l.sealed.stamp
              ? t('gov.letters.sealed')
              : t('gov.letters.notSealed')
            : t('gov.letters.sealAfterApproval')}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button variant="secondary" onClick={print}>
            {t('gov.letters.print')}
          </Button>
          <Button variant="secondary" loading={docx.isPending} onClick={() => docx.mutate()}>
            {t('gov.letters.docx')}
          </Button>
          {l.can.edit && (
            <Button
              variant="secondary"
              onClick={() =>
                setEditing({
                  departmentId: '',
                  subject: l.subject,
                  body: l.body,
                  attachmentsNote: l.attachmentsNote,
                  letterType: l.letterType,
                })
              }
            >
              {t('gov.letters.edit')}
            </Button>
          )}
          {l.can.submit && (
            <Button loading={act.isPending} onClick={() => act.mutate('submit')}>
              {t('gov.letters.submit')}
            </Button>
          )}
          {l.can.forward && (
            <Button loading={act.isPending} onClick={() => act.mutate('forward')}>
              {t('gov.letters.forward')}
            </Button>
          )}
          {l.can.approve && (
            <Button loading={act.isPending} onClick={() => act.mutate('approve')}>
              {t('gov.letters.approve')}
            </Button>
          )}
          {l.can.return && (
            <Button variant="secondary" onClick={() => setReturning(true)}>
              {t('gov.letters.return')}
            </Button>
          )}
          {l.can.cancel && (
            <Button variant="danger" loading={act.isPending} onClick={() => act.mutate('cancel')}>
              {t('gov.letters.cancel')}
            </Button>
          )}
        </div>
        {returning && (
          <div className="mt-4 space-y-2">
            <Field label={t('gov.letters.returnReason')} required error={back.errors.reason}>
              <Textarea rows={3} value={returnReason} onChange={(e) => setReturnReason(e.target.value)} />
            </Field>
            <FormActions className="md:justify-start">
              <Button variant="danger" loading={ret.isPending} onClick={() => ret.mutate()}>
                {t('gov.letters.return')}
              </Button>
              <Button variant="ghost" onClick={() => setReturning(false)}>
                {t('gov.common.cancel')}
              </Button>
            </FormActions>
          </div>
        )}
      </Card>
      <Card title={t('gov.common.log')}>
        <ol className="space-y-2 text-sm">
          {l.events.map((e, i) => (
            <li key={i} className="flex flex-wrap justify-between gap-2 border-b border-slate-100 pb-2">
              <span>
                <span className="font-medium">{e.typeAr}</span>
                {e.number && (
                  <span className="ms-1">
                    <OutgoingNumber value={e.number} />
                  </span>
                )}
                {e.byName && <span className="text-slate-500"> — {e.byName}</span>}
                {e.note && <span className="block whitespace-pre-wrap text-slate-700">{e.note}</span>}
              </span>
              <When at={e.at} />
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
}

// ---- «إعدادات الخطابات الصادرة» — inside «إعدادات الحوكمة والرقابة» ---------------------------------------------------
interface SettingItem {
  key: string;
  labelAr: string;
  descriptionAr: string;
  kind: 'number' | 'list' | 'text' | 'image';
  value: number | string | string[] | null;
  image?: { fileName: string; uploadedAt: string | null } | null;
  provisional: boolean;
}
export function GovLetterSettings() {
  const { t } = useTranslation();
  const q = useQuery({
    queryKey: ['governance', 'letters', 'settings'],
    queryFn: () => get<{ canEdit: boolean; items: SettingItem[] }>('/governance/letters/settings'),
  });
  if (q.isLoading) return <Spinner />;
  if (q.error || !q.data) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold">{t('gov.letterSettings.title')}</h2>
      {q.data.items.map((i) => (
        <LetterSettingRow
          key={`${i.key}:${JSON.stringify(i.value)}:${i.image?.fileName ?? ''}`}
          item={i}
          canEdit={q.data.canEdit}
        />
      ))}
    </div>
  );
}

function LetterSettingRow({ item, canEdit }: { item: SettingItem; canEdit: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const initial =
    item.kind === 'list'
      ? ((item.value as string[] | null) ?? []).join('\n')
      : item.value === null
        ? ''
        : String(item.value);
  const [value, setValue] = useState(initial);
  const [refusal, setRefusal] = useState('');
  const save = useMutation({
    mutationFn: (v: unknown) => put(`/governance/letters/settings/${item.key}`, { value: v }),
    onSuccess: () => {
      setRefusal('');
      void qc.invalidateQueries({ queryKey: ['governance', 'letters'] });
    },
    onError: (e) => setRefusal(reason(e)),
  });
  // The card's one value was refused: the message goes once it is edited (as the other Governance settings).
  const change = (v: string) => {
    setValue(v);
    setRefusal('');
  };
  const typed = () => {
    if (item.kind === 'list')
      return value
        .split('\n')
        .map((x) => x.trim())
        .filter(Boolean);
    if (item.kind === 'number') return value.trim() === '' ? null : Number(value);
    return value.trim();
  };
  return (
    <Card
      title={item.labelAr}
      actions={item.provisional ? <Badge tone="amber">{t('gov.settings.provisional')}</Badge> : null}
    >
      <p className="mb-3 text-sm text-slate-600">{item.descriptionAr}</p>
      {refusal && <Alert kind="error">{refusal}</Alert>}
      {item.kind === 'image' ? (
        <div className="space-y-2">
          <p className="text-sm">
            {item.image
              ? t('gov.letterSettings.imageSet', { name: item.image.fileName })
              : t('gov.letterSettings.imageNone')}
          </p>
          <p className="text-xs text-slate-500">{t('gov.letterSettings.imagePrivate')}</p>
          {canEdit && (
            <div className="flex flex-wrap items-center gap-2">
              <FileUploader
                label={t('gov.letterSettings.upload')}
                onUploaded={(f) => save.mutate(f.attachmentId)}
              />
              {item.image && (
                <Button variant="ghost" loading={save.isPending} onClick={() => save.mutate(null)}>
                  {t('gov.letterSettings.remove')}
                </Button>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <Field
            label={t('gov.settings.value')}
            hint={item.kind === 'list' ? t('gov.letterSettings.linesHint') : undefined}
          >
            {item.kind === 'list' ? (
              <Textarea
                rows={4}
                disabled={!canEdit}
                value={value}
                placeholder={t('gov.settings.empty')}
                onChange={(e) => change(e.target.value)}
              />
            ) : (
              <Input
                type={item.kind === 'number' ? 'number' : 'text'}
                inputMode={item.kind === 'number' ? 'numeric' : undefined}
                disabled={!canEdit}
                value={value}
                placeholder={t('gov.settings.empty')}
                onChange={(e) => change(e.target.value)}
              />
            )}
          </Field>
          {canEdit && (
            <Button loading={save.isPending} onClick={() => save.mutate(typed())}>
              {t('gov.common.save')}
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}
