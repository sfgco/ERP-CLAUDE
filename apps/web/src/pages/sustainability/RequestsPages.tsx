import { useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { SUS_REQUEST_STATES, SUS_REQUEST_STATE_AR } from '@eayni/shared';
import { get, patch, post } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { localInputToIso, riyadhToday } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { activeFilterCount, Alert, Badge, Button, Card, cx, DateInput, Dialog, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { useToast } from '@/shared/ui/Toast';
import { PageLink } from '@/shared/layout/guards';
import { downloadAttachment } from '@/shared/files/FileUploader';
import { KIND_PATH, REQUEST_TONE, REVENUE_TONE, kg, query, sar, useEntities, useSusMeta, type ActionView, type RequestCard, type RequestFull, type RequestKind } from './_data';
import { Attachments, FilesInput, LogList, Row, SusTabs, TAP, TAP_ROW, useFiles } from './_ui';
import { EntityDialog } from './EntitiesPage';
import { VisitFiles } from './VisitFiles';

/**
 * المبادرات [SUS §6] وطلبات إتلاف المواد مجاناً [SUS §9]. The same pages serve Sustainability and the Operations
 * queue «الوارد من التنمية المستدامة»: the API decides what each caller sees and may do. Sustainability registers and
 * follows the request; Operations sets the appointment and uploads photos and weights on the same record [SUS §13].
 */
interface List {
  items: RequestCard[];
  total: number;
  totalReceivedKg: number;
}
const titleOf = (r: RequestCard) => r.nameAr ?? r.entityName;

// ---- Lists -----------------------------------------------------------------------------------------
function RequestsList({ kind, incoming }: { kind: RequestKind; incoming: boolean }) {
  const { t } = useTranslation();
  const { formatDate, formatDateTime } = usePrefs();
  const meta = useSusMeta();
  const [sp, setSp] = useSearchParams();
  // «تسجيل جديد» (SR2, DECISIONS §43 Q6): `?new=1` opens the form, with the entity of `entityId` filled in.
  const [creating, setCreating] = useState(() => !incoming && sp.get('new') === '1');
  const f = { state: sp.get('state') ?? '', open: sp.get('open') ?? (incoming ? 'true' : ''), entityId: sp.get('entityId') ?? '', region: sp.get('region') ?? '', materialCode: sp.get('materialCode') ?? '', q: sp.get('q') ?? '' };
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(sp);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k === 'state' && v) next.delete('open');
    if (k === 'open' && incoming && !v) next.set('open', 'false');
    setSp(next, { replace: true });
  };
  const params = { view: incoming ? 'incoming' : 'sustainability', state: f.state, open: !f.state && f.open === 'true' ? true : undefined, entityId: f.entityId, region: f.region, materialCode: f.materialCode, q: f.q };
  const q = useQuery({ queryKey: ['sus', kind, 'list', params], queryFn: () => get<List>(`/sustainability/${KIND_PATH[kind]}${query(params)}`) });
  const canCreate = !incoming && (kind === 'initiative' ? meta.data?.can.createInitiative : meta.data?.can.createDestruction);
  const base = `/sustainability/${KIND_PATH[kind]}`;
  const search = useRef<HTMLInputElement>(null);
  return (
    <>
      <div className="mb-3 flex flex-wrap items-end gap-2 max-md:items-start">
        {/* On a phone the filters fold behind the filter button [DECISIONS §46 M1, M6]; from `md` up the row as it was. The
            row's tops line up on a phone, where the filter button's own row carries a bottom margin. */}
        <FilterBar
          className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-4"
          active={activeFilterCount(f, { defaults: { open: incoming ? 'true' : '' } })}
          onClear={() => {
            const next = new URLSearchParams();
            if (incoming) next.set('open', 'true');
            setSp(next, { replace: true });
            if (search.current) search.current.value = '';
          }}
        >
          <Input ref={search} placeholder={t('sus.requests.search')} defaultValue={f.q} onBlur={(e) => set('q', e.target.value.trim())} onKeyDown={(e) => e.key === 'Enter' && set('q', (e.target as HTMLInputElement).value.trim())} />
          <Select value={f.state || (f.open === 'true' ? '__open' : '')} onChange={(e) => (e.target.value === '__open' ? (set('state', ''), set('open', 'true')) : (set('open', ''), set('state', e.target.value)))} aria-label={t('sus.common.status')}>
            <option value="">{t('sus.requests.allStates')}</option>
            <option value="__open">{t('sus.requests.openOnly')}</option>
            {SUS_REQUEST_STATES.map((s) => (
              <option key={s} value={s}>
                {SUS_REQUEST_STATE_AR[kind][s]}
              </option>
            ))}
          </Select>
          <Select value={f.region} onChange={(e) => set('region', e.target.value)} aria-label={t('sus.common.region')}>
            <option value="">{t('sus.common.allRegions')}</option>
            {meta.data?.regions.map((x) => <option key={x}>{x}</option>)}
          </Select>
          <Select value={f.materialCode} onChange={(e) => set('materialCode', e.target.value)} aria-label={t('sus.common.material')}>
            <option value="">{t('sus.common.allMaterials')}</option>
            {meta.data?.materials.map((m) => (
              <option key={m.code} value={m.code}>
                {m.nameAr}
              </option>
            ))}
          </Select>
        </FilterBar>
        {canCreate && <Button onClick={() => setCreating(true)}>{t(`sus.${kind}.add`)}</Button>}
      </div>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t(incoming ? 'sus.requests.emptyIncoming' : `sus.${kind}.empty`)} />
      ) : (
        <>
          {/* Phone: cards, one tap to open (field staff work from phones — OPS §7). Desktop: table. Both switch at `md`,
              the app's one phone width (DECISIONS §46 M6). */}
          <ul className="space-y-2 md:hidden">
            {q.data.items.map((r) => (
              <li key={r._id}>
                <Link to={`${base}/${r._id}`} className="block rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
                  <div className="flex items-start justify-between gap-2">
                    <span className="min-w-0 font-medium text-slate-900">{titleOf(r)}</span>
                    <Badge tone={r.overdue ? 'red' : REQUEST_TONE[r.state]}>{r.stateAr}</Badge>
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    <span className="tabular">{r.number}</span> · {r.entityName} · {r.region}
                  </div>
                  <div className="mt-1 text-xs text-slate-600">
                    {r.materialNames.join(t('common.listSeparator'))} · {r.scheduledAt ? formatDateTime(r.scheduledAt) : `${t('sus.requests.requestedDate')}: ${formatDate(r.requestedDate)}`}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
          <div className="hidden md:block">
            <Table head={[t('sus.requests.number'), t(kind === 'initiative' ? 'sus.initiative.name' : 'sus.common.entity'), t('sus.common.region'), t('sus.common.material'), t('sus.requests.requestedDate'), t('sus.requests.appointment'), t('sus.requests.received'), t('sus.common.status'), t('sus.requests.holder')]}>
              {q.data.items.map((r) => (
                <tr key={r._id}>
                  <Td>
                    <Link to={`${base}/${r._id}`} className="font-medium text-brand-700 hover:underline tabular">
                      {r.number}
                    </Link>
                  </Td>
                  <Td>
                    <div className="font-medium">{titleOf(r)}</div>
                    {kind === 'initiative' && <div className="text-xs text-slate-500">{r.entityName}</div>}
                  </Td>
                  <Td>{r.region}</Td>
                  <Td>{r.materialNames.join(t('common.listSeparator'))}</Td>
                  <Td className="tabular">{formatDate(r.requestedDate)}</Td>
                  <Td className="tabular">{r.scheduledAt ? formatDateTime(r.scheduledAt) : '—'}</Td>
                  <Td className="tabular">{r.receivedKg ? kg(r.receivedKg) : '—'}</Td>
                  <Td>
                    <Badge tone={r.overdue ? 'red' : REQUEST_TONE[r.state]}>{r.stateAr}</Badge>
                  </Td>
                  <Td>{r.holderAr}</Td>
                </tr>
              ))}
            </Table>
          </div>
          <p className="mt-2 text-xs text-slate-500">
            {t('sus.requests.total', { n: q.data.total })} · {t('sus.requests.totalReceived')}: <span className="tabular">{kg(q.data.totalReceivedKg)}</span>
          </p>
        </>
      )}
      {creating && <RequestDialog kind={kind} entityId={f.entityId || undefined} onClose={() => setCreating(false)} />}
    </>
  );
}

