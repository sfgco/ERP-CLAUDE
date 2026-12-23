import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { SUS_GRANT_STATES, SUS_GRANT_STATE_AR } from '@eayni/shared';
import { get, patch, post } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { riyadhToday } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { downloadAttachment } from '@/shared/files/FileUploader';
import { Alert, Badge, Button, Card, cx, DateInput, Dialog, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { query, sar, useEntities, type LogRow, type Tone } from './_data';
import { Attachments, FilesInput, LogList, Row, TAP, TAP_ROW, useFiles } from './_ui';
import { PartnershipTabs, TaskDialog, usePartnershipsMeta } from './PartnershipsPages';
import { EntityDialog } from './EntitiesPage';

/**
 * المنح والدعم [SUS §2.2 «تسجيل فرص المنح والدعم ومتابعة طلبات التقديم»] and the leads Customer Service refers to the
 * department [CS §6.8]. The value of a grant is recorded from the award letter; received money is Finance's.
 */
const G_TONE: Record<string, Tone> = { opportunity: 'slate', preparing: 'amber', submitted: 'blue', accepted: 'green', rejected: 'red' };
interface GrantCard {
  _id: string;
  number: string;
  programName: string;
  funderEntityId: string;
  funderName: string;
  deadline: string | null;
  deadlinePassed: boolean;
  ownerUserId: string;
  ownerName: string;
  state: string;
  stateAr: string;
  requestedHalalas: number | null;
  awardedHalalas: number | null;
  decidedOn: string | null;
}
interface GrantFull extends GrantCard {
  /** F7 [DECISIONS §30 Q9]: Finance's receipts against the grant, read-only. */
  receivedHalalas: number | null;
  description: string;
  notes: string;
  attachmentIds: string[];
  application: { submittedOn: string | null; reference: string; attachmentIds: string[] };
  awardDocumentId: string | null;
  rejectionNote: string | null;
  nextStates: { state: string; labelAr: string }[];
  can: { edit: boolean };
  log: LogRow[];
}

export function GrantsPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const meta = usePartnershipsMeta();
  const [sp, setSp] = useSearchParams();
  // «تسجيل جديد» (SR2, DECISIONS §43 Q6): `?new=1` opens the form, with the funder of `entityId` filled in.
  const [creating, setCreating] = useState(() => sp.get('new') === '1');
  const f = { state: sp.get('state') ?? '', year: sp.get('year') ?? '' };
  const q = useQuery({ queryKey: ['sus', 'grants', f], queryFn: () => get<{ items: GrantCard[]; total: number; totalAwardedHalalas: number; open: number }>(`/sustainability/grants${query(f)}`) });
  return (
    <>
      <PageHeader title={t('sus.grants.pageTitle')} subtitle={t('sus.grants.subtitle')} actions={meta.data?.can.createGrant && <Button onClick={() => setCreating(true)}>{t('sus.grants.add')}</Button>} />
      <PartnershipTabs />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Select className="max-w-xs" value={f.state} aria-label={t('sus.common.status')} onChange={(e) => setSp(e.target.value ? { ...(f.year ? { year: f.year } : {}), state: e.target.value } : f.year ? { year: f.year } : {}, { replace: true })}>
          <option value="">{t('sus.requests.allStates')}</option>
          {SUS_GRANT_STATES.map((s) => (
            <option key={s} value={s}>
              {SUS_GRANT_STATE_AR[s]}
            </option>
          ))}
        </Select>
        <span className="text-xs text-slate-500">{t('sus.common.provisionalLabels')}</span>
      </div>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : (
        <>
          <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
              <div className="text-xs text-slate-500">{t('sus.grants.totalAwarded')}</div>
              <div className="text-xl font-bold tabular">{sar(q.data.totalAwardedHalalas)}</div>
              <div className="text-xs text-slate-500">{t('sus.grants.byLetter')}</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
              <div className="text-xs text-slate-500">{t('sus.grants.open')}</div>
              <div className="text-xl font-bold tabular">{q.data.open}</div>
            </div>
          </div>
          {!q.data.items.length ? (
            <EmptyState title={t('sus.grants.empty')} />
          ) : (
            // A phone card: the number, the programme, the deadline, the awarded amount and the state (DECISIONS §46 M6).
            <Table primary={[0, 1, 3, 6, 7]} head={[t('sus.requests.number'), t('sus.grants.program'), t('sus.grants.funder'), t('sus.grants.deadline'), t('sus.partnerships.owner'), t('sus.grants.requested'), t('sus.grants.awarded'), t('sus.common.status')]}>
              {q.data.items.map((g) => (
                <tr key={g._id}>
                  <Td>
                    <Link to={`/sustainability/grants/${g._id}`} className="font-medium text-brand-700 hover:underline tabular">
                      {g.number}
                    </Link>
                  </Td>
                  <Td className="font-medium">{g.programName}</Td>
                  <Td>{g.funderName}</Td>
                  <Td className={`tabular ${g.deadlinePassed ? 'font-semibold text-red-700' : ''}`}>{g.deadline ? formatDate(g.deadline) : '—'}</Td>
                  <Td>{g.ownerName}</Td>
                  <Td className="tabular">{g.requestedHalalas !== null ? sar(g.requestedHalalas) : '—'}</Td>
                  <Td className="font-semibold tabular">{g.awardedHalalas !== null ? sar(g.awardedHalalas) : '—'}</Td>
                  <Td>
                    <Badge tone={G_TONE[g.state]}>{g.stateAr}</Badge>
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </>
      )}
      {creating && <GrantDialog entityId={sp.get('entityId') ?? undefined} onClose={() => setCreating(false)} />}
    </>
  );
}

function GrantDialog({ record, entityId, onClose }: { record?: GrantFull; entityId?: string; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const nav = useNavigate();
  const qc = useQueryClient();
  const meta = usePartnershipsMeta();
  const entities = useEntities(!record);
  const [f, setF] = useState({ funderEntityId: record?.funderEntityId ?? entityId ?? '', programName: record?.programName ?? '', description: record?.description ?? '', deadline: record?.deadline ?? '', ownerUserId: record?.ownerUserId ?? '', requested: record?.requestedHalalas ? String(record.requestedHalalas / 100) : '', notes: record?.notes ?? '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const opt = (v: string) => (v.trim() ? v.trim() : undefined);
  const save = useMutation({
    mutationFn: () => {
      const shared = { programName: f.programName.trim(), description: opt(f.description), deadline: opt(f.deadline), ...(Number(f.requested) > 0 ? { requestedHalalas: Math.round(Number(f.requested) * 100) } : {}), notes: opt(f.notes) };
      return record ? patch<GrantFull>(`/sustainability/grants/${record._id}`, { ...shared, ...(f.ownerUserId !== record.ownerUserId ? { ownerUserId: f.ownerUserId } : {}) }) : post<GrantFull>('/sustainability/grants', { ...shared, funderEntityId: f.funderEntityId, ownerUserId: f.ownerUserId });
    },
    onSuccess: (g) => {
      qc.invalidateQueries({ queryKey: ['sus'] });
      toast(t('sus.common.saved'));
      onClose();
      if (!record) nav(`/sustainability/grants/${g._id}`);
    },
    onError: (err) => {
      setErrors(fieldErrorsFrom(err));
      toast(errorMessage(err), 'error');
    },
  });
  return (
    <Dialog open onClose={onClose} title={record ? t('actions.edit') : t('sus.grants.add')}>
      <div className="space-y-3">
        {!record && (
          <Field label={t('sus.grants.funder')} required error={errors.funderEntityId}>
            <Select value={f.funderEntityId} onChange={set('funderEntityId')}>
              <option value="">{t('sus.common.choose')}</option>
              {entities.data?.items.map((e) => (
                <option key={e._id} value={e._id}>
                  {e.nameAr}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label={t('sus.grants.program')} required error={errors.programName}>
          <Input value={f.programName} onChange={set('programName')} />
        </Field>
        <Field label={t('sus.grants.description')}>
          <Textarea rows={2} value={f.description} onChange={set('description')} />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label={t('sus.grants.deadline')}>
            <DateInput value={f.deadline} onChange={set('deadline')} />
          </Field>
          <Field label={t('sus.partnerships.owner')} required error={errors.ownerUserId}>
            <Select value={f.ownerUserId} onChange={set('ownerUserId')}>
              <option value="">{t('sus.common.choose')}</option>
              {meta.data?.members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.fullNameAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('sus.grants.requestedSar')}>
            <Input type="number" dir="ltr" min="0" step="0.01" value={f.requested} onChange={set('requested')} />
          </Field>
        </div>
        <Field label={t('sus.common.notes')}>
          <Textarea rows={2} value={f.notes} onChange={set('notes')} />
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

export function GrantPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const { formatDate } = usePrefs();
  const q = useQuery({ queryKey: ['sus', 'grant', id], queryFn: () => get<GrantFull>(`/sustainability/grants/${id}`), enabled: !!id });
  const [moving, setMoving] = useState<{ state: string; labelAr: string } | null>(null);
  const [sheet, setSheet] = useState<'edit' | 'task' | null>(null);
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  const g = q.data;
  return (
    <>
      <PageHeader title={`${g.programName} — ${g.number}`} subtitle={g.funderName} actions={<Badge tone={G_TONE[g.state]}>{g.stateAr}</Badge>} />
      <div className="mb-4 flex flex-wrap gap-2">
        {g.nextStates.map((s) => (
          <Button key={s.state} variant={s.state === 'rejected' || s.state === 'opportunity' ? 'secondary' : 'primary'} onClick={() => setMoving(s)}>
            {s.labelAr}
          </Button>
        ))}
        {g.can.edit && <Button variant="secondary" onClick={() => setSheet('edit')}>{t('actions.edit')}</Button>}
        {g.can.edit && <Button variant="secondary" onClick={() => setSheet('task')}>{t('sus.partnerships.addTask')}</Button>}
      </div>
      {g.deadlinePassed && <Alert kind="warning">{t('sus.grants.deadlinePassed')}</Alert>}
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title={t('sus.grants.data')}>
          <Row label={t('sus.grants.funder')}>
            <Link className={cx('text-brand-700 hover:underline', TAP)} to={`/sustainability/partners/${g.funderEntityId}`}>{g.funderName}</Link>
          </Row>
          {g.description && <Row label={t('sus.grants.description')}>{g.description}</Row>}
          <Row label={t('sus.grants.deadline')}>{g.deadline ? <span className="tabular">{formatDate(g.deadline)}</span> : '—'}</Row>
          <Row label={t('sus.partnerships.owner')}>{g.ownerName}</Row>
          <Row label={t('sus.grants.requested')}>{g.requestedHalalas !== null ? <span className="tabular">{sar(g.requestedHalalas)}</span> : '—'}</Row>
          {g.application.submittedOn && <Row label={t('sus.grants.submittedOn')}>{<span className="tabular">{`${formatDate(g.application.submittedOn)}${g.application.reference ? ` — ${g.application.reference}` : ''}`}</span>}</Row>}
          {g.awardedHalalas !== null && (
            <Row label={t('sus.grants.awarded')}>
              <span className="font-semibold tabular">{sar(g.awardedHalalas)}</span>
              <span className="ms-2 text-xs text-slate-500">{t('sus.grants.byLetter')}</span>
            </Row>
          )}
          {g.receivedHalalas !== null && g.awardedHalalas !== null && (
            <Row label={t('sus.grants.received')}>
              <span className="font-semibold tabular">{sar(g.receivedHalalas)}</span>
              <span className="ms-2 text-xs text-slate-500">{t('sus.grants.receivedHint', { remaining: sar(Math.max(0, g.awardedHalalas - g.receivedHalalas)) })}</span>
            </Row>
          )}
          {g.decidedOn && <Row label={t('sus.grants.decidedOn')}>{<span className="tabular">{formatDate(g.decidedOn)}</span>}</Row>}
          {g.rejectionNote && <Row label={t('sus.common.reason')}>{g.rejectionNote}</Row>}
          {g.notes && <Row label={t('sus.common.notes')}>{g.notes}</Row>}
          <div className="space-y-2 pt-2">
            <Attachments ids={[...g.attachmentIds, ...g.application.attachmentIds]} />
            {g.awardDocumentId && (
              <Button variant="secondary" onClick={() => downloadAttachment(g.awardDocumentId!)}>
                {t('sus.grants.awardLetter')}
              </Button>
            )}
          </div>
          <p className="pt-2 text-xs text-slate-500">{t('sus.grants.financeNote')}</p>
        </Card>
        <Card title={t('sus.common.log')}>
          <LogList items={g.log} />
        </Card>
      </div>
      {moving && <GrantStateDialog grant={g} to={moving} onClose={() => setMoving(null)} />}
      {sheet === 'edit' && <GrantDialog record={g} onClose={() => setSheet(null)} />}
      {sheet === 'task' && <TaskDialog sourceType="sustainability_grant" sourceId={g._id} onClose={() => setSheet(null)} />}
    </>
  );
}

function GrantStateDialog({ grant, to, onClose }: { grant: GrantFull; to: { state: string; labelAr: string }; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [f, setF] = useState({ note: '', submittedOn: riyadhToday(), reference: '', awarded: '', decidedOn: riyadhToday() });
  const [files, setFiles] = useFiles();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const submitted = to.state === 'submitted';
  const accepted = to.state === 'accepted';
  const rejected = to.state === 'rejected';
  const run = useMutation({
    mutationFn: () =>
      post(`/sustainability/grants/${grant._id}/state`, {
        state: to.state,
        ...(f.note.trim() ? { note: f.note.trim() } : {}),
        ...(submitted ? { submittedOn: f.submittedOn, ...(f.reference.trim() ? { applicationReference: f.reference.trim() } : {}), applicationAttachmentIds: files.map((x) => x.attachmentId) } : {}),
        ...(accepted ? { awardedHalalas: Math.round(Number(f.awarded) * 100), awardDocumentId: files[files.length - 1]?.attachmentId, decidedOn: f.decidedOn } : {}),
        ...(rejected ? { decidedOn: f.decidedOn } : {}),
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
  return (
    <Dialog open onClose={onClose} title={`${to.labelAr} — ${grant.number}`}>
      <div className="space-y-3">
        {submitted && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('sus.grants.submittedOn')} required error={errors.submittedOn}>
                <DateInput max={riyadhToday()} value={f.submittedOn} onChange={(e) => setF((s) => ({ ...s, submittedOn: e.target.value }))} />
              </Field>
              <Field label={t('sus.grants.reference')}>
                <Input dir="ltr" value={f.reference} onChange={(e) => setF((s) => ({ ...s, reference: e.target.value }))} />
              </Field>
            </div>
            <Field label={t('sus.grants.applicationFiles')}>
              <FilesInput files={files} onChange={setFiles} />
            </Field>
          </>
        )}
        {accepted && (
          <>
            <Alert kind="info">{t('sus.grants.acceptHint')}</Alert>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('sus.grants.awardedSar')} required error={errors.awardedHalalas}>
                <Input type="number" dir="ltr" min="0.01" step="0.01" value={f.awarded} onChange={(e) => setF((s) => ({ ...s, awarded: e.target.value }))} />
              </Field>
              <Field label={t('sus.grants.decidedOn')}>
                <DateInput max={riyadhToday()} value={f.decidedOn} onChange={(e) => setF((s) => ({ ...s, decidedOn: e.target.value }))} />
              </Field>
            </div>
            <Field label={t('sus.grants.awardLetter')} required error={errors.awardDocumentId}>
              <FilesInput files={files} onChange={setFiles} />
            </Field>
          </>
        )}
        <Field label={rejected ? t('sus.common.reason') : t('sus.common.notes')} required={rejected} error={errors.note}>
          <Textarea rows={2} value={f.note} onChange={(e) => setF((s) => ({ ...s, note: e.target.value }))} />
        </Field>
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={() => run.mutate()} loading={run.isPending} disabled={(rejected && !f.note.trim()) || (accepted && (!(Number(f.awarded) > 0) || !files.length))}>
            {t('actions.confirm')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

// ---- Leads from Customer Service [CS §6.8] -----------------------------------------------------------------
interface LeadRow {
  _id: string;
  number: string;
  customerName: string;
  contactName: string;
  phone: string;
  email: string;
  interest: string;
  channel: string;
  notes: string;
  referredAt: string;
  referredByName: string;
  assigneeUserId: string | null;
  assigneeName: string;
  state: string;
  stateAr: string;
  outcome: string;
  open: boolean;
}
const LEAD_NEXT = ['contacted', 'following_up', 'opportunity', 'not_interested', 'closed'] as const;

export function SustainabilityLeadsPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const [openOnly, setOpenOnly] = useState(true);
  const q = useQuery({ queryKey: ['sus', 'leads', openOnly], queryFn: () => get<{ items: LeadRow[]; total: number; open: number; can: { assign: boolean; edit: boolean } }>(`/sustainability/leads${query({ open: openOnly ? true : undefined })}`) });
  const [editing, setEditing] = useState<LeadRow | null>(null);
  const [entityFor, setEntityFor] = useState<LeadRow | null>(null);
  return (
    <>
      <PageHeader title={t('sus.leads.pageTitle')} subtitle={t('sus.leads.subtitle')} />
      <PartnershipTabs />
      <label className={cx('mb-3 flex items-center gap-2 text-sm', TAP_ROW)}>
        <input type="checkbox" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} />
        {t('sus.requests.openOnly')}
      </label>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t('sus.leads.empty')} />
      ) : (
        <Table head={[t('sus.requests.number'), t('sus.leads.name'), t('sus.leads.interest'), t('sus.leads.referredBy'), t('sus.leads.assignee'), t('sus.common.status'), '']}>
          {q.data.items.map((l) => (
            <tr key={l._id}>
              <Td className="tabular">{l.number}</Td>
              <Td>
                <div className="font-medium">{l.customerName}</div>
                <div className="text-xs text-slate-500" dir="ltr">{[l.contactName, l.phone].filter(Boolean).join(' · ')}</div>
              </Td>
              <Td>
                {l.interest}
                {l.outcome && <div className="text-xs text-slate-500">{l.outcome}</div>}
              </Td>
              <Td>{`${l.referredByName} — ${formatDate(l.referredAt)}`}</Td>
              <Td>{l.assigneeName || '—'}</Td>
              <Td>
                <Badge tone={l.open ? 'amber' : 'slate'}>{l.stateAr}</Badge>
              </Td>
              <Td>
                <div className="flex flex-wrap gap-2">
                  {q.data!.can.edit && (
                    <Button variant="secondary" onClick={() => setEditing(l)}>
                      {t('sus.leads.follow')}
                    </Button>
                  )}
                  <Button variant="secondary" onClick={() => setEntityFor(l)}>
                    {t('sus.leads.registerEntity')}
                  </Button>
                </div>
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {editing && <LeadDialog lead={editing} canAssign={!!q.data?.can.assign} onClose={() => setEditing(null)} />}
      {entityFor && <EntityDialog prefill={{ legalNameAr: entityFor.customerName, contactName: entityFor.contactName, mobile: entityFor.phone }} onClose={() => setEntityFor(null)} />}
    </>
  );
}

function LeadDialog({ lead, canAssign, onClose }: { lead: LeadRow; canAssign: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const meta = usePartnershipsMeta();
  const [f, setF] = useState({ state: '', outcome: lead.outcome, assigneeUserId: lead.assigneeUserId ?? '' });
  const save = useMutation({
    mutationFn: () => patch(`/sustainability/leads/${lead._id}`, { ...(f.state ? { state: f.state, ...(f.outcome.trim() ? { outcome: f.outcome.trim() } : {}) } : {}), ...(canAssign && f.assigneeUserId && f.assigneeUserId !== lead.assigneeUserId ? { assigneeUserId: f.assigneeUserId } : {}) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sus'] });
      toast(t('sus.common.saved'));
      onClose();
    },
    onError: (err) => toast(errorMessage(err), 'error'),
  });
  const changed = !!f.state || (canAssign && !!f.assigneeUserId && f.assigneeUserId !== lead.assigneeUserId);
  return (
    <Dialog open onClose={onClose} title={`${lead.number} — ${lead.customerName}`}>
      <div className="space-y-3">
        <p className="text-sm text-slate-600">{lead.interest}</p>
        {lead.notes && <p className="text-xs text-slate-500">{lead.notes}</p>}
        {canAssign && (
          <Field label={t('sus.leads.assignee')}>
            <Select value={f.assigneeUserId} onChange={(e) => setF((s) => ({ ...s, assigneeUserId: e.target.value }))}>
              <option value="">{t('sus.common.choose')}</option>
              {meta.data?.members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.fullNameAr}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label={t('sus.common.status')}>
          <Select value={f.state} onChange={(e) => setF((s) => ({ ...s, state: e.target.value }))}>
            <option value="">{lead.stateAr}</option>
            {LEAD_NEXT.map((s) => (
              <option key={s} value={s}>
                {t(`sus.leads.states.${s}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('sus.leads.outcome')} hint={t('sus.leads.outcomeHint')}>
          <Textarea rows={2} value={f.outcome} onChange={(e) => setF((s) => ({ ...s, outcome: e.target.value }))} />
        </Field>
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!changed}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}
