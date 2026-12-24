import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get, patch, post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { canSetSharedEventStatus } from './_data';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { isoToLocalInput, localInputToIso } from '@/lib/dates';
import { useDepartments, lookupName } from '@/lib/lookups';
import { usePrefs } from '@/lib/preferences';
import { FileUploader, downloadAttachment } from '@/shared/files/FileUploader';
import { PeoplePicker } from '@/shared/ui/PeoplePicker';
import { Alert, Badge, Button, DateInput, Dialog, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Textarea, cx } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { FilterBar } from '@/shared/ui/FilterBar';
import { CalendarGrid, CalendarToolbar, useCalendarRange } from './CalendarGrid';
import { CheckList } from './ProjectsPage';
import { recordLink } from '@/lib/links';
import { EventDialog as LinkedEventDialog, type Ev } from '../calendar/EventDialog';
import { eventStatusLabel } from '../calendar/eventStatus';
import { departmentNames, sharedEventsPath, sharedItemDepartmentIds } from '../calendar/sharedDepartments';
import {
  SHARED_EVENT_TYPES,
  VISIT_TYPE_OPTIONS,
  visitTypeBody,
  visitTypeLabel,
  type SharedEventType,
} from '../calendar/eventForm';

interface SharedMeta {
  departments: { _id: string; code: string; nameAr: string }[];
  member: boolean;
  /** EP7 [DECISIONS §40 Q24]: the caller reads «التقويم المشترك» — a member, a department a rule names, a participant. */
  reader?: boolean;
  /** «القسم» [DECISIONS §35 BD-r (b)]: every department of the org structure, by its Arabic name. */
  filterDepartments?: { _id: string; code: string; nameAr: string }[];
  myDepartmentId: string | null;
  eventKinds: string[];
  prepStatuses: string[];
}
interface SharedEvent {
  _id: string;
  number: string;
  title: string;
  /** «فعالية» or «زيارة» with its «نوع الزيارة» (DECISIONS §52 هـ). */
  type?: string;
  visitType?: string;
  status: string;
  startAt: string;
  endAt: string;
  allDay: boolean;
  location?: string;
  description?: string;
  ownerId: string;
  participantIds: string[];
  departmentIds: string[];
  eventKind?: string;
  responsibleDepartmentId?: string;
  prepRequirements?: string;
  prepStartAt?: string;
  prepStatus?: string;
  attachmentIds: string[];
  startHijri?: string;
  tasks?: { _id: string; number: string; title: string; status: string; dueAt?: string }[];
  /** MKT §9's occasion; otherwise an event the rules of «التقويم المشترك» shared by its linked request (EP7, Q23). */
  shared?: boolean;
  ruleDepartmentIds?: string[];
  source?: 'event' | 'module';
  link?: { type: string; id: string; label?: string };
}
const prepTone = (status: string | undefined, list: string[]) => (!status ? 'slate' : status === list[list.length - 1] ? 'green' : status === list[0] ? 'slate' : 'amber') as 'slate' | 'green' | 'amber';

/**
 * التقويم المشترك [MKT §9] between Marketing, Sales and «التنمية» (التنمية المستدامة والشراكات): events, exhibitions,
 * conferences, environmental events and joint campaigns with their preparation — requirements, the date preparation
 * starts and its status — so every department is ready before the day. Day, week and month views. With the events the
 * rules shared and the modules' items, it shows every department's shared events the reader may read, and «القسم»
 * narrows them to one department on the server [DECISIONS §35 BD-r (b)]; each item names its departments.
 */