export function InitiativesPage() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={t('sus.initiative.title')} subtitle={t('sus.initiative.subtitle')} />
      <SusTabs group="initiatives" />
      <RequestsList kind="initiative" incoming={false} />
    </>
  );
}
export function DestructionRequestsPage() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={t('sus.destruction.title')} subtitle={t('sus.destruction.subtitle')} />
      <SusTabs group="initiatives" />
      <RequestsList kind="destruction" incoming={false} />
    </>
  );
}
/** قائمة التشغيل «الوارد من التنمية المستدامة» — initiatives and free destruction requests waiting for Operations. */
export function OpsSustainabilityPage() {
  const { t } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const kind: RequestKind = sp.get('kind') === 'destruction' ? 'destruction' : 'initiative';
  return (
    <>
      <PageHeader title={t('sus.ops.title')} subtitle={t('sus.ops.subtitle')} />
      <div className="mb-3 flex gap-2" role="tablist">
        {(['initiative', 'destruction'] as const).map((k) => (
          <Button key={k} variant={k === kind ? 'primary' : 'secondary'} role="tab" aria-selected={k === kind} onClick={() => setSp(k === 'initiative' ? {} : { kind: k }, { replace: true })}>
            {t(`sus.${k}.title`)}
          </Button>
        ))}
      </div>
      <RequestsList key={kind} kind={kind} incoming />
    </>
  );
}

