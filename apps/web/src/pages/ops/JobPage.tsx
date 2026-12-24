import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { OpsActionDescriptor } from '@eayni/shared';
import { get, patch, post } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { isoToLocalInput, localInputToIso, riyadhToday } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, Dialog, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Textarea, cx } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { downloadAttachment } from '@/shared/files/FileUploader';
import { PHASE_TONE, mapsLink, useOpsMeta, type JobFull } from './_data';
import { JobContact } from './JobContact';
import { JobSalesFacts } from './JobSalesFacts';
import { JobMaterialSale } from './JobMaterialSale';
import { Attachments, FilesInput, LogList, PhotosGroup, Row, TAP, WeightLines, toLines, type Picked } from './_ui';
import { JobVisits } from './JobVisits';
import { JobScrapTasks } from './JobScrapTasks';
import { DiscussionPanel } from '../discussions/DiscussionsPage';

/** The record type a discussion on each source is tied to (Q7); a Customer Service transfer has none. */
const DISCUSSION_TYPE: Record<string, string | undefined> = {
  sales_request: 'sales_request',
  sus_initiative: 'sustainability_initiative',
  sus_destruction: 'sustainability_destruction',
};

/**
 * One request in Operations [OPS §2.1, §8.1; DECISIONS §28 Q1]: the source record read-only (its own number, data, files
 * and log), Operations' own file (assignee, site, proposed date, notes) and the Operations actions of the source's
 * workflow, applied through the source's port.
 */
