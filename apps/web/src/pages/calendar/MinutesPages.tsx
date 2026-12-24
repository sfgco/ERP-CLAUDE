import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Plus, Trash2 } from 'lucide-react';
import { MEETING_MINUTES_STATES, MEETING_MINUTES_STATE_AR, type MeetingMinutesState } from '@eayni/shared';
import { get, post, put, type Paged } from '@/lib/api';
import { errorMessage, fieldErrorsFrom, isForbidden } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import { useDepartments } from '@/lib/lookups';
import {
  Alert,
  Badge,
  Button,
  Card,
  DateInput,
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
  cx,
} from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { useToast } from '@/shared/ui/Toast';
import { PdfButton } from '@/shared/ui/PdfButton';
import { FileUploader, downloadAttachment } from '@/shared/files/FileUploader';

/**
 * «محاضر الاجتماعات» [EP §13; DECISIONS §47 NUM2 M1–M10]: the minutes of a calendar meeting. The organizer writes the
 * draft and submits it, the department's manager approves or returns it, and the approval issues `MIN-MTG-YYYY-NNN`.
 * The API decides who reads and does what (`can`); these screens only follow it.
 */
interface MinutesRow {
  _id: string;
  eventId: string;
  eventNumber: string;
  eventTitle: string;
  meetingAt: string;
  title: string;
  state: MeetingMinutesState;
  stateAr: string;
  code: string | null;
  departmentId: string;
  departmentNameAr: string;
  organizerId: string;
  organizerName: string;
  approvedAt: string | null;
  amendsCode: string | null;
  supersededByCode: string | null;
}
interface ActionItem {
  text: string;
  ownerId: string | null;
  ownerNameAr?: string;
  dueDate: string | null;
}
interface Minutes extends MinutesRow {
  attendees: { userId: string; nameAr: string; present: boolean }[];
  agenda: string[];
  summary: string;
  decisions: string[];
  actionItems: ActionItem[];
  attachments: { attachmentId: string; fileName: string }[];
  amendsId: string | null;
  amendmentReason: string;
  supersededById: string | null;
  approvedByName: string;
  selfApproved: boolean;
  returnNote: string;
  cancelReason: string;
  openAmendment: { _id: string; state: string; stateAr: string } | null;
  events: { type: string; typeAr: string; code: string; note: string; byName: string; at: string }[];
  candidates: { userId: string; nameAr: string }[];
  can: { edit: boolean; submit: boolean; approve: boolean; return: boolean; cancel: boolean; amend: boolean };
}
interface EventMinutes {
  meeting: boolean;
  items: MinutesRow[];
  can: { create: boolean };
}

/** A small control outside a table card: a 44px touch target on a phone (DECISIONS §46 M1). */
const TAP = 'max-md:min-h-11 max-md:min-w-11';

export const MINUTES_STATE_TONE: Record<
  MeetingMinutesState,
  'slate' | 'green' | 'red' | 'amber' | 'blue' | 'brand'
> = {
  draft: 'slate',
  pending: 'blue',
  returned: 'amber',
  approved: 'green',
  cancelled: 'red',
  superseded: 'brand',
};

/** «رقم المحضر»: `MIN-MTG-2026-001` once approved; before, «مسودة — يصدر الرقم عند الاعتماد» (M5). */
export function MinutesCode({ code, state }: { code: string | null; state: MeetingMinutesState }) {
  const { t } = useTranslation();
  if (!code)
    return (
      <span className="text-slate-500">
        {state === 'cancelled' ? t('calendar.minutes.noNumber') : t('calendar.minutes.draftNumber')}
      </span>
    );
  return (
    <bdi dir="ltr" className="whitespace-nowrap font-mono">
      {code}
    </bdi>
  );
}