export function SharedCalendarPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const { user } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const cal = useCalendarRange('month');
  const meta = useQuery({ queryKey: ['calendar', 'shared', 'meta'], queryFn: () => get<SharedMeta>('/calendar/shared/meta'), staleTime: 60_000 });
  const from = new Date(cal.range.start.getTime() - 7 * 86_400_000);
  const to = new Date(cal.range.end.getTime() + 7 * 86_400_000);
  const department = params.get('department') ?? '';
  const setDepartment = (id: string) => {
    const next = new URLSearchParams(params);
    if (id) next.set('department', id);
    else next.delete('department');
    setParams(next, { replace: true });
  };
  const q = useQuery({
    queryKey: ['calendar', 'shared', cal.view, cal.range.start.toISOString(), department],
    queryFn: () => get<{ items: SharedEvent[] }>(sharedEventsPath(from, to, department)),
  });
  const [creating, setCreating] = useState(false);
  const selected = params.get('event');
  const select = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('event', id);
    else next.delete('event');
    setParams(next, { replace: true });
  };
  const deep = useQuery({ queryKey: ['calendar', 'event', selected], queryFn: () => get<SharedEvent>(`/calendar/events/${selected}`), enabled: !!selected });
  const [jumped, setJumped] = useState<string | null>(null);
  useEffect(() => {
    // A link from a notification opens the event on its own date.
    if (deep.data && jumped !== deep.data._id) {
      setJumped(deep.data._id);
      cal.jumpTo(new Date(deep.data.startAt));
    }
  }, [deep.data, jumped, cal]);
  const m = meta.data;
  const deptList = m?.filterDepartments;
  const chosen = deptList?.find((d) => d._id === department)?.nameAr;
  const namesOf = (e: SharedEvent) => departmentNames(sharedItemDepartmentIds(e), deptList).join(t('common.listSeparator'));
  return (
    <>
      <PageHeader
        title={t('mkt.shared.title')}
        subtitle={`${cal.title} · ${chosen ?? t('calendar.allDepartments')}`}
        actions={
          <>
            <CalendarToolbar cal={cal} />
            {m?.member && <Button onClick={() => setCreating(true)}>{t('mkt.shared.new')}</Button>}
          </>
        }
      />
      {m && !m.member && (
        <div className="mb-3">
          <Alert kind="info">
            {m.reader
              ? t('calendar.sharedReaderNote')
              : m.departments.length
                ? t('mkt.shared.notMember', {
                    names: m.departments.map((d) => d.nameAr).join(t('common.listSeparator')),
                  })
                : t('mkt.shared.notMemberNone')}
          </Alert>
        </div>
      )}
      {/* The department filter: on a phone behind the filter button; the period buttons stay in the header (DECISIONS §46 M3). */}
      <FilterBar
        className="mb-3 flex flex-wrap items-center gap-2"
        active={department ? 1 : 0}
        onClear={() => setDepartment('')}
      >
        <Select
          className="w-full sm:w-64"
          value={department}
          onChange={(e) => setDepartment(e.target.value)}
          aria-label={t('calendar.departmentFilter')}
        >
          <option value="">{t('calendar.allDepartments')}</option>
          {(deptList ?? []).map((d) => (
            <option key={d._id} value={d._id}>
              {d.nameAr}
            </option>
          ))}
        </Select>
        <span className="text-xs text-slate-500">{t('calendar.sharedDepartmentsHint')}</span>
      </FilterBar>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : (
        <CalendarGrid
          cal={cal}
          empty={t('mkt.shared.none')}
          items={q.data.items.map((e) => ({
            id: e._id,
            at: e.startAt,
            node: !e.shared ? (
              // EP7 [DECISIONS §40 Q23]: shared by its linked request — read only; a module's own item opens its record.
              <button
                type="button"
                onClick={() => {
                  const href = e.source === 'module' ? recordLink(e.link?.type, e.link?.id) : undefined;
                  if (href) navigate(href);
                  else if (e.source !== 'module') select(e._id);
                }}
                title={[e.title, namesOf(e)].filter(Boolean).join(' — ')}
                className={cx('block w-full rounded-md border-s-4 border-s-sky-600 bg-sky-50 px-1.5 py-1 text-start text-xs hover:bg-sky-100 max-md:min-h-11', e.status === 'cancelled' && 'text-slate-400 line-through')}
              >
                <span className="block truncate font-medium">{e.title}</span>
                {cal.view !== 'month' && (
                  <span className="block truncate text-slate-600 tabular">
                    {formatDate(e.startAt, { timeStyle: 'short' })} · {e.source === 'module' ? namesOf(e) : t('calendar.byLinkedRequest')}
                  </span>
                )}
                {cal.view !== 'month' && e.source !== 'module' && namesOf(e) && (
                  <span className="block truncate text-slate-500">{namesOf(e)}</span>
                )}
              </button>
            ) : (
              <button type="button" onClick={() => select(e._id)} title={[e.title, namesOf(e)].filter(Boolean).join(' — ')} className={cx('block w-full rounded-md border-s-4 border-s-brand-600 bg-brand-50 px-1.5 py-1 text-start text-xs hover:bg-brand-100 max-md:min-h-11', e.status === 'cancelled' && 'text-slate-400 line-through')}>
                <span className="block truncate font-medium">{e.title}</span>
                {cal.view !== 'month' && (
                  <span className="block truncate text-slate-600 tabular">
                    {formatDate(e.startAt, { timeStyle: 'short' })} {e.location && `· ${e.location}`}
                  </span>
                )}
                {cal.view !== 'month' && namesOf(e) && <span className="block truncate text-slate-500">{namesOf(e)}</span>}
                {e.prepStatus && cal.view !== 'month' && <Badge tone={prepTone(e.prepStatus, m?.prepStatuses ?? [])}>{e.prepStatus}</Badge>}
              </button>
            ),
          }))}
        />
      )}
      {creating && m && <EventDialog meta={m} onClose={() => setCreating(false)} />}
      {selected && m && deep.data && deep.data.shared && <EventView ev={deep.data} meta={m} onClose={() => select(null)} />}
      {selected && deep.data && !deep.data.shared && (
        <LinkedEventDialog ev={deep.data as unknown as Ev} meId={user?.id} onClose={() => select(null)} onChanged={() => qc.invalidateQueries({ queryKey: ['calendar'] })} />
      )}
    </>
  );
}