export function JobPage() {
  const { type = '', id = '' } = useParams();
  const { t } = useTranslation();
  const { formatDate, formatDateTime } = usePrefs();
  const q = useQuery({ queryKey: ['ops', 'job', type, id], queryFn: () => get<JobFull>(`/ops/requests/${type}/${id}`) });
  const [action, setAction] = useState<OpsActionDescriptor | null>(null);
  const [editing, setEditing] = useState(false);
  const j = q.data;
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !j) return <Spinner />;
  const map = mapsLink(j.lat, j.lng, j.locationUrl);
  const extra = j.source.extra as {
    scrap?: { agreedPriceHalalas: number | null; actualWeightKg: number | null } | null;
    /** SR7 [DECISIONS §43 Q22]: files the source added after sending the request, with who added them and when. */
    newFiles?: { attachmentId: string; name: string; byName: string; at: string }[];
  };
  return (
    <>
      <PageHeader
        title={`${j.number} — ${j.beneficiaryName || j.serviceAr}`}
        subtitle={`${j.sourceAr} — ${j.departmentAr}`}
        actions={
          <Link to={j.source.link} className={cx('text-sm text-brand-700 hover:underline', TAP)}>
            {t('ops.job.openSource')}
          </Link>
        }
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title={t('ops.job.state')}>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={PHASE_TONE[j.phase] ?? 'slate'}>{j.stateAr}</Badge>
              <span className="text-sm text-slate-500">{j.phaseAr}</span>
              {j.late && <Badge tone="red">{t('ops.jobs.late')}</Badge>}
            </div>
            {j.scheduleDueAt && <p className="mt-2 text-sm text-slate-600">{t('ops.job.scheduleDue', { at: formatDateTime(j.scheduleDueAt) })}</p>}
            {j.can.act && (
              <div className="mt-3 flex flex-wrap gap-2">
                {!j.actions.length && <span className="text-sm text-slate-500">{t('ops.job.noActions')}</span>}
                {j.actions.map((a) => (
                  <Button key={a.code} variant={a.requireReason ? 'secondary' : 'primary'} onClick={() => setAction(a)}>
                    {a.labelAr}
                  </Button>
                ))}
              </div>
            )}
          </Card>
          <Card title={t('ops.job.sourceData')}>
            <Row label={t('ops.jobs.number')}>
              <span dir="ltr" className="font-mono">
                {j.number}
              </span>
            </Row>
            <Row label={t('ops.jobs.referredAt')}>{formatDateTime(j.referredAt)}</Row>
            <Row label={t('ops.jobs.department')}>{j.departmentAr}</Row>
            <Row label={t('ops.jobs.beneficiary')}>{j.beneficiaryName || '—'}</Row>
            <Row label={t('ops.jobs.service')}>{j.serviceAr}</Row>
            {j.requestedAt && <Row label={t('ops.job.requestedAt')}>{formatDate(j.requestedAt)}</Row>}
            {j.scheduledAt && <Row label={t('ops.job.scheduledAt')}>{formatDateTime(j.scheduledAt)}</Row>}
            {j.source.facts.map((f) => (
              <Row key={f.labelAr} label={f.labelAr}>
                {f.value}
              </Row>
            ))}
            {extra.scrap && (
              <>
                {/* OPS §2.2 step 5: Sales' agreed price, read-only (DECISIONS §28 Q2). */}
                <Row label={t('ops.job.agreedPrice')}>{extra.scrap.agreedPriceHalalas != null ? `${(extra.scrap.agreedPriceHalalas / 100).toLocaleString('ar-SA-u-nu-latn')} ${t('common.currency')}` : t('ops.job.noPriceYet')}</Row>
                {extra.scrap.actualWeightKg != null && <Row label={t('ops.job.actualWeight')}>{t('ops.job.kg', { n: extra.scrap.actualWeightKg.toLocaleString('ar-SA-u-nu-latn') })}</Row>}
              </>
            )}
            <div className="mt-3">
              <Attachments ids={j.source.attachmentIds} />
            </div>
            {!!extra.newFiles?.length && (
              <div className="mt-3 space-y-1">
                <div className="text-sm text-slate-500">{t('ops.job.newFiles')}</div>
                {extra.newFiles.map((f) => (
                  <div key={f.attachmentId} className="flex flex-wrap items-center gap-2 text-sm">
                    <Badge tone="amber">{t('ops.job.newFile')}</Badge>
                    <Button variant="ghost" onClick={() => downloadAttachment(f.attachmentId)}>
                      <span className="max-w-[14rem] truncate">{f.name}</span>
                    </Button>
                    <span className="text-xs text-slate-500">{t('ops.job.addedBy', { name: f.byName, at: formatDateTime(f.at) })}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>
          {/* OR4 (Q12–Q14): what Sales recorded — the visits asked, the contract, the named materials — in one block. */}
          <JobSalesFacts job={j} />
          {/* OR11 (Q40 (a), Q41 (a)): a material sale's load, the weight that left and the delivery note. */}
          <JobMaterialSale job={j} />
          <JobContact job={j} />
          {/* OR9 (Q38 (c)): where the money stands and the SAL §5.6 follow-up tasks, Sales' records. */}
          <JobScrapTasks job={j} />
          <JobVisits job={j} />
          <Card title={t('ops.job.sourceLog')}>
            <LogList items={j.source.log} />
          </Card>
          {/* OR2 [DECISIONS §44 Q6, Q7]: the source record's own threads — the same list its department sees on its page,
              addressed to the referring department unless another is chosen. A transfer keeps its question and answer. */}
          {DISCUSSION_TYPE[j.sourceType] && (
            <DiscussionPanel recordType={DISCUSSION_TYPE[j.sourceType]!} recordId={j.sourceId} defaultDepartmentCode={j.departmentCode} />
          )}
        </div>
        <div className="space-y-4">
          <Card title={t('ops.job.opsFile')} actions={j.can.edit ? <Button variant="secondary" onClick={() => setEditing(true)}>{t('actions.edit')}</Button> : undefined}>
            <Row label={t('ops.jobs.assignee')}>{j.assigneeName || t('ops.job.unassigned')}</Row>
            {j.teamName && <Row label={t('ops.job.team')}>{j.teamName}</Row>}
            <Row label={t('ops.job.proposedAt')}>{j.proposedAt ? formatDateTime(j.proposedAt) : '—'}</Row>
            <Row label={t('ops.jobs.region')}>{[j.region, j.city].filter(Boolean).join(' — ') || '—'}</Row>
            <Row label={t('ops.job.address')}>{j.address || '—'}</Row>
            {map && (
              <a href={map} target="_blank" rel="noreferrer" className="mt-2 inline-flex min-h-11 items-center text-sm text-brand-700 hover:underline">
                {t('ops.job.openMaps')}
              </a>
            )}
            {j.siteCorrected && <p className="text-xs text-slate-500">{t('ops.job.siteCorrected')}</p>}
            {j.notes && <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{j.notes}</p>}
            <div className="mt-2">
              <Attachments ids={j.attachmentIds} />
            </div>
          </Card>
          <Card title={t('ops.job.opsLog')}>
            <LogList items={j.events.map((e) => ({ at: e.at, byName: e.byName, labelAr: t(`ops.job.event.${e.type}`, { defaultValue: e.type }), note: [e.from, e.to].filter(Boolean).join(' ← ') + (e.note ? ` ${e.note}` : '') }))} />
          </Card>
        </div>
      </div>
      {action && <ActionDialog job={j} action={action} onClose={() => setAction(null)} />}
      {editing && <EditDialog job={j} onClose={() => setEditing(false)} />}
    </>
  );
}

function ActionDialog({ job, action, onClose }: { job: JobFull; action: OpsActionDescriptor; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const meta = useOpsMeta();
  // Q14: a transfer's result starts from what the last visit recorded; the employee edits it.
  const lastVisit = (job.source.extra as { lastVisit?: { summary: string } }).lastVisit;
  const [values, setValues] = useState<Record<string, string>>(action.code === 'complete' && lastVisit ? { result: lastVisit.summary } : {});
  const [files, setFiles] = useState<Record<string, Picked[]>>({});
  const [lines, setLines] = useState<Record<string, string>>({});
  const [photos, setPhotos] = useState<Picked[]>([]);
  const [receivedAt, setReceivedAt] = useState(riyadhToday());
  const [reason, setReason] = useState('');
  const m = useMutation({
    mutationFn: () => {
      const out: Record<string, unknown> = {};
      for (const f of action.fields) {
        const v = values[f.key];
        if (f.kind === 'files' || f.kind === 'photos') out[f.key] = (files[f.key] ?? []).map((x) => x.attachmentId);
        else if (f.kind === 'receipt') out[f.key] = { receivedAt, lines: toLines(lines), photoAttachmentIds: photos.map((p) => p.attachmentId) };
        else if (!v) continue;
        else if (f.kind === 'datetime') out[f.key] = localInputToIso(v);
        else if (f.kind === 'kg' || f.kind === 'number') out[f.key] = Number(v);
        else out[f.key] = v;
      }
      return post<JobFull>(`/ops/requests/${job.sourceType}/${job.sourceId}/actions`, { action: action.code, values: out, ...(reason.trim() ? { reason: reason.trim() } : {}) });
    },
    onSuccess: (j) => {
      qc.setQueryData(['ops', 'job', job.sourceType, job.sourceId], j);
      qc.invalidateQueries({ queryKey: ['ops', 'requests'] });
      qc.invalidateQueries({ queryKey: ['ops', 'home'] });
      toast(t('ops.job.done'));
      onClose();
    },
  });
  const errors = fieldErrorsFrom(m.error);
  // DECISIONS §52 و: an assessment's result needs one photo at least — the API refuses it without, the form says so first.
  const photosMissing = action.fields.some((f) => f.kind === 'photos' && f.required && !files[f.key]?.length);
  return (
    <Dialog open onClose={onClose} title={action.labelAr}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        {action.fields.map((f) =>
          f.kind === 'photos' ? (
            <PhotosGroup
              key={f.key}
              label={f.labelAr}
              required={f.required}
              error={errors[f.key]}
              hint={f.required && !files[f.key]?.length ? t('files.resultPhotoRequired') : undefined}
              files={files[f.key] ?? []}
              onChange={(next) => setFiles((s) => ({ ...s, [f.key]: next }))}
            />
          ) : (
            <Field
              key={f.key}
              label={f.labelAr}
              required={f.required}
              error={errors[f.key] ?? errors[`receipt.${f.key}`]}
            >
              {f.kind === 'datetime' ? (
                <Input type="datetime-local" value={values[f.key] ?? ''} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
              ) : f.kind === 'date' ? (
                <Input type="date" value={values[f.key] ?? ''} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
              ) : f.kind === 'kg' || f.kind === 'number' ? (
                <Input type="number" dir="ltr" inputMode="numeric" min="0" step="1" value={values[f.key] ?? ''} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
              ) : f.kind === 'textarea' ? (
                <Textarea rows={3} value={values[f.key] ?? ''} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
              ) : f.kind === 'files' ? (
                <FilesInput files={files[f.key] ?? []} onChange={(next) => setFiles({ ...files, [f.key]: next })} />
              ) : f.kind === 'user' ? (
                <Select value={values[f.key] ?? job.assigneeUserId ?? ''} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}>
                  <option value="">{t('ops.job.unassigned')}</option>
                  {meta.data?.people.filter((p) => job.sourceType !== 'cs_transfer' || p.desk || p.userId === job.assigneeUserId).map((p) => (
                    <option key={p.userId} value={p.userId}>
                      {p.fullNameAr}
                    </option>
                  ))}
                </Select>
              ) : f.kind === 'receipt' ? (
                <div className="space-y-2">
                  <Input type="date" value={receivedAt} max={riyadhToday()} onChange={(e) => setReceivedAt(e.target.value)} aria-label={t('ops.weights.receivedAt')} />
                  <WeightLines meta={meta.data} lines={lines} onChange={setLines} />
                  <FilesInput files={photos} onChange={setPhotos} label={t('ops.weights.photos')} camera />
                </div>
              ) : (
                <Input value={values[f.key] ?? ''} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
              )}
            </Field>
          ),
        )}
        {action.requireReason && (
          <Field label={t('ops.job.reason')} required error={errors.reason}>
            <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" disabled={m.isPending || photosMissing}>
            {t('actions.confirm')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

function EditDialog({ job, onClose }: { job: JobFull; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const meta = useOpsMeta();
  const [assignee, setAssignee] = useState(job.assigneeUserId ?? '');
  const [teamId, setTeamId] = useState(job.teamId ?? '');
  const [reason, setReason] = useState('');
  const [proposedAt, setProposedAt] = useState(isoToLocalInput(job.proposedAt));
  const [region, setRegion] = useState(job.region);
  const [city, setCity] = useState(job.city);
  const [address, setAddress] = useState(job.address);
  const [lat, setLat] = useState(job.lat != null ? String(job.lat) : '');
  const [lng, setLng] = useState(job.lng != null ? String(job.lng) : '');
  const [notes, setNotes] = useState(job.notes);
  const [files, setFiles] = useState<Picked[]>([]);
  const cities = meta.data?.cities[region] ?? [];
  const reassigning = !!job.assigneeUserId && assignee !== job.assigneeUserId;
  const m = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> = {};
      if (assignee !== (job.assigneeUserId ?? '')) body.assigneeUserId = assignee || null;
      if (reassigning) body.reason = reason;
      if (teamId !== (job.teamId ?? '')) body.teamId = teamId || null;
      if (proposedAt !== isoToLocalInput(job.proposedAt)) body.proposedAt = proposedAt ? localInputToIso(proposedAt) : null;
      if (region !== job.region) body.region = region;
      if (city !== job.city) body.city = city;
      if (address !== job.address) body.address = address;
      if (lat !== (job.lat != null ? String(job.lat) : '')) body.lat = lat ? Number(lat) : null;
      if (lng !== (job.lng != null ? String(job.lng) : '')) body.lng = lng ? Number(lng) : null;
      if (notes !== job.notes) body.notes = notes;
      if (files.length) body.addAttachmentIds = files.map((f) => f.attachmentId);
      return patch<JobFull>(`/ops/requests/${job.sourceType}/${job.sourceId}`, body);
    },
    onSuccess: (j) => {
      qc.setQueryData(['ops', 'job', job.sourceType, job.sourceId], j);
      qc.invalidateQueries({ queryKey: ['ops', 'requests'] });
      toast(t('ops.job.saved'));
      onClose();
    },
  });
  const errors = fieldErrorsFrom(m.error);
  // «تحديد المواقع» [OPS §7]: read from the phone only when the employee asks (DECISIONS §28 Q6).
  const here = () =>
    navigator.geolocation?.getCurrentPosition(
      (p) => (setLat(p.coords.latitude.toFixed(6)), setLng(p.coords.longitude.toFixed(6))),
      () => toast(t('ops.job.locationDenied'), 'error'),
    );
  return (
    <Dialog open onClose={onClose} title={t('ops.job.opsFile')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        <Field label={t('ops.jobs.assignee')} error={errors.assigneeUserId}>
          <Select value={assignee} onChange={(e) => setAssignee(e.target.value)}>
            <option value="">{t('ops.job.unassigned')}</option>
            {/* OR1: a Customer Service transfer is handled by the desk only — the server refuses a field employee there. */}
            {meta.data?.people.filter((p) => job.sourceType !== 'cs_transfer' || p.desk || p.userId === job.assigneeUserId).map((p) => (
              <option key={p.userId} value={p.userId}>
                {p.fullNameAr}
                {p.desk ? '' : ` — ${t('ops.job.fieldStaff')}`}
              </option>
            ))}
          </Select>
        </Field>
        {reassigning && (
          <Field label={t('ops.job.reassignReason')} required error={errors.reason}>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}
        {!!meta.data?.teams.length && (
          <Field label={t('ops.job.team')} error={errors.teamId}>
            <Select value={teamId} onChange={(e) => setTeamId(e.target.value)}>
              <option value="">—</option>
              {meta.data.teams.map((tm) => (
                <option key={tm._id} value={tm._id}>
                  {tm.nameAr}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label={t('ops.job.proposedAt')} error={errors.proposedAt}>
          <Input type="datetime-local" value={proposedAt} onChange={(e) => setProposedAt(e.target.value)} />
        </Field>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Field label={t('ops.jobs.region')} error={errors.region}>
            <Select value={region} onChange={(e) => setRegion(e.target.value)}>
              <option value="">—</option>
              {meta.data?.regions.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('ops.jobs.city')} hint={cities.length ? undefined : t('ops.job.cityFreeText')}>
            {cities.length ? (
              <Select value={city} onChange={(e) => setCity(e.target.value)}>
                <option value="">—</option>
                {cities.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            ) : (
              <Input value={city} onChange={(e) => setCity(e.target.value)} />
            )}
          </Field>
        </div>
        <Field label={t('ops.job.address')}>
          <Input value={address} onChange={(e) => setAddress(e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('ops.job.lat')} error={errors.lat}>
            <Input dir="ltr" inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} />
          </Field>
          <Field label={t('ops.job.lng')} error={errors.lng}>
            <Input dir="ltr" inputMode="decimal" value={lng} onChange={(e) => setLng(e.target.value)} />
          </Field>
        </div>
        <Button type="button" variant="secondary" onClick={here}>
          {t('ops.job.useMyLocation')}
        </Button>
        <Field label={t('ops.job.notes')}>
          <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <FilesInput files={files} onChange={setFiles} />
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" disabled={m.isPending}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}