// ---- «محضر الاجتماع» in the meeting's details ---------------------------------------------------------------------------
/** The meeting's minutes the caller reads, and «كتابة محضر الاجتماع» for its organizer; nothing for an outsider (403). */
export function EventMinutesPanel({ eventId }: { eventId: string }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const toast = useToast();
  const q = useQuery({
    queryKey: ['calendar', 'minutes', 'event', eventId],
    queryFn: () => get<EventMinutes>(`/calendar/events/${eventId}/minutes`),
  });
  const create = useMutation({
    mutationFn: () => post<Minutes>(`/calendar/events/${eventId}/minutes`, {}),
    onSuccess: (m) => nav(`/calendar/minutes/${m._id}`),
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  if (q.isLoading) return null;
  if (q.isError)
    return isForbidden(q.error) ? null : <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data?.meeting) return null;
  return (
    <div className="space-y-2 rounded-lg border border-slate-200 p-3">
      <div className="font-medium">{t('calendar.minutes.panel')}</div>
      {q.data.items.length ? (
        <ul className="space-y-2">
          {q.data.items.map((m) => (
            <li key={m._id} className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex min-w-0 flex-wrap items-center gap-2">
                <MinutesCode code={m.code} state={m.state} />
                <Badge tone={MINUTES_STATE_TONE[m.state]}>{m.stateAr}</Badge>
              </span>
              <Link
                to={`/calendar/minutes/${m._id}`}
                className={cx('inline-flex items-center text-brand-700 hover:underline', TAP)}
              >
                {t('calendar.minutes.open')}
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-slate-500">{t('calendar.minutes.none')}</p>
      )}
      {q.data.can.create && (
        <>
          <p className="text-xs text-slate-500">{t('calendar.minutes.panelHint')}</p>
          <Button variant="secondary" loading={create.isPending} onClick={() => create.mutate()}>
            {t('calendar.minutes.write')}
          </Button>
        </>
      )}
    </div>
  );
}

// ---- «محاضر الاجتماعات» -------------------------------------------------------------------------------------------------
export function MinutesListPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const depts = useDepartments();
  const [sp, setSp] = useSearchParams();
  const qs = sp.toString();
  const list = useQuery({
    queryKey: ['calendar', 'minutes', 'list', qs],
    queryFn: () => get<Paged<MinutesRow>>(`/calendar/minutes?${qs}`),
  });
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    n.delete('page');
    setSp(n);
  };
  const page = Number(sp.get('page') ?? 1);
  const goTo = (n: number) => {
    const next = new URLSearchParams(sp);
    next.set('page', String(n));
    setSp(next);
  };
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.limit)) : 1;
  return (
    <div className="space-y-4">
      <PageHeader title={t('calendar.minutes.title')} subtitle={t('calendar.minutes.subtitle')} />
      {/* On a phone the filters fold behind the filter button (DECISIONS §46 M1). */}
      <FilterBar
        className="grid gap-3 sm:grid-cols-3"
        active={activeFilterCount(sp)}
        onClear={() => setSp({})}
      >
        <Field label={t('calendar.minutes.search')}>
          <Input
            key={sp.get('q') ?? ''}
            defaultValue={sp.get('q') ?? ''}
            onBlur={(e) => set('q', e.target.value.trim())}
            onKeyDown={(e) => {
              if (e.key === 'Enter') set('q', e.currentTarget.value.trim());
            }}
          />
        </Field>
        <Field label={t('calendar.minutes.state')}>
          <Select value={sp.get('state') ?? ''} onChange={(e) => set('state', e.target.value)}>
            <option value="">{t('calendar.minutes.all')}</option>
            {MEETING_MINUTES_STATES.map((s) => (
              <option key={s} value={s}>
                {MEETING_MINUTES_STATE_AR[s]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('calendar.minutes.department')}>
          <Select value={sp.get('departmentId') ?? ''} onChange={(e) => set('departmentId', e.target.value)}>
            <option value="">{t('calendar.minutes.all')}</option>
            {(depts.data?.items ?? []).map((d) => (
              <option key={d._id} value={d._id}>
                {d.nameAr}
              </option>
            ))}
          </Select>
        </Field>
      </FilterBar>
      {list.isLoading ? (
        <Spinner />
      ) : list.isError ? (
        <QueryError error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.items.length ? (
        <EmptyState title={t('calendar.minutes.empty')} />
      ) : (
        <Card>
          <Table
            head={[
              t('calendar.minutes.subject'),
              t('calendar.minutes.code'),
              t('calendar.minutes.state'),
              t('calendar.minutes.meetingAt'),
              t('calendar.minutes.department'),
              t('calendar.minutes.organizer'),
            ]}
          >
            {list.data.items.map((m) => (
              <tr key={m._id}>
                <Td className="min-w-48">
                  <Link
                    to={`/calendar/minutes/${m._id}`}
                    className={cx('text-brand-700 hover:underline', TAP)}
                  >
                    {m.title}
                  </Link>
                </Td>
                <Td>
                  <MinutesCode code={m.code} state={m.state} />
                </Td>
                <Td>
                  <Badge tone={MINUTES_STATE_TONE[m.state]}>{m.stateAr}</Badge>
                </Td>
                <Td>{formatDate(m.meetingAt)}</Td>
                <Td>{m.departmentNameAr}</Td>
                <Td>{m.organizerName}</Td>
              </tr>
            ))}
          </Table>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-slate-500">
            <span>{t('calendar.minutes.total', { n: list.data.total })}</span>
            {pages > 1 && (
              <span className="flex items-center gap-2">
                <Button variant="secondary" disabled={page <= 1} onClick={() => goTo(page - 1)}>
                  {t('common.prev')}
                </Button>
                <span>{t('common.page', { page, pages })}</span>
                <Button variant="secondary" disabled={page >= pages} onClick={() => goTo(page + 1)}>
                  {t('common.next')}
                </Button>
              </span>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}

// ---- One minutes --------------------------------------------------------------------------------------------------------
interface Draft {
  title: string;
  attendees: { userId: string; nameAr: string; present: boolean }[];
  agenda: string[];
  summary: string;
  decisions: string[];
  actionItems: ActionItem[];
  attachments: { attachmentId: string; fileName: string }[];
}
const draftOf = (m: Minutes): Draft => {
  const sent = new Map(m.attendees.map((a) => [a.userId, a.present]));
  return {
    title: m.title,
    // The invitees now, with what was ticked before.
    attendees: (m.candidates.length ? m.candidates : m.attendees).map((c) => ({
      userId: c.userId,
      nameAr: c.nameAr,
      present: !!sent.get(c.userId),
    })),
    agenda: m.agenda.length ? [...m.agenda] : [''],
    summary: m.summary,
    decisions: [...m.decisions],
    actionItems: m.actionItems.map((a) => ({ ...a })),
    attachments: [...m.attachments],
  };
};
const bodyOf = (d: Draft) => ({
  title: d.title.trim(),
  attendees: d.attendees.map((a) => ({ userId: a.userId, present: a.present })),
  agenda: d.agenda.map((x) => x.trim()).filter(Boolean),
  summary: d.summary,
  decisions: d.decisions.map((x) => x.trim()).filter(Boolean),
  actionItems: d.actionItems
    .filter((a) => a.text.trim())
    .map((a) => ({ text: a.text.trim(), ownerId: a.ownerId || null, dueDate: a.dueDate || null })),
  attachmentIds: d.attachments.map((a) => a.attachmentId),
});

/** A list of lines (agenda items, decisions) with «إضافة» and a remove button per line. */
function LinesEditor({
  label,
  itemLabel,
  addLabel,
  lines,
  onChange,
  error,
}: {
  label: string;
  itemLabel: (n: number) => string;
  addLabel: string;
  lines: string[];
  onChange: (next: string[]) => void;
  error?: string;
}) {
  const { t } = useTranslation();
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium text-slate-700">{label}</legend>
      {lines.map((v, i) => (
        <div key={i} className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <Input
              aria-label={itemLabel(i + 1)}
              placeholder={itemLabel(i + 1)}
              value={v}
              maxLength={1000}
              onChange={(e) => onChange(lines.map((x, j) => (j === i ? e.target.value : x)))}
            />
          </div>
          <Button
            type="button"
            variant="ghost"
            aria-label={t('calendar.minutes.remove')}
            onClick={() => onChange(lines.filter((_, j) => j !== i))}
          >
            <Trash2 className="size-4" aria-hidden />
          </Button>
        </div>
      ))}
      {error && <p className="text-xs text-red-600">{error}</p>}
      <Button type="button" variant="secondary" onClick={() => onChange([...lines, ''])}>
        <Plus className="size-4" aria-hidden /> {addLabel}
      </Button>
    </fieldset>
  );
}

function MinutesForm({
  draft,
  setDraft,
  errors,
  refusal,
  pending,
  onSave,
  onCancel,
}: {
  draft: Draft;
  setDraft: (d: Draft) => void;
  errors: Record<string, string>;
  refusal: string;
  pending: boolean;
  onSave: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const upd = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft({ ...draft, [k]: v });
  const setAction = (i: number, patch: Partial<ActionItem>) =>
    upd(
      'actionItems',
      draft.actionItems.map((a, j) => (j === i ? { ...a, ...patch } : a)),
    );
  return (
    <Card>
      <div className="space-y-5">
        {refusal && <Alert kind="error">{refusal}</Alert>}
        <Field label={t('calendar.minutes.subject')} required error={errors.title}>
          <Input value={draft.title} maxLength={200} onChange={(e) => upd('title', e.target.value)} />
        </Field>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-slate-700">{t('calendar.minutes.attendance')}</legend>
          <p className="text-xs text-slate-500">{t('calendar.minutes.attendanceHint')}</p>
          {draft.attendees.length ? (
            <ul className="grid gap-1 sm:grid-cols-2">
              {draft.attendees.map((a, i) => (
                <li key={a.userId}>
                  <label className="flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm">
                    <input
                      type="checkbox"
                      checked={a.present}
                      onChange={(e) =>
                        upd(
                          'attendees',
                          draft.attendees.map((x, j) => (j === i ? { ...x, present: e.target.checked } : x)),
                        )
                      }
                    />
                    <span className="min-w-0 flex-1 truncate">{a.nameAr}</span>
                    <span className="text-xs text-slate-500">
                      {a.present ? t('calendar.minutes.present') : t('calendar.minutes.absent')}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">{t('calendar.minutes.noAttendees')}</p>
          )}
          {errors.attendees && <p className="text-xs text-red-600">{errors.attendees}</p>}
        </fieldset>
        <LinesEditor
          label={t('calendar.minutes.agenda')}
          itemLabel={(n) => t('calendar.minutes.agendaItem', { n })}
          addLabel={t('calendar.minutes.addAgenda')}
          lines={draft.agenda}
          onChange={(v) => upd('agenda', v)}
          error={errors.agenda}
        />
        <Field label={t('calendar.minutes.summary')} error={errors.summary}>
          <Textarea rows={8} value={draft.summary} onChange={(e) => upd('summary', e.target.value)} />
        </Field>
        <LinesEditor
          label={t('calendar.minutes.decisions')}
          itemLabel={(n) => t('calendar.minutes.decisionItem', { n })}
          addLabel={t('calendar.minutes.addDecision')}
          lines={draft.decisions}
          onChange={(v) => upd('decisions', v)}
          error={errors.decisions}
        />
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-slate-700">{t('calendar.minutes.actionItems')}</legend>
          <p className="text-xs text-slate-500">{t('calendar.minutes.actionHint')}</p>
          {draft.actionItems.map((a, i) => (
            <div
              key={i}
              className="grid gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-[1fr_12rem_10rem_auto]"
            >
              <Field label={t('calendar.minutes.actionText')}>
                <Input
                  value={a.text}
                  maxLength={1000}
                  onChange={(e) => setAction(i, { text: e.target.value })}
                />
              </Field>
              <Field label={t('calendar.minutes.actionOwner')}>
                <Select
                  value={a.ownerId ?? ''}
                  onChange={(e) => setAction(i, { ownerId: e.target.value || null })}
                >
                  <option value="">{t('calendar.minutes.noOwner')}</option>
                  {draft.attendees.map((c) => (
                    <option key={c.userId} value={c.userId}>
                      {c.nameAr}
                    </option>
                  ))}
                  {a.ownerId && !draft.attendees.some((c) => c.userId === a.ownerId) && (
                    <option value={a.ownerId}>{a.ownerNameAr || a.ownerId}</option>
                  )}
                </Select>
              </Field>
              <Field label={t('calendar.minutes.actionDue')}>
                <DateInput
                  type="date"
                  value={a.dueDate ?? ''}
                  onChange={(e) => setAction(i, { dueDate: e.target.value || null })}
                />
              </Field>
              <div className="flex items-end">
                <Button
                  type="button"
                  variant="ghost"
                  aria-label={t('calendar.minutes.remove')}
                  onClick={() =>
                    upd(
                      'actionItems',
                      draft.actionItems.filter((_, j) => j !== i),
                    )
                  }
                >
                  <Trash2 className="size-4" aria-hidden />
                </Button>
              </div>
            </div>
          ))}
          <Button
            type="button"
            variant="secondary"
            onClick={() =>
              upd('actionItems', [...draft.actionItems, { text: '', ownerId: null, dueDate: null }])
            }
          >
            <Plus className="size-4" aria-hidden /> {t('calendar.minutes.addAction')}
          </Button>
        </fieldset>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-slate-700">{t('calendar.minutes.attachments')}</legend>
          {draft.attachments.map((f) => (
            <div key={f.attachmentId} className="flex items-center justify-between gap-2 text-sm">
              <span className="min-w-0 truncate">{f.fileName}</span>
              <Button
                type="button"
                variant="ghost"
                onClick={() =>
                  upd(
                    'attachments',
                    draft.attachments.filter((x) => x.attachmentId !== f.attachmentId),
                  )
                }
              >
                {t('calendar.minutes.remove')}
              </Button>
            </div>
          ))}
          <FileUploader multiple onUploaded={(a) => upd('attachments', [...draft.attachments, a])} />
        </fieldset>
        <p className="text-xs text-slate-500">{t('calendar.minutes.submitHint')}</p>
      </div>
      {/* On a phone the bar stays at the bottom while the form scrolls (DECISIONS §46 M1). */}
      <FormActions className="mt-4 flex-wrap md:justify-start">
        <Button loading={pending} onClick={onSave}>
          {t('calendar.minutes.save')}
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          {t('calendar.minutes.discard')}
        </Button>
      </FormActions>
    </Card>
  );
}

type ReasonStep = 'return' | 'cancel' | 'amend';
const REASON_LABEL: Record<ReasonStep, string> = {
  return: 'calendar.minutes.returnReason',
  cancel: 'calendar.minutes.cancelReason',
  amend: 'calendar.minutes.amendReason',
};

export function MinutesPage() {
  const { t } = useTranslation();
  const { formatDate, formatDateTime } = usePrefs();
  const { id = '' } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({
    queryKey: ['calendar', 'minutes', 'one', id],
    queryFn: () => get<Minutes>(`/calendar/minutes/${id}`),
  });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [refusal, setRefusal] = useState('');
  const [asking, setAsking] = useState<ReasonStep | null>(null);
  const [reason, setReason] = useState('');
  const refresh = () => void qc.invalidateQueries({ queryKey: ['calendar', 'minutes'] });
  const refused = (e: unknown) => {
    setErrors(fieldErrorsFrom(e));
    setRefusal(errorMessage(e));
  };
  const clear = () => {
    setErrors({});
    setRefusal('');
  };
  const save = useMutation({
    mutationFn: () => put<Minutes>(`/calendar/minutes/${id}`, bodyOf(draft!)),
    onSuccess: () => {
      setDraft(null);
      clear();
      toast(t('calendar.minutes.saved'));
      refresh();
    },
    onError: refused,
  });
  const act = useMutation({
    mutationFn: (path: 'submit' | 'approve') => post<Minutes>(`/calendar/minutes/${id}/${path}`, {}),
    onSuccess: () => {
      clear();
      refresh();
    },
    onError: refused,
  });
  const withReason = useMutation({
    mutationFn: (s: ReasonStep) => post<Minutes>(`/calendar/minutes/${id}/${s}`, { reason }),
    onSuccess: (m, s) => {
      setAsking(null);
      setReason('');
      clear();
      refresh();
      if (s === 'amend') nav(`/calendar/minutes/${m._id}`);
    },
    onError: refused,
  });
  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  const m = q.data;
  const meetingLine = t('calendar.minutes.meetingLine', {
    title: m.eventTitle,
    at: formatDateTime(m.meetingAt),
  });
  if (draft)
    return (
      <div className="space-y-4">
        <PageHeader title={t('calendar.minutes.editTitle')} subtitle={meetingLine} />
        <MinutesForm
          draft={draft}
          setDraft={setDraft}
          errors={errors}
          refusal={refusal}
          pending={save.isPending}
          onSave={() => save.mutate()}
          onCancel={() => {
            setDraft(null);
            clear();
          }}
        />
      </div>
    );
  const present = m.attendees.filter((a) => a.present).length;
  return (
    <div className="space-y-4">
      <PageHeader
        title={m.title}
        subtitle={meetingLine}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={MINUTES_STATE_TONE[m.state]}>{m.stateAr}</Badge>
            <PdfButton kind="calendar.minutes" id={m._id} />
          </div>
        }
      />
      {refusal && !asking && <Alert kind="error">{refusal}</Alert>}
      {m.returnNote && (
        <Alert kind="warning">{t('calendar.minutes.returnedBecause', { reason: m.returnNote })}</Alert>
      )}
      {m.state === 'cancelled' && m.cancelReason && (
        <Alert kind="warning">{t('calendar.minutes.cancelledBecause', { reason: m.cancelReason })}</Alert>
      )}
      {m.openAmendment && (
        <Alert kind="info">
          {t('calendar.minutes.openAmendment', { state: m.openAmendment.stateAr })}{' '}
          <Link
            to={`/calendar/minutes/${m.openAmendment._id}`}
            className={cx('text-brand-700 underline', TAP)}
          >
            {t('calendar.minutes.openAmendmentLink')}
          </Link>
        </Alert>
      )}
      <Card>
        <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-slate-500">{t('calendar.minutes.code')}</dt>
            <dd className="text-base font-semibold">
              <MinutesCode code={m.code} state={m.state} />
            </dd>
            {m.state === 'approved' && (
              <dd className="text-xs text-emerald-700">{t('calendar.minutes.final')}</dd>
            )}
          </div>
          <div>
            <dt className="text-slate-500">{t('calendar.minutes.meeting')}</dt>
            <dd>
              <Link to={`/calendar?event=${m.eventId}`} className={cx('text-brand-700 hover:underline', TAP)}>
                {m.eventNumber ? (
                  <bdi dir="ltr" className="font-mono">
                    {m.eventNumber}
                  </bdi>
                ) : (
                  t('calendar.minutes.openMeeting')
                )}
              </Link>
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('calendar.minutes.department')}</dt>
            <dd>{m.departmentNameAr}</dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('calendar.minutes.organizer')}</dt>
            <dd>{m.organizerName}</dd>
          </div>
          {m.approvedByName && (
            <div>
              <dt className="text-slate-500">
                {t('calendar.minutes.approvedBy', { name: m.approvedByName })}
              </dt>
              <dd className="tabular">
                {m.approvedAt ? formatDate(m.approvedAt) : t('calendar.minutes.noValue')}
              </dd>
              {m.selfApproved && (
                <dd className="text-xs text-slate-500">{t('calendar.minutes.selfApproved')}</dd>
              )}
            </div>
          )}
          {m.amendsCode && (
            <div>
              <dt className="text-slate-500">{t('calendar.minutes.amendsLabel')}</dt>
              <dd>
                <Link
                  to={`/calendar/minutes/${m.amendsId}`}
                  className={cx('text-brand-700 hover:underline', TAP)}
                >
                  <bdi dir="ltr" className="font-mono">
                    {m.amendsCode}
                  </bdi>
                </Link>
              </dd>
              {m.amendmentReason && (
                <dd className="text-xs text-slate-500">
                  {t('calendar.minutes.amendmentReason', { reason: m.amendmentReason })}
                </dd>
              )}
            </div>
          )}
          {m.supersededByCode && (
            <div>
              <dt className="text-slate-500">{t('calendar.minutes.supersededByLabel')}</dt>
              <dd>
                <Link
                  to={`/calendar/minutes/${m.supersededById}`}
                  className={cx('text-brand-700 hover:underline', TAP)}
                >
                  <bdi dir="ltr" className="font-mono">
                    {m.supersededByCode}
                  </bdi>
                </Link>
              </dd>
            </div>
          )}
        </dl>
        {!m.code && m.state !== 'cancelled' && (
          <p className="mt-3 text-xs text-slate-500">{t('calendar.minutes.approveHint')}</p>
        )}
        {m.state === 'approved' && (
          <p className="mt-3 text-xs text-slate-500">{t('calendar.minutes.readOnly')}</p>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          {m.can.edit && (
            <Button variant="secondary" onClick={() => setDraft(draftOf(m))}>
              {t('calendar.minutes.edit')}
            </Button>
          )}
          {m.can.submit && (
            <Button loading={act.isPending} onClick={() => act.mutate('submit')}>
              {t('calendar.minutes.submit')}
            </Button>
          )}
          {m.can.approve && (
            <Button loading={act.isPending} onClick={() => act.mutate('approve')}>
              {t('calendar.minutes.approve')}
            </Button>
          )}
          {m.can.return && (
            <Button variant="secondary" onClick={() => setAsking('return')}>
              {t('calendar.minutes.return')}
            </Button>
          )}
          {m.can.amend && (
            <Button variant="secondary" onClick={() => setAsking('amend')}>
              {t('calendar.minutes.amend')}
            </Button>
          )}
          {m.can.cancel && (
            <Button variant="danger" onClick={() => setAsking('cancel')}>
              {t('calendar.minutes.cancel')}
            </Button>
          )}
        </div>
        {asking && (
          <div className="mt-4 space-y-2 rounded-lg bg-slate-50 p-3">
            {refusal && <Alert kind="error">{refusal}</Alert>}
            {asking === 'amend' && (
              <p className="text-xs text-slate-600">{t('calendar.minutes.amendHint')}</p>
            )}
            {asking === 'cancel' && m.state === 'approved' && (
              <p className="text-xs text-slate-600">{t('calendar.minutes.cancelApprovedHint')}</p>
            )}
            <Field label={t(REASON_LABEL[asking])} required error={errors.reason}>
              <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
            <FormActions className="md:justify-start">
              <Button
                variant={asking === 'cancel' ? 'danger' : 'primary'}
                loading={withReason.isPending}
                onClick={() => withReason.mutate(asking)}
              >
                {t('calendar.minutes.confirm')}
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setAsking(null);
                  setReason('');
                  clear();
                }}
              >
                {t('calendar.minutes.back')}
              </Button>
            </FormActions>
          </div>
        )}
      </Card>
      <Card
        title={t('calendar.minutes.attendance')}
        actions={
          <span className="text-xs text-slate-500">
            {t('calendar.minutes.presentCount', { present, total: m.attendees.length })}
          </span>
        }
      >
        {m.attendees.length ? (
          <ul className="grid gap-1 text-sm sm:grid-cols-2">
            {m.attendees.map((a) => (
              <li
                key={a.userId}
                className="flex items-center justify-between gap-2 border-b border-slate-100 py-1.5"
              >
                <span className="min-w-0 truncate">{a.nameAr}</span>
                <Badge tone={a.present ? 'green' : 'slate'}>
                  {a.present ? t('calendar.minutes.present') : t('calendar.minutes.absent')}
                </Badge>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-500">{t('calendar.minutes.noAttendees')}</p>
        )}
      </Card>
      <Card title={t('calendar.minutes.agenda')}>
        <Lines items={m.agenda} />
      </Card>
      <Card title={t('calendar.minutes.summary')}>
        {m.summary ? (
          <p className="whitespace-pre-wrap text-sm leading-7 text-slate-800">{m.summary}</p>
        ) : (
          <p className="text-sm text-slate-500">{t('calendar.minutes.nothing')}</p>
        )}
      </Card>
      <Card title={t('calendar.minutes.decisions')}>
        <Lines items={m.decisions} />
      </Card>
      <Card title={t('calendar.minutes.actionItems')}>
        {m.actionItems.length ? (
          <Table
            head={[
              t('calendar.minutes.actionText'),
              t('calendar.minutes.actionOwner'),
              t('calendar.minutes.actionDue'),
            ]}
          >
            {m.actionItems.map((a, i) => (
              <tr key={i}>
                <Td className="min-w-48 whitespace-pre-wrap">{a.text}</Td>
                <Td>{a.ownerNameAr || t('calendar.minutes.noOwner')}</Td>
                <Td>
                  {a.dueDate ? formatDate(`${a.dueDate}T12:00:00+03:00`) : t('calendar.minutes.noValue')}
                </Td>
              </tr>
            ))}
          </Table>
        ) : (
          <p className="text-sm text-slate-500">{t('calendar.minutes.nothing')}</p>
        )}
      </Card>
      <Card title={t('calendar.minutes.attachments')}>
        {m.attachments.length ? (
          <ul className="space-y-1">
            {m.attachments.map((f, i) => (
              <li key={f.attachmentId} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="min-w-0 break-words">
                  {f.fileName || t('calendar.minutes.file', { n: i + 1 })}
                </span>
                <Button variant="secondary" onClick={() => downloadAttachment(f.attachmentId)}>
                  {t('calendar.minutes.download')}
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-500">{t('calendar.minutes.noFiles')}</p>
        )}
      </Card>
      <Card title={t('calendar.minutes.log')}>
        <ol className="space-y-2 text-sm">
          {m.events.map((e, i) => (
            <li key={i} className="flex flex-wrap justify-between gap-2 border-b border-slate-100 pb-2">
              <span>
                <span className="font-medium">{e.typeAr}</span>
                {e.code && (
                  <bdi dir="ltr" className="ms-1 font-mono">
                    {e.code}
                  </bdi>
                )}
                {e.byName && (
                  <span className="text-slate-500"> {t('calendar.minutes.byName', { name: e.byName })}</span>
                )}
                {e.note && <span className="block whitespace-pre-wrap text-slate-700">{e.note}</span>}
              </span>
              <bdi className="whitespace-nowrap text-xs text-slate-500">{formatDateTime(e.at)}</bdi>
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
}

function Lines({ items }: { items: string[] }) {
  const { t } = useTranslation();
  if (!items.length) return <p className="text-sm text-slate-500">{t('calendar.minutes.nothing')}</p>;
  return (
    <ol className="list-decimal space-y-1 ps-5 text-sm text-slate-800">
      {items.map((x, i) => (
        <li key={i} className="whitespace-pre-wrap">
          {x}
        </li>
      ))}
    </ol>
  );
}
