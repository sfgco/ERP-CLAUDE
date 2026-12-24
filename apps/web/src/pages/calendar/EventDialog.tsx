import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link as LinkIcon } from 'lucide-react';
import { EVENT_STATUSES, type EventStatus, type EventType } from '@eayni/shared';
import { usePrefs } from '@/lib/preferences';
import { patch } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { recordLink } from '@/lib/links';
import { localInputToIso } from '@/lib/dates';
import { lookupName, useDepartments } from '@/lib/lookups';
import { Alert, Badge, Button, DateInput, Dialog, Field, Input, Select, Textarea, cx } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { eventStatusLabel, statusTone, type CalendarStatus } from './eventStatus';
import { EventMinutesPanel } from './MinutesPages';
import { mayActOnEvent, visitTypeLabel } from './eventForm';

/** One calendar item as `GET /calendar/events` returns it [EP §13]. */
export interface Ev {
  _id: string;
  title: string;
  type: EventType;
  /** An event's own status, or the state of the module record it shows (a visit's — QA-b CAL-1). */
  status: CalendarStatus;
  startAt: string;
  endAt: string;
  allDay?: boolean;
  location?: string;
  locationUrl?: string;
  meetingUrl?: string;
  description?: string;
  outcome?: string;
  nextFollowUpAt?: string | null;
  /** SAL §9: «نوع الاجتماع», the organizer of an event, and the one-time Marketing notice. */
  meetingType?: string;
  organizer?: string;
  needsMarketing?: boolean;
  marketingNotifiedAt?: string | null;
  participantIds?: string[];
  ownerId?: string;
  /** The organizer's name, for the title line (Q22 (a)). */
  ownerNameAr?: string;
  /** «اجتماع داخلي للقسم» of the department in `departmentIds` (Q22 (b)). */
  departmentMeeting?: boolean;
  departmentIds?: string[];
  /** «اجتماع للجميع» (DECISIONS §52 ج): every employee is invited. */
  allStaffMeeting?: boolean;
  /** «نوع الزيارة» of a «زيارة», a code of Operations' list (DECISIONS §52 هـ). */
  visitType?: string;
  /** MKT §9 occasion; the departments the shared-calendar rules added (Q23). */
  shared?: boolean;
  ruleDepartmentIds?: string[];
  /**
   * How the caller sees it: as before, as any employee (a meeting of every employee), as a member of the department, or
   * by a shared-calendar rule — the last three read only.
   */
  viewAs?: 'edit' | 'all_staff' | 'department' | 'rule';
  readOnly: boolean;
  source: 'event' | 'module';
  link?: { type: string; id: string; label?: string };
  startHijri: string;
}

export const typeColor: Record<EventType, string> = {
  meeting: 'bg-sky-500',
  visit: 'bg-amber-500',
  training: 'bg-violet-500',
  interview: 'bg-teal-500', // H3b recruitment interviews [HR §3.2.6]
  secondment: 'bg-fuchsia-500',
  follow_up: 'bg-emerald-500',
  event: 'bg-rose-500',
  task: 'bg-slate-500',
  other: 'bg-slate-400',
};
export { statusTone };
const linkTo = (l?: { type: string; id: string }) => recordLink(l?.type, l?.id); // review H6