/** The inputs of MKT §9, in the spec's order. */
function EventDialog({ meta, onClose }: { meta: SharedMeta; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [f, setF] = useState({ title: '', type: 'event' as SharedEventType, visitType: '', eventKind: meta.eventKinds[0] ?? '', responsibleDepartmentId: meta.myDepartmentId ?? meta.departments[0]?._id ?? '', startAt: '', endAt: '', location: '', description: '', prepRequirements: '', prepStartAt: '', prepStatus: meta.prepStatuses[0] ?? '' });
  const [depts, setDepts] = useState<string[]>(meta.departments.map((d) => d._id));
  const [people, setPeople] = useState<string[]>([]);
  const [files, setFiles] = useState<string[]>([]);
  const [reminder, setReminder] = useState(true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () =>
      post('/calendar/events', {
        title: f.title,
        type: f.type,
        shared: true,
        eventKind: f.type === 'event' ? f.eventKind || undefined : undefined,
        ...visitTypeBody(f.type, f.visitType),
        responsibleDepartmentId: f.responsibleDepartmentId,
        participatingDepartmentIds: depts.filter((d) => d !== f.responsibleDepartmentId),
        startAt: localInputToIso(f.startAt),
        endAt: localInputToIso(f.endAt || f.startAt),
        location: f.location || undefined,
        description: f.description || undefined,
        prepRequirements: f.prepRequirements || undefined,
        prepStartAt: localInputToIso(f.prepStartAt),
        prepStatus: f.prepStatus || undefined,
        participantIds: people,
        attachmentIds: files,
        reminderMinutes: reminder ? [1440, 60] : [],
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['calendar'] });
      toast(t('mkt.common.saved'));
      onClose();
    },
    onError: (e) => {
      setErrors(fieldErrorsFrom(e));
      toast(errorMessage(e), 'error');
    },
  });
  const up = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <Dialog open onClose={onClose} title={t('mkt.shared.new')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label={t('mkt.shared.name')} required>
          <Input value={f.title} onChange={up('title')} required minLength={2} />
        </Field>
        <Field label={t('calendar.type')} error={errors.type}>
          <Select value={f.type} onChange={up('type')}>
            {SHARED_EVENT_TYPES.map((x) => (
              <option key={x} value={x}>
                {t(`calendar.types.${x}`)}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-2">
          {f.type === 'visit' ? (
            <Field label={t('calendar.visitType')} hint={t('calendar.visitTypeHint')} error={errors.visitType}>
              <Select value={f.visitType} onChange={up('visitType')}>
                <option value="">—</option>
                {VISIT_TYPE_OPTIONS.map((o) => (
                  <option key={o.code} value={o.code}>
                    {o.labelAr}
                  </option>
                ))}
              </Select>
            </Field>
          ) : (
            <Field label={t('mkt.shared.kind')} error={errors.eventKind}>
              <Select value={f.eventKind} onChange={up('eventKind')}>
                {meta.eventKinds.map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </Select>
            </Field>
          )}
          <Field label={t('mkt.shared.responsible')} required error={errors.responsibleDepartmentId}>
            <Select value={f.responsibleDepartmentId} onChange={up('responsibleDepartmentId')}>
              {meta.departments.map((d) => (
                <option key={d._id} value={d._id}>
                  {d.nameAr}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label={t('mkt.shared.participating')} hint={t('mkt.shared.participatingHint')}>
          <CheckList options={meta.departments.filter((d) => d._id !== f.responsibleDepartmentId).map((d) => ({ value: d._id, label: d.nameAr }))} value={depts} onChange={setDepts} />
        </Field>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Field label={t('mkt.shared.startAt')} required>
            <DateInput type="datetime-local" value={f.startAt} onChange={up('startAt')} required />
          </Field>
          <Field label={t('mkt.shared.endAt')}>
            <DateInput type="datetime-local" value={f.endAt} min={f.startAt} onChange={up('endAt')} />
          </Field>
        </div>
        <Field label={t('mkt.shared.location')}>
          <Input value={f.location} onChange={up('location')} />
        </Field>
        <Field label={t('mkt.shared.description')}>
          <Textarea rows={2} value={f.description} onChange={up('description')} />
        </Field>
        <Field label={t('mkt.shared.prepRequirements')}>
          <Textarea rows={2} value={f.prepRequirements} onChange={up('prepRequirements')} />
        </Field>
        <Field label={t('mkt.shared.people')}>
          <PeoplePicker value={people} onChange={setPeople} />
        </Field>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Field label={t('mkt.shared.prepStart')}>
            <DateInput type="datetime-local" value={f.prepStartAt} max={f.startAt} onChange={up('prepStartAt')} />
          </Field>
          <Field label={t('mkt.shared.prepStatus')} error={errors.prepStatus}>
            <Select value={f.prepStatus} onChange={up('prepStatus')}>
              {meta.prepStatuses.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </Select>
          </Field>
        </div>
        <FileUploader onUploaded={(a) => setFiles((s) => [...s, a.attachmentId])} label={t('mkt.shared.attachments')} />
        {!!files.length && <p className="text-xs text-slate-500">{t('mkt.shared.attached', { n: files.length })}</p>}
        <label className="flex items-center gap-2 text-sm text-slate-700 max-md:min-h-11">
          <input type="checkbox" className="size-4" checked={reminder} onChange={(e) => setReminder(e.target.checked)} />
          {t('mkt.shared.reminder')}
        </label>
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

function EventView({ ev, meta, onClose }: { ev: SharedEvent; meta: SharedMeta; onClose: () => void }) {
  const { t } = useTranslation();
  const { user, can } = useAuth();
  const { formatDate, formatDateTime } = usePrefs();
  const toast = useToast();
  const qc = useQueryClient();
  const depts = useDepartments();
  const responsible = !!ev.responsibleDepartmentId && ev.responsibleDepartmentId === meta.myDepartmentId;
  const [prepStatus, setPrepStatus] = useState(ev.prepStatus ?? '');
  const [prepRequirements, setPrepReq] = useState(ev.prepRequirements ?? '');
  const [prepStartAt, setPrepStart] = useState(isoToLocalInput(ev.prepStartAt));
  const done = {
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['calendar'] });
      toast(t('mkt.common.saved'));
    },
    onError: (e: unknown) => toast(errorMessage(e), 'error'),
  };
  const savePrep = useMutation({ mutationFn: () => patch(`/calendar/events/${ev._id}`, { prepStatus, prepRequirements, prepStartAt: localInputToIso(prepStartAt) ?? null }), ...done });
  const cancel = useMutation({ mutationFn: () => patch(`/calendar/events/${ev._id}`, { status: 'cancelled' }), ...done });
  const mayCancel = canSetSharedEventStatus(ev, user);
  return (
    <Dialog open onClose={onClose} title={ev.title}>
      <div className="space-y-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          {ev.type === 'visit' && (
            <Badge tone="brand">
              {[t('calendar.types.visit'), visitTypeLabel(ev.visitType)].filter(Boolean).join(' · ')}
            </Badge>
          )}
          {ev.eventKind && <Badge tone="brand">{ev.eventKind}</Badge>}
          <Badge>{eventStatusLabel(ev)}</Badge>
          {ev.prepStatus && <Badge tone={prepTone(ev.prepStatus, meta.prepStatuses)}>{`${t('mkt.shared.prepStatus')}: ${ev.prepStatus}`}</Badge>}
        </div>
        <dl className="grid grid-cols-[120px_1fr] gap-x-2 gap-y-1">
          <dt className="text-slate-500">{t('mkt.shared.startAt')}</dt>
          <dd className="tabular">
            {formatDate(ev.startAt, { dateStyle: 'full', timeStyle: 'short' })} <span className="text-xs text-slate-500">({ev.startHijri})</span>
          </dd>
          <dt className="text-slate-500">{t('mkt.shared.endAt')}</dt>
          <dd className="tabular">{formatDateTime(ev.endAt)}</dd>
          <dt className="text-slate-500">{t('mkt.shared.responsible')}</dt>
          <dd>{lookupName(depts.data?.items, ev.responsibleDepartmentId)}</dd>
          <dt className="text-slate-500">{t('mkt.shared.participating')}</dt>
          <dd>
            {ev.departmentIds
              .filter((d) => d !== ev.responsibleDepartmentId)
              .map((d) => lookupName(depts.data?.items, d))
              .join(t('common.listSeparator')) || '—'}
          </dd>
          {ev.location && (
            <>
              <dt className="text-slate-500">{t('mkt.shared.location')}</dt>
              <dd>{ev.location}</dd>
            </>
          )}
          {ev.prepStartAt && (
            <>
              <dt className="text-slate-500">{t('mkt.shared.prepStart')}</dt>
              <dd className="tabular">{formatDateTime(ev.prepStartAt)}</dd>
            </>
          )}
        </dl>
        {ev.description && <p className="whitespace-pre-wrap text-slate-800">{ev.description}</p>}
        {ev.prepRequirements && !responsible && (
          <div>
            <h3 className="font-semibold">{t('mkt.shared.prepRequirements')}</h3>
            <p className="whitespace-pre-wrap text-slate-800">{ev.prepRequirements}</p>
          </div>
        )}
        {responsible && ev.status !== 'cancelled' && (
          <div className="space-y-2 rounded-lg border border-slate-200 p-3">
            <h3 className="font-semibold">{t('mkt.shared.prepTitle')}</h3>
            <Field label={t('mkt.shared.prepRequirements')}>
              <Textarea rows={2} value={prepRequirements} onChange={(e) => setPrepReq(e.target.value)} />
            </Field>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Field label={t('mkt.shared.prepStart')}>
                <DateInput type="datetime-local" value={prepStartAt} onChange={(e) => setPrepStart(e.target.value)} />
              </Field>
              <Field label={t('mkt.shared.prepStatus')}>
                <Select value={prepStatus} onChange={(e) => setPrepStatus(e.target.value)}>
                  {meta.prepStatuses.map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </Select>
              </Field>
            </div>
            <Button onClick={() => savePrep.mutate()} loading={savePrep.isPending}>
              {t('mkt.shared.savePrep')}
            </Button>
          </div>
        )}
        {!responsible && <p className="text-xs text-slate-500">{t('mkt.shared.prepOwnerNote')}</p>}
        {!!ev.attachmentIds.length && (
          <div className="flex flex-wrap gap-2">
            {ev.attachmentIds.map((a, i) => (
              <Button key={a} variant="secondary" onClick={() => downloadAttachment(a)}>
                {t('mkt.shared.attachment', { n: i + 1 })}
              </Button>
            ))}
          </div>
        )}
        <div>
          <div className="mb-1 flex items-center justify-between">
            <h3 className="font-semibold">{t('mkt.shared.tasks')}</h3>
            {/* The Marketing task calendar opens for those who can see Marketing; others would be bounced home. */}
            {can('marketing.projects', 'view') && (
              <Link to={`/marketing/tasks?link=calendar_event:${ev._id}`} className="text-brand-700 hover:underline max-md:inline-flex max-md:min-h-11 max-md:items-center">
                {t('mkt.tasks.add')}
              </Link>
            )}
          </div>
          {!ev.tasks?.length ? (
            <p className="text-xs text-slate-500">{t('mkt.tasks.none')}</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {ev.tasks.map((x) => (
                <li key={x._id} className="flex items-center justify-between gap-2 py-1.5">
                  <Link to={`/tasks/${x._id}`} className="min-w-0 truncate text-brand-700 hover:underline max-md:py-3">
                    {x.title}
                  </Link>
                  <Badge>{t(`tasks.status.${x.status}`)}</Badge>
                </li>
              ))}
            </ul>
          )}
        </div>
        <FormActions className="pt-1">
          {mayCancel && ev.status !== 'cancelled' && (
            <Button variant="secondary" onClick={() => window.confirm(t('mkt.shared.cancelConfirm')) && cancel.mutate()}>
              {t('mkt.shared.cancel')}
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            {t('actions.close')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}