// ---- Create / edit ------------------------------------------------------------------------------------
function RequestDialog({ kind, record, entityId, onClose }: { kind: RequestKind; record?: RequestFull; entityId?: string; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const nav = useNavigate();
  const qc = useQueryClient();
  const meta = useSusMeta();
  const entities = useEntities(!record);
  const [newEntity, setNewEntity] = useState(false);
  const [files, setFiles] = useFiles();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [f, setF] = useState({
    nameAr: record?.nameAr ?? '',
    entityId: record?.entityId ?? entityId ?? '',
    contactName: record?.contact.name ?? '',
    mobile: record?.contact.mobile ?? '',
    altPhone: record?.contact.altPhone ?? '',
    location: record?.location ?? '',
    locationUrl: record?.locationUrl ?? '',
    region: record?.region ?? '',
    materialCodes: record?.materialCodes ?? ([] as string[]),
    vehicleRequested: record?.vehicleRequested ?? false,
    date: record?.requestedDate ?? '',
    entityWorkingHours: record?.entityWorkingHours ?? '',
    estimatedQuantityKg: record?.estimatedQuantityKg ? String(record.estimatedQuantityKg) : '',
    notes: record?.notes ?? '',
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const pickEntity = (id: string) => {
    const e = entities.data?.items.find((x) => x._id === id);
    // The entity's first contact and region are offered as a start; the employee corrects them for this request.
    setF((s) => ({ ...s, entityId: id, region: s.region || e?.region || '', contactName: s.contactName || e?.contacts[0]?.name || '', mobile: s.mobile || e?.contacts[0]?.mobile || '', altPhone: s.altPhone || e?.contacts[0]?.altPhone || '' }));
  };
  const body = () => {
    const opt = (v: string) => (v.trim() ? v.trim() : undefined);
    const shared = {
      contact: { name: f.contactName.trim(), mobile: f.mobile.trim(), ...(opt(f.altPhone) ? { altPhone: opt(f.altPhone) } : {}) },
      location: opt(f.location),
      locationUrl: opt(f.locationUrl),
      region: f.region,
      materialCodes: f.materialCodes,
      notes: opt(f.notes),
      ...(record ? (files.length ? { addAttachmentIds: files.map((x) => x.attachmentId) } : {}) : { entityId: f.entityId, attachmentIds: files.map((x) => x.attachmentId) }),
    };
    return kind === 'initiative'
      ? { ...shared, nameAr: f.nameAr.trim(), vehicleRequested: f.vehicleRequested, visitDate: f.date, entityWorkingHours: opt(f.entityWorkingHours) }
      : { ...shared, estimatedQuantityKg: Number(f.estimatedQuantityKg), requestedPickupDate: f.date };
  };
  const save = useMutation({
    mutationFn: () => (record ? patch<RequestFull>(`/sustainability/${KIND_PATH[kind]}/${record._id}`, body()) : post<RequestFull>(`/sustainability/${KIND_PATH[kind]}`, body())),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['sus'] });
      toast(t(record ? 'sus.common.saved' : 'sus.requests.sentToOps'));
      onClose();
      if (!record) nav(`/sustainability/${KIND_PATH[kind]}/${r._id}`);
    },
    onError: (err) => {
      setErrors(fieldErrorsFrom(err));
      toast(errorMessage(err), 'error');
    },
  });
  if (newEntity) return <EntityDialog onClose={() => setNewEntity(false)} onCreated={(e) => setF((s) => ({ ...s, entityId: e._id, region: s.region || e.region }))} />;
  return (
    <Dialog open onClose={onClose} title={record ? t('actions.edit') : t(`sus.${kind}.add`)}>
      <div className="space-y-3">
        {!record && <Alert kind="info">{t('sus.requests.createHint')}</Alert>}
        {kind === 'initiative' && (
          <Field label={t('sus.initiative.name')} required error={errors.nameAr}>
            <Input value={f.nameAr} onChange={set('nameAr')} />
          </Field>
        )}
        {!record && (
          <Field label={t(kind === 'initiative' ? 'sus.initiative.entity' : 'sus.common.entity')} required error={errors.entityId}>
            <div className="flex gap-2">
              <Select value={f.entityId} onChange={(e) => pickEntity(e.target.value)}>
                <option value="">{t('sus.common.choose')}</option>
                {entities.data?.items.map((e) => (
                  <option key={e._id} value={e._id}>
                    {e.nameAr}
                  </option>
                ))}
              </Select>
              {meta.data?.can.createEntity && (
                <Button variant="secondary" onClick={() => setNewEntity(true)}>
                  {t('sus.entities.new')}
                </Button>
              )}
            </div>
          </Field>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label={t('sus.contact.name')} required error={errors.name}>
            <Input value={f.contactName} onChange={set('contactName')} />
          </Field>
          <Field label={t('sus.contact.mobile')} required error={errors.mobile}>
            <Input dir="ltr" inputMode="tel" value={f.mobile} onChange={set('mobile')} />
          </Field>
          <Field label={t('sus.contact.altPhone')} error={errors.altPhone}>
            <Input dir="ltr" inputMode="tel" value={f.altPhone} onChange={set('altPhone')} />
          </Field>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('sus.requests.location')} error={errors.location}>
            <Input value={f.location} onChange={set('location')} />
          </Field>
          <Field label={t('sus.requests.locationUrl')} error={errors.locationUrl}>
            <Input dir="ltr" inputMode="url" placeholder="https://" value={f.locationUrl} onChange={set('locationUrl')} />
          </Field>
          <Field label={t('sus.common.region')} required error={errors.region}>
            <Select value={f.region} onChange={set('region')}>
              <option value="">{t('sus.common.choose')}</option>
              {meta.data?.regions.map((x) => <option key={x}>{x}</option>)}
            </Select>
          </Field>
          <Field label={t(kind === 'initiative' ? 'sus.initiative.visitDate' : 'sus.destruction.pickupDate')} required error={errors.visitDate ?? errors.requestedPickupDate}>
            <DateInput value={f.date} onChange={set('date')} />
          </Field>
        </div>
        <Field label={t(kind === 'initiative' ? 'sus.initiative.materials' : 'sus.destruction.materials')} required error={errors.materialCodes}>
          <div className="flex flex-wrap gap-3">
            {meta.data?.materials
              .filter((m) => m.active || f.materialCodes.includes(m.code))
              .map((m) => (
                <label key={m.code} className={cx('flex items-center gap-1.5 text-sm', TAP_ROW)}>
                  <input type="checkbox" checked={f.materialCodes.includes(m.code)} onChange={(e) => setF((s) => ({ ...s, materialCodes: e.target.checked ? [...s.materialCodes, m.code] : s.materialCodes.filter((c) => c !== m.code) }))} />
                  {m.nameAr}
                </label>
              ))}
          </div>
        </Field>
        {kind === 'initiative' ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('sus.initiative.workingHours')}>
              <Input value={f.entityWorkingHours} onChange={set('entityWorkingHours')} />
            </Field>
            <label className={cx('flex items-center gap-2 pt-7 text-sm', TAP_ROW, 'max-md:pt-0')}>
              <input type="checkbox" checked={f.vehicleRequested} onChange={(e) => setF((s) => ({ ...s, vehicleRequested: e.target.checked }))} />
              {t('sus.initiative.vehicle')}
            </label>
          </div>
        ) : (
          <Field label={t('sus.destruction.estimated')} required error={errors.estimatedQuantityKg}>
            <Input type="number" dir="ltr" min="1" step="1" value={f.estimatedQuantityKg} onChange={set('estimatedQuantityKg')} />
          </Field>
        )}
        <Field label={t('sus.common.notes')}>
          <Textarea rows={2} value={f.notes} onChange={set('notes')} />
        </Field>
        <Field label={t('sus.common.attachments')}>
          <FilesInput files={files} onChange={setFiles} />
        </Field>
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending}>
            {record ? t('actions.save') : t('sus.requests.registerAndSend')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

function NotesDialog({ kind, record, onClose }: { kind: RequestKind; record: RequestFull; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [notes, setNotes] = useState(record.notes);
  const [files, setFiles] = useFiles();
  const save = useMutation({
    mutationFn: () => patch(`/sustainability/${KIND_PATH[kind]}/${record._id}`, { ...(notes.trim() !== record.notes ? { notes: notes.trim() } : {}), ...(files.length ? { addAttachmentIds: files.map((x) => x.attachmentId) } : {}) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sus'] });
      toast(t('sus.common.saved'));
      onClose();
    },
    onError: (err) => toast(errorMessage(err), 'error'),
  });
  return (
    <Dialog open onClose={onClose} title={t('sus.requests.addNotes')}>
      <div className="space-y-3">
        <Field label={t('sus.common.notes')}>
          <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <Field label={t('sus.common.attachments')}>
          <FilesInput files={files} onChange={setFiles} />
        </Field>
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

// ---- Actions: the Operations stage, resend, cancel -------------------------------------------------------
function ActionDialog({ kind, record, action, onClose }: { kind: RequestKind; record: RequestFull; action: ActionView; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const meta = useSusMeta();
  const { formatDate } = usePrefs();
  const staff = useQuery({ queryKey: ['sus', 'ops', 'staff'], queryFn: () => get<{ items: { userId: string; fullNameAr: string }[] }>('/sustainability/operations/staff'), enabled: action.code === 'ops_schedule' });
  const [reason, setReason] = useState('');
  const [when, setWhen] = useState(`${record.requestedDate}T09:00`);
  const [assignee, setAssignee] = useState(record.ops.assigneeUserId ?? '');
  const [assessment, setAssessment] = useState(record.ops.assessmentNote ?? '');
  const [method, setMethod] = useState(record.ops.pickupMethod ?? '');
  const [receivedAt, setReceivedAt] = useState(riyadhToday());
  const [lines, setLines] = useState<Record<string, string>>(Object.fromEntries(record.materialCodes.map((c) => [c, ''])));
  const [extra, setExtra] = useState('');
  const [photos, setPhotos] = useFiles();
  const [receiptNotes, setReceiptNotes] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const complete = action.code === 'ops_complete';
  const schedule = action.code === 'ops_schedule';
  const destructionStudy = kind === 'destruction' && (action.code === 'ops_review' || schedule);
  const total = Object.values(lines).reduce((s, v) => s + (Number(v) || 0), 0);
  const run = useMutation({
    mutationFn: () =>
      post(`/sustainability/${KIND_PATH[kind]}/${record._id}/actions`, {
        action: action.code,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        ...(schedule ? { scheduledAt: localInputToIso(when), ...(assignee ? { assigneeUserId: assignee } : {}) } : {}),
        ...(destructionStudy ? { ...(assessment.trim() ? { assessmentNote: assessment.trim() } : {}), ...(method.trim() ? { pickupMethod: method.trim() } : {}) } : {}),
        ...(complete
          ? {
              receipt: {
                receivedAt,
                lines: Object.entries(lines)
                  .filter(([, v]) => Number(v) > 0)
                  .map(([materialCode, v]) => ({ materialCode, weightKg: Number(v) })),
                photoAttachmentIds: photos.map((p) => p.attachmentId),
                ...(receiptNotes.trim() ? { notes: receiptNotes.trim() } : {}),
              },
            }
          : {}),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sus'] });
      toast(t('sus.common.saved'));
      onClose();
    },
    onError: (err) => {
      setErrors(fieldErrorsFrom(err));
      toast(errorMessage(err), 'error');
    },
  });
  const others = meta.data?.materials.filter((m) => m.active && !(m.code in lines)) ?? [];
  const name = (code: string) => meta.data?.materials.find((m) => m.code === code)?.nameAr ?? code;
  return (
    <Dialog open onClose={onClose} title={action.labelAr}>
      <div className="space-y-3">
        {schedule && (
          <>
            <Field label={t('sus.ops.when')} required error={errors.scheduledAt} hint={`${t('sus.requests.requestedDate')}: ${formatDate(record.requestedDate)}${record.entityWorkingHours ? ` · ${t('sus.initiative.workingHours')}: ${record.entityWorkingHours}` : ''}`}>
              <DateInput type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
            </Field>
            <Field label={t('sus.ops.assignee')} error={errors.assigneeUserId}>
              <Select value={assignee} onChange={(e) => setAssignee(e.target.value)}>
                <option value="">{t('sus.common.none')}</option>
                {staff.data?.items.map((u) => (
                  <option key={u.userId} value={u.userId}>
                    {u.fullNameAr}
                  </option>
                ))}
              </Select>
            </Field>
          </>
        )}
        {destructionStudy && (
          <>
            <Field label={t('sus.destruction.assessment')}>
              <Textarea rows={2} value={assessment} onChange={(e) => setAssessment(e.target.value)} />
            </Field>
            <Field label={t('sus.destruction.method')}>
              <Input value={method} onChange={(e) => setMethod(e.target.value)} />
            </Field>
          </>
        )}
        {complete && (
          <>
            <Field label={t('sus.receipt.date')} required error={errors.receivedAt}>
              <DateInput max={riyadhToday()} value={receivedAt} onChange={(e) => setReceivedAt(e.target.value)} />
            </Field>
            <div className="space-y-2">
              <div className="text-sm font-medium text-slate-700">{t('sus.receipt.weights')}</div>
              {Object.keys(lines).map((code) => (
                <div key={code} className="flex items-center gap-2">
                  <span className="w-28 shrink-0 text-sm">{name(code)}</span>
                  <Input type="number" dir="ltr" inputMode="numeric" min="0" step="1" placeholder={t('sus.receipt.kg')} value={lines[code]} onChange={(e) => setLines((s) => ({ ...s, [code]: e.target.value }))} />
                </div>
              ))}
              {others.length > 0 && (
                <div className="flex gap-2">
                  <Select value={extra} onChange={(e) => setExtra(e.target.value)} aria-label={t('sus.receipt.addMaterial')}>
                    <option value="">{t('sus.receipt.addMaterial')}</option>
                    {others.map((m) => (
                      <option key={m.code} value={m.code}>
                        {m.nameAr}
                      </option>
                    ))}
                  </Select>
                  <Button variant="secondary" disabled={!extra} onClick={() => (setLines((s) => ({ ...s, [extra]: '' })), setExtra(''))}>
                    {t('actions.create')}
                  </Button>
                </div>
              )}
              {errors.lines && <p className="text-xs text-red-600">{errors.lines}</p>}
              <p className="text-sm text-slate-600">
                {t('sus.receipt.total')}: <span className="font-semibold tabular">{kg(total)}</span>
              </p>
            </div>
            <Field label={t('sus.receipt.photos')} required={kind === 'initiative'} error={errors.photoAttachmentIds}>
              <FilesInput files={photos} onChange={setPhotos} label={t('sus.receipt.addPhoto')} />
            </Field>
            <Field label={t('sus.common.notes')}>
              <Textarea rows={2} value={receiptNotes} onChange={(e) => setReceiptNotes(e.target.value)} />
            </Field>
          </>
        )}
        {(action.requireReason || action.code === 'resend') && (
          <Field label={t('sus.common.reason')} required={action.requireReason}>
            <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={() => run.mutate()} loading={run.isPending} disabled={(action.requireReason && !reason.trim()) || (complete && total <= 0)}>
            {t('actions.confirm')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

function ContainerDialog({ record, onClose }: { record: RequestFull; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [f, setF] = useState({ containerType: '', count: '', note: '' });
  const send = useMutation({
    mutationFn: () => post(`/sustainability/initiatives/${record._id}/container-request`, { ...(f.containerType.trim() ? { containerType: f.containerType.trim() } : {}), ...(Number(f.count) > 0 ? { count: Number(f.count) } : {}), ...(f.note.trim() ? { note: f.note.trim() } : {}) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sus'] });
      toast(t('sus.container.sent'));
      onClose();
    },
    onError: (err) => toast(errorMessage(err), 'error'),
  });
  return (
    <Dialog open onClose={onClose} title={t('sus.container.title')}>
      <div className="space-y-3">
        <Alert kind="info">{t('sus.container.hint')}</Alert>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('sus.container.type')}>
            <Input value={f.containerType} onChange={(e) => setF((s) => ({ ...s, containerType: e.target.value }))} />
          </Field>
          <Field label={t('sus.container.count')}>
            <Input type="number" dir="ltr" min="1" step="1" value={f.count} onChange={(e) => setF((s) => ({ ...s, count: e.target.value }))} />
          </Field>
        </div>
        <Field label={t('sus.common.notes')}>
          <Textarea rows={2} value={f.note} onChange={(e) => setF((s) => ({ ...s, note: e.target.value }))} />
        </Field>
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={() => send.mutate()} loading={send.isPending}>
            {t('sus.container.send')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

// ---- One request ----------------------------------------------------------------------------------------
function RequestPage({ kind }: { kind: RequestKind }) {
  const { t } = useTranslation();
  const { id } = useParams();
  const { formatDate, formatDateTime } = usePrefs();
  const q = useQuery({ queryKey: ['sus', kind, id], queryFn: () => get<RequestFull>(`/sustainability/${KIND_PATH[kind]}/${id}`), enabled: !!id });
  const [action, setAction] = useState<ActionView | null>(null);
  const [dialog, setDialog] = useState<'edit' | 'notes' | 'container' | null>(null);
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  const r = q.data;
  return (
    <>
      <PageHeader title={`${r.nameAr ?? t('sus.destruction.one')} — ${r.number}`} subtitle={r.entityName} actions={<Badge tone={REQUEST_TONE[r.state]}>{r.stateAr}</Badge>} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {r.actions.map((a) => (
          <Button key={a.code} variant={['ops_reject', 'cancel', 'ops_postpone'].includes(a.code) ? 'secondary' : 'primary'} onClick={() => setAction(a)}>
            {a.labelAr}
          </Button>
        ))}
        {r.can.edit ? (
          <Button variant="secondary" onClick={() => setDialog('edit')}>
            {t('actions.edit')}
          </Button>
        ) : (
          r.can.addNotes && (
            <Button variant="secondary" onClick={() => setDialog('notes')}>
              {t('sus.requests.addNotes')}
            </Button>
          )
        )}
        {r.can.containerRequest && (
          <Button variant="secondary" onClick={() => setDialog('container')}>
            {t('sus.container.title')}
          </Button>
        )}
      </div>
      {r.state === 'ops_rejected' && r.ops.lastReason && <Alert kind="warning">{`${t('sus.requests.rejectedBecause')}: ${r.ops.lastReason}`}</Alert>}
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          <Card title={t(`sus.${kind}.data`)}>
            <Row label={t('sus.requests.number')}>{<span className="tabular">{r.number}</span>}</Row>
            {kind === 'initiative' && <Row label={t('sus.initiative.name')}>{r.nameAr}</Row>}
            <Row label={t(kind === 'initiative' ? 'sus.initiative.entity' : 'sus.common.entity')}>
              {/* QA-c SUS-1 [SUS §13]: the entity's file opens for Sustainability; Operations and Finance read its name. */}
              {r.can.opsStage ? r.entityName : <PageLink className={cx('text-brand-700 hover:underline', TAP)} to={`/sustainability/partners/${r.entityId}`}>{r.entityName}</PageLink>}
            </Row>
            <Row label={t('sus.contact.name')}>{r.contact.name}</Row>
            <Row label={t('sus.contact.mobile')}>
              <a className={cx('text-brand-700 hover:underline tabular', TAP)} dir="ltr" href={`tel:${r.contact.mobile}`}>{r.contact.mobile}</a>
            </Row>
            {r.contact.altPhone && (
              <Row label={t('sus.contact.altPhone')}>
                <a className={cx('text-brand-700 hover:underline tabular', TAP)} dir="ltr" href={`tel:${r.contact.altPhone}`}>{r.contact.altPhone}</a>
              </Row>
            )}
            <Row label={t('sus.requests.location')}>
              {r.location || '—'}
              {r.locationUrl && (
                <a className={cx('ms-2 text-brand-700 hover:underline', TAP)} href={r.locationUrl} target="_blank" rel="noreferrer noopener">
                  {t('sus.requests.openMap')}
                </a>
              )}
            </Row>
            <Row label={t('sus.common.region')}>{r.region}</Row>
            <Row label={t(kind === 'initiative' ? 'sus.initiative.materials' : 'sus.destruction.materials')}>{r.materialNames.join(t('common.listSeparator'))}</Row>
            {kind === 'destruction' && <Row label={t('sus.destruction.estimated')}>{<span className="tabular">{kg(r.estimatedQuantityKg ?? 0)}</span>}</Row>}
            {kind === 'initiative' && <Row label={t('sus.initiative.vehicle')}>{r.vehicleRequested ? t('sus.common.yes') : t('sus.common.no')}</Row>}
            <Row label={t(kind === 'initiative' ? 'sus.initiative.visitDate' : 'sus.destruction.pickupDate')}>{<span className="tabular">{formatDate(r.requestedDate)}</span>}</Row>
            {kind === 'initiative' && r.entityWorkingHours && <Row label={t('sus.initiative.workingHours')}>{r.entityWorkingHours}</Row>}
            {r.notes && <Row label={t('sus.common.notes')}>{r.notes}</Row>}
            <Row label={t('sus.requests.requester')}>{`${r.requesterName} — ${formatDate(r.createdAt)}`}</Row>
            <Row label={t('sus.requests.holder')}>{r.holderAr}</Row>
            <div className="pt-2">
              <div className="mb-1 text-sm text-slate-500">{t('sus.common.attachments')}</div>
              <Attachments ids={r.attachmentIds} />
              <p className="mt-1 text-xs text-slate-500">{t('sus.visitFiles.seenByOps')}</p>
            </div>
          </Card>
          {kind === 'initiative' && r.containerRequest && (
            <Card title={t('sus.container.card')}>
              <Row label={t('sus.container.lead')}>{<span className="tabular">{r.containerRequest.leadNumber}</span>}</Row>
              {r.containerRequest.containerType && <Row label={t('sus.container.type')}>{r.containerRequest.containerType}</Row>}
              {r.containerRequest.count && <Row label={t('sus.container.count')}>{<span className="tabular">{r.containerRequest.count}</span>}</Row>}
              <Row label={t('sus.container.salesState')}>{<Badge tone="blue">{r.containerRequest.leadStateAr}</Badge>}</Row>
              {r.containerRequest.leadAssigneeName && <Row label={t('sus.container.salesOwner')}>{r.containerRequest.leadAssigneeName}</Row>}
              {r.containerRequest.leadOutcome && <Row label={t('sus.container.outcome')}>{r.containerRequest.leadOutcome}</Row>}
            </Card>
          )}
        </div>
        <div className="space-y-4">
          <Card title={t('sus.ops.stage')}>
            <Row label={t('sus.requests.appointment')}>{r.ops.scheduledAt ? <span className="tabular">{formatDateTime(r.ops.scheduledAt)}</span> : t('sus.ops.notScheduled')}</Row>
            {r.ops.scheduledByName && <Row label={t('sus.ops.scheduledBy')}>{r.ops.scheduledByName}</Row>}
            {r.ops.assigneeName && <Row label={t('sus.ops.assignee')}>{r.ops.assigneeName}</Row>}
            {kind === 'destruction' && r.ops.assessmentNote && <Row label={t('sus.destruction.assessment')}>{r.ops.assessmentNote}</Row>}
            {kind === 'destruction' && r.ops.pickupMethod && <Row label={t('sus.destruction.method')}>{r.ops.pickupMethod}</Row>}
            {r.ops.lastReason && r.state !== 'done' && <Row label={t('sus.common.reason')}>{r.ops.lastReason}</Row>}
            {r.ops.completedAt && <Row label={t('sus.ops.completed')}>{`${formatDateTime(r.ops.completedAt)} — ${r.ops.completedByName}`}</Row>}
            <div className="pt-3">
              <div className="mb-1 text-sm text-slate-500">{t('sus.receipt.weights')}</div>
              {!r.receipts.length ? (
                <p className="text-xs text-slate-500">{t('sus.receipt.none')}</p>
              ) : (
                r.receipts.map((x) => (
                  <div key={x._id} className={`mb-2 rounded-lg border border-slate-100 p-2 text-sm ${x.corrected ? 'opacity-60' : ''}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium tabular">{x.number}</span>
                      <span className="text-xs text-slate-500 tabular">{`${formatDate(x.receivedOn)} — ${x.byName}`}</span>
                    </div>
                    <ul className="mt-1">
                      {x.lines.map((l) => (
                        <li key={l.materialCode} className="flex justify-between">
                          <span>{l.materialName}</span>
                          <span className="tabular">{kg(l.weightKg)}</span>
                        </li>
                      ))}
                    </ul>
                    <div className="mt-1 flex justify-between border-t border-slate-100 pt-1 font-semibold">
                      <span>{t('sus.receipt.total')}</span>
                      <span className="tabular">{kg(x.totalKg)}</span>
                    </div>
                    {x.corrected && <Badge tone="amber">{t('sus.receipt.corrected')}</Badge>}
                    {x.correctionReason && <p className="mt-1 text-xs text-slate-500">{`${t('sus.receipt.correction')}: ${x.correctionReason}`}</p>}
                    {x.notes && <p className="mt-1 text-xs text-slate-500">{x.notes}</p>}
                  </div>
                ))
              )}
            </div>
            <div className="pt-2">
              <div className="mb-1 text-sm text-slate-500">{t('sus.receipt.photos')}</div>
              <Attachments ids={r.ops.photoAttachmentIds} labelKey="sus.receipt.photo" />
            </div>
          </Card>
          <VisitFiles kind={kind} id={r._id} />
          {kind === 'initiative' && r.state === 'done' && (r.certificate !== undefined || r.revenue !== undefined) && (
            <Card title={t('sus.outcomes.card')}>
              {r.certificate !== undefined && (
                <Row label={t('sus.cert.one')}>
                  {r.certificate ? (
                    <button type="button" dir="ltr" className={cx('text-brand-700 hover:underline tabular', TAP)} onClick={() => downloadAttachment(r.certificate!.attachmentId)}>
                      {r.certificate.code ?? r.certificate.number}
                    </button>
                  ) : (
                    <Link className={cx('text-brand-700 hover:underline', TAP)} to="/sustainability/certificates">
                      {t('sus.cert.notIssued')}
                    </Link>
                  )}
                </Row>
              )}
              {r.revenue !== undefined && (
                <>
                  <Row label={t('sus.revenue.one')}>
                    {r.revenue.current ? (
                      <>
                        {r.revenue.current.amountHalalas !== null && <span className="me-2 font-semibold tabular">{sar(r.revenue.current.amountHalalas)}</span>}
                        <Badge tone={REVENUE_TONE[r.revenue.current.state]}>{r.revenue.current.stateAr}</Badge>
                      </>
                    ) : (
                      t('sus.revenue.none')
                    )}
                  </Row>
                  {r.revenue.current?.basis && <Row label={t('sus.revenue.basis')}>{r.revenue.current.basis}</Row>}
                  <p className="pt-1 text-xs text-slate-500">{t('sus.revenue.fromFinance')}</p>
                </>
              )}
            </Card>
          )}
          <Card title={t('sus.common.log')}>
            <LogList items={r.log} />
          </Card>
        </div>
      </div>
      {action && <ActionDialog kind={kind} record={r} action={action} onClose={() => setAction(null)} />}
      {dialog === 'edit' && <RequestDialog kind={kind} record={r} onClose={() => setDialog(null)} />}
      {dialog === 'notes' && <NotesDialog kind={kind} record={r} onClose={() => setDialog(null)} />}
      {dialog === 'container' && <ContainerDialog record={r} onClose={() => setDialog(null)} />}
    </>
  );
}
export const InitiativePage = () => <RequestPage kind="initiative" />;
export const DestructionRequestPage = () => <RequestPage kind="destruction" />;