/** Event details: status / outcome for owner and participants, reschedule, linked record [EP §13.11–13.12]. */
export function EventDialog({
  ev,
  onClose,
  meId,
  onChanged,
}: {
  ev: Ev | null;
  onClose: () => void;
  meId?: string;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const toast = useToast();
  const depts = useDepartments();
  const [mode, setMode] = useState<'status' | 'reschedule' | 'marketing' | null>(null);
  const [status, setStatus] = useState<EventStatus>('done');
  const [outcome, setOutcome] = useState('');
  const [nextFollowUp, setNextFollowUp] = useState('');
  const [organizer, setOrganizer] = useState('');
  const [mLocation, setMLocation] = useState('');
  const [startAt, setStartAt] = useState('');
  const [endAt, setEndAt] = useState('');
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      patch<{ marketingNotice?: string }>(`/calendar/events/${ev!._id}`, body),
    onSuccess: (r) => {
      onChanged();
      setMode(null);
      toast(
        r?.marketingNotice === 'sent'
          ? t('calendar.marketingSent')
          : r?.marketingNotice === 'no_department'
            ? t('calendar.marketingNoDept')
            : t('actions.save'),
        r?.marketingNotice === 'no_department' ? 'error' : undefined,
      );
      onClose();
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  if (!ev) return null;
  // The organizer and the participants act on it; a meeting of every employee, its organizer alone (§52 ج).
  const mayAct = mayActOnEvent(ev, meId);
  const href = linkTo(ev.link);
  return (
    <Dialog open onClose={onClose} title={ev.title}>
      <div className="space-y-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className={cx('size-2.5 rounded-full', typeColor[ev.type])} aria-hidden />
          <span>{t(`calendar.types.${ev.type}`)}</span>
          <Badge tone={statusTone[ev.status]}>{eventStatusLabel(ev)}</Badge>
        </div>
        {ev.viewAs === 'department' && <Alert kind="info">{t('calendar.readOnlyDepartment')}</Alert>}
        {ev.viewAs === 'all_staff' && <Alert kind="info">{t('calendar.readOnlyAllStaff')}</Alert>}
        {ev.viewAs === 'rule' && <Alert kind="info">{t('calendar.readOnlyRule')}</Alert>}
        <dl className="grid grid-cols-[110px_1fr] gap-x-2 gap-y-1">
          {ev.ownerNameAr && (
            <>
              <dt className="text-slate-500">{t('calendar.organizerName')}</dt>
              <dd>{ev.ownerNameAr}</dd>
            </>
          )}
          {ev.departmentMeeting && (
            <>
              <dt className="text-slate-500">{t('calendar.departmentMeeting')}</dt>
              <dd>{lookupName(depts.data?.items, ev.departmentIds?.[0]) || '—'}</dd>
            </>
          )}
          {ev.allStaffMeeting && (
            <>
              <dt className="text-slate-500">{t('calendar.audience')}</dt>
              <dd>{t('calendar.audiences.all_staff')}</dd>
            </>
          )}
          {ev.type === 'visit' && visitTypeLabel(ev.visitType) && (
            <>
              <dt className="text-slate-500">{t('calendar.visitType')}</dt>
              <dd>{visitTypeLabel(ev.visitType)}</dd>
            </>
          )}
          {!!ev.ruleDepartmentIds?.length && (
            <>
              <dt className="text-slate-500">{t('calendar.sharedWith')}</dt>
              <dd>
                {ev.ruleDepartmentIds
                  .map((d) => lookupName(depts.data?.items, d))
                  .filter(Boolean)
                  .join(t('common.listSeparator'))}
              </dd>
            </>
          )}
          <dt className="text-slate-500">{t('calendar.start')}</dt>
          <dd className="tabular">
            {formatDate(
              ev.startAt,
              ev.allDay ? { dateStyle: 'full' } : { dateStyle: 'full', timeStyle: 'short' },
            )}
            <span className="ms-2 text-xs text-slate-500">({ev.startHijri})</span>
          </dd>
          <dt className="text-slate-500">{t('calendar.end')}</dt>
          <dd className="tabular">
            {formatDate(
              ev.endAt,
              ev.allDay ? { dateStyle: 'medium' } : { dateStyle: 'medium', timeStyle: 'short' },
            )}
          </dd>
          {ev.meetingType && (
            <>
              <dt className="text-slate-500">{t('calendar.meetingType')}</dt>
              <dd>{ev.meetingType}</dd>
            </>
          )}
          {ev.location && (
            <>
              <dt className="text-slate-500">{t('calendar.location')}</dt>
              <dd>{ev.location}</dd>
            </>
          )}
          {ev.locationUrl && (
            <>
              <dt className="text-slate-500">{t('calendar.locationUrl')}</dt>
              <dd>
                <a
                  href={ev.locationUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="break-all text-brand-700 hover:underline max-md:inline-block max-md:py-3"
                  dir="ltr"
                >
                  {ev.locationUrl}
                </a>
              </dd>
            </>
          )}
          {ev.organizer && (
            <>
              <dt className="text-slate-500">{t('calendar.organizer')}</dt>
              <dd>{ev.organizer}</dd>
            </>
          )}
          {ev.meetingUrl && (
            <>
              <dt className="text-slate-500">{t('calendar.meetingUrl')}</dt>
              <dd>
                <a
                  href={ev.meetingUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="break-all text-brand-700 hover:underline max-md:inline-block max-md:py-3"
                  dir="ltr"
                >
                  {ev.meetingUrl}
                </a>
              </dd>
            </>
          )}
          {ev.description && (
            <>
              <dt className="text-slate-500">{t('tasks.description')}</dt>
              <dd className="whitespace-pre-wrap">{ev.description}</dd>
            </>
          )}
          {ev.outcome && (
            <>
              <dt className="text-slate-500">{t('calendar.outcome')}</dt>
              <dd className="whitespace-pre-wrap">{ev.outcome}</dd>
            </>
          )}
          {ev.nextFollowUpAt && (
            <>
              <dt className="text-slate-500">{t('calendar.nextFollowUp')}</dt>
              <dd className="tabular">
                {formatDate(ev.nextFollowUpAt, { dateStyle: 'medium', timeStyle: 'short' })}
              </dd>
            </>
          )}
          {ev.link && (
            <>
              <dt className="text-slate-500">{t('calendar.linkedRecord')}</dt>
              <dd>
                {href ? (
                  <a
                    href={href}
                    className="inline-flex items-center gap-1 text-brand-700 hover:underline max-md:min-h-11"
                  >
                    <LinkIcon className="size-3" aria-hidden /> {ev.link.label ?? ev.link.id}
                  </a>
                ) : (
                  (ev.link.label ?? ev.link.id)
                )}
              </dd>
            </>
          )}
        </dl>
        {ev.marketingNotifiedAt && (
          <Alert kind="success">
            {t('calendar.marketingNotifiedOn', {
              date: formatDate(ev.marketingNotifiedAt, { dateStyle: 'medium' }),
            })}
          </Alert>
        )}
        {/* The meeting's minutes [EP §13; DECISIONS §47 NUM2 M10]: the API says who reads them and who writes them. */}
        {ev.type === 'meeting' && ev.source === 'event' && <EventMinutesPanel eventId={ev._id} />}
        {mayAct && (
          <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
            <Button variant="secondary" onClick={() => setMode('status')}>
              {t('calendar.setStatus')}
            </Button>
            {ev.ownerId === meId && (
              <Button variant="secondary" onClick={() => setMode('reschedule')}>
                {t('calendar.reschedule')}
              </Button>
            )}
            {ev.ownerId === meId && !ev.marketingNotifiedAt && (
              <Button
                variant="secondary"
                onClick={() => {
                  setOrganizer(ev.organizer ?? '');
                  setMLocation(ev.location ?? '');
                  setMode('marketing');
                }}
              >
                {t('calendar.notifyMarketing')}
              </Button>
            )}
            {ev.ownerId === meId && (
              <Button
                variant="ghost"
                onClick={() =>
                  window.confirm(t('calendar.cancelConfirm')) && save.mutate({ status: 'cancelled' })
                }
              >
                {t('calendar.cancelEvent')}
              </Button>
            )}
          </div>
        )}
        {mode === 'status' && (
          <div className="space-y-2 rounded-lg bg-slate-50 p-3">
            <Field label={t('common.status')}>
              <Select value={status} onChange={(e) => setStatus(e.target.value as EventStatus)}>
                {EVENT_STATUSES.filter((s) => s !== 'rescheduled').map((s) => (
                  <option key={s} value={s}>
                    {t(`calendar.statuses.${s}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label={t('calendar.outcome')}
              hint={ev.link?.type === 'customer' ? t('calendar.outcomeToLogHint') : undefined}
            >
              <Textarea rows={2} value={outcome} onChange={(e) => setOutcome(e.target.value)} />
            </Field>
            <Field label={t('calendar.nextFollowUp')}>
              <DateInput
                type="datetime-local"
                value={nextFollowUp}
                onChange={(e) => setNextFollowUp(e.target.value)}
              />
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setMode(null)}>
                {t('actions.cancel')}
              </Button>
              <Button
                loading={save.isPending}
                onClick={() =>
                  save.mutate({
                    status,
                    outcome: outcome || undefined,
                    nextFollowUpAt: nextFollowUp ? localInputToIso(nextFollowUp) : undefined,
                  })
                }
              >
                {t('actions.save')}
              </Button>
            </div>
          </div>
        )}
        {mode === 'marketing' && (
          <div className="space-y-2 rounded-lg bg-slate-50 p-3">
            <p className="text-xs text-slate-600">{t('calendar.marketingHint')}</p>
            <Field label={t('calendar.location')} required>
              <Input value={mLocation} onChange={(e) => setMLocation(e.target.value)} />
            </Field>
            <Field label={t('calendar.organizer')} required>
              <Input value={organizer} onChange={(e) => setOrganizer(e.target.value)} />
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setMode(null)}>
                {t('actions.cancel')}
              </Button>
              <Button
                disabled={!organizer.trim() || !mLocation.trim()}
                loading={save.isPending}
                onClick={() => save.mutate({ needsMarketing: true, organizer, location: mLocation })}
              >
                {t('calendar.notifyMarketing')}
              </Button>
            </div>
          </div>
        )}
        {mode === 'reschedule' && (
          <div className="space-y-2 rounded-lg bg-slate-50 p-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('calendar.start')} required>
                <DateInput
                  type="datetime-local"
                  value={startAt}
                  onChange={(e) => setStartAt(e.target.value)}
                />
              </Field>
              <Field label={t('calendar.end')} required>
                <DateInput type="datetime-local" value={endAt} onChange={(e) => setEndAt(e.target.value)} />
              </Field>
            </div>
            <p className="text-xs text-slate-500">{t('calendar.rescheduleHint')}</p>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setMode(null)}>
                {t('actions.cancel')}
              </Button>
              <Button
                disabled={!startAt || !endAt}
                loading={save.isPending}
                onClick={() =>
                  save.mutate({ startAt: localInputToIso(startAt), endAt: localInputToIso(endAt) })
                }
              >
                {t('calendar.reschedule')}
              </Button>
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}
