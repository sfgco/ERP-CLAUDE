import { useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { SUS_AGREEMENT_KINDS, SUS_AGREEMENT_KIND_AR, SUS_PARTNERSHIP_STATES, SUS_PARTNERSHIP_STATE_AR } from '@eayni/shared';
import { get, patch, post, put } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { localInputToIso, riyadhToday } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { downloadAttachment } from '@/shared/files/FileUploader';
import { activeFilterCount, Alert, Badge, Button, Card, cx, DateInput, Dialog, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { useToast } from '@/shared/ui/Toast';
import { query, useEntities, type ActionView, type LogRow, type Tone } from './_data';
import { Attachments, FilesInput, LogList, Row, TAP, TAP_ROW, useFiles } from './_ui';
import { DocNumber } from './_coding';

/**
 * الشراكات والمسؤولية المجتمعية [SUS §5.2, §2.2]: partners, the feasibility study, the follow-up owner and the action
 * plan (tasks), MoUs and agreements with their approval, and the six-month reviews. Free-container requests (§7) are not
 * active and are not built (DECISIONS §26 Q6).
 */
const P_TONE: Record<string, Tone> = { prospect: 'slate', study: 'amber', awaiting_approval: 'amber', active: 'green', paused: 'slate', ended: 'slate' };
const A_TONE: Record<string, Tone> = { draft: 'slate', awaiting_approval: 'amber', approved: 'blue', returned: 'red', signed: 'green', expired: 'slate', terminated: 'slate', superseded: 'slate' };
interface Meta {
  kinds: string[];
  recommendations: string[];
  reviewMonths: number;
  members: { userId: string; fullNameAr: string }[];
  /** POL-ADM-001 [DECISIONS §47 NUM2]: the registry's classifications per kind — `CTR-*` for an agreement, `MOU-*` for an MoU. */
  codeClassifications: Record<'mou' | 'agreement', { code: string; nameAr: string; nameEn: string; active: boolean }[]>;
  can: { create: boolean; approveAgreements: boolean; viewGrants: boolean; createGrant: boolean; viewLeads: boolean };
}
export const usePartnershipsMeta = () => useQuery({ queryKey: ['sus', 'partnerships', 'meta'], queryFn: () => get<Meta>('/sustainability/partnerships/meta'), staleTime: 5 * 60_000 });
interface PartnershipCard {
  _id: string;
  number: string;
  titleAr: string;
  kind: string;
  entityId: string;
  entityName: string;
  state: string;
  stateAr: string;
  ownerUserId: string;
  ownerName: string;
  startDate: string | null;
  endDate: string | null;
  nextReviewOn: string | null;
  lastReviewOn: string | null;
  reviewDue: boolean;
  hasFeasibility: boolean;
}
interface AgreementCard {
  _id: string;
  number: string;
  partnershipId: string;
  partnershipLabel: string;
  kind: 'mou' | 'agreement';
  kindAr: string;
  title: string;
  version: number;
  /** The official code from the executive's approval on (none for a draft, nor for a document approved before the policy). */
  code: string | null;
  codeClassification: string | null;
  codeClassificationAr: string;
  /** A new version of a document that has its code: its classification is the original's and cannot change. */
  codeClassificationFixed: boolean;
  /** The code's state in «سجل الترميز»: «ملغي» for a terminated document, «مستبدل بإصدار معدّل» once a new version is approved. */
  codeState: 'approved' | 'cancelled' | 'superseded' | null;
  codeStateAr: string | null;
  state: string;
  stateAr: string;
  fileAttachmentId: string;
  signedAttachmentId: string | null;
  startDate: string | null;
  endDate: string | null;
  notes: string;
  authorName: string;
  submittedAt: string | null;
  decidedByName: string;
  decidedAt: string | null;
  returnReason: string | null;
  terminationReason: string | null;
  actions: ActionView[];
  can: { edit: boolean; revise: boolean };
}
interface PartnershipFull extends PartnershipCard {
  notes: string;
  attachmentIds: string[];
  requesterName: string;
  createdAt: string;
  feasibility: { summary: string; addedValue: string; attachmentIds: string[]; byName: string; at: string | null } | null;
  agreements: AgreementCard[];
  reviews: { _id: string; periodFrom: string; periodTo: string; summary: string; achievements: string; obstacles: string; recommendation: string; attachmentIds: string[]; byName: string; at: string }[];
  tasks: { _id: string; number: string; title: string; status: string; dueAt: string | null; assigneeName: string }[];
  initiatives: number;
  can: { edit: boolean; manage: boolean; addAgreement: boolean; addReview: boolean; setState: boolean };
  log: LogRow[];
}

function Tabs() {
  const { t } = useTranslation();
  const meta = usePartnershipsMeta();
  const here = useLocation().pathname;
  const tabs = [
    { to: '/sustainability/partnerships', label: t('sus.partnerships.title'), show: true },
    { to: '/sustainability/agreements', label: t('sus.agreements.title'), show: true },
    { to: '/sustainability/grants', label: t('sus.grants.title'), show: !!meta.data?.can.viewGrants },
    { to: '/sustainability/leads', label: t('sus.leads.title'), show: !!meta.data?.can.viewLeads },
  ];
  return (
    <nav className="mb-4 flex flex-wrap gap-2" aria-label={t('sus.partnerships.section')}>
      {tabs.filter((x) => x.show).map((x) => (
        <Link key={x.to} to={x.to} aria-current={here.startsWith(x.to) ? 'page' : undefined} className={`rounded-lg border px-3 py-1.5 text-sm max-md:inline-flex max-md:min-h-11 max-md:items-center ${here.startsWith(x.to) ? 'border-brand-700 bg-brand-700 text-white' : 'border-slate-200 bg-white text-slate-700 hover:border-brand-300'}`}>
          {x.label}
        </Link>
      ))}
    </nav>
  );
}
export { Tabs as PartnershipTabs };

export function PartnershipsPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const meta = usePartnershipsMeta();
  const [sp, setSp] = useSearchParams();
  // «تسجيل جديد» (SR2, DECISIONS §43 Q6): `?new=1` opens the form, with the entity of `entityId` filled in.
  const [creating, setCreating] = useState(() => sp.get('new') === '1');
  const f = { state: sp.get('state') ?? '', reviewDue: sp.get('reviewDue') ?? '', q: sp.get('q') ?? '' };
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(sp);
    if (v) next.set(k, v);
    else next.delete(k);
    setSp(next, { replace: true });
  };
  const search = useRef<HTMLInputElement>(null);
  const q = useQuery({ queryKey: ['sus', 'partnerships', f], queryFn: () => get<{ items: PartnershipCard[]; total: number; byState: Record<string, number> }>(`/sustainability/partnerships${query({ state: f.state, reviewDue: f.reviewDue === 'true' ? true : undefined, q: f.q })}`) });
  return (
    <>
      <PageHeader title={t('sus.partnerships.pageTitle')} subtitle={t('sus.partnerships.subtitle')} actions={meta.data?.can.create && <Button onClick={() => setCreating(true)}>{t('sus.partnerships.add')}</Button>} />
      <Tabs />
      <Alert kind="info">{t('sus.partnerships.csrNote')}</Alert>
      <div className="my-3 grid grid-cols-3 gap-2 sm:grid-cols-6">
        {SUS_PARTNERSHIP_STATES.map((s) => (
          <button key={s} type="button" onClick={() => set('state', f.state === s ? '' : s)} aria-pressed={f.state === s} className={`rounded-xl border p-2 text-start shadow-sm ${f.state === s ? 'border-brand-600 bg-brand-50' : 'border-slate-200 bg-white'}`}>
            <div className="text-xs text-slate-500">{SUS_PARTNERSHIP_STATE_AR[s]}</div>
            <div className="text-xl font-bold tabular">{q.data?.byState[s] ?? 0}</div>
          </button>
        ))}
      </div>
      {/* On a phone the search and the review-due box fold behind the filter button [DECISIONS §46 M1, M6]; the state counts stay
          above it, and the state a tile sets is counted and cleared with the rest (§46 M2's rule). */}
      <FilterBar
        className="mb-3 flex flex-wrap items-center gap-3"
        active={activeFilterCount({ state: f.state, q: f.q, reviewDue: f.reviewDue })}
        onClear={() => {
          const next = new URLSearchParams(sp);
          next.delete('state');
          next.delete('q');
          next.delete('reviewDue');
          setSp(next, { replace: true });
          if (search.current) search.current.value = '';
        }}
      >
        <Input ref={search} className="max-w-xs" placeholder={t('sus.partnerships.search')} defaultValue={f.q} onBlur={(e) => set('q', e.target.value.trim())} />
        <label className={cx('flex items-center gap-2 text-sm', TAP_ROW)}>
          <input type="checkbox" checked={f.reviewDue === 'true'} onChange={(e) => set('reviewDue', e.target.checked ? 'true' : '')} />
          {t('sus.partnerships.reviewDueOnly')}
        </label>
        <span className="text-xs text-slate-500">{t('sus.common.provisionalLabels')}</span>
      </FilterBar>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t('sus.partnerships.empty')} />
      ) : (
        <Table head={[t('sus.requests.number'), t('sus.partnerships.name'), t('sus.partnerships.partner'), t('sus.partnerships.owner'), t('sus.common.status'), t('sus.partnerships.nextReview')]}>
          {q.data.items.map((p) => (
            <tr key={p._id}>
              <Td>
                <Link to={`/sustainability/partnerships/${p._id}`} className="font-medium text-brand-700 hover:underline tabular">
                  {p.number}
                </Link>
              </Td>
              <Td className="font-medium">{p.titleAr}</Td>
              <Td>{p.entityName}</Td>
              <Td>{p.ownerName}</Td>
              <Td>
                <Badge tone={P_TONE[p.state]}>{p.stateAr}</Badge>
              </Td>
              <Td className="tabular">{p.nextReviewOn ? <span className={p.reviewDue ? 'font-semibold text-red-700' : ''}>{formatDate(p.nextReviewOn)}</span> : '—'}</Td>
            </tr>
          ))}
        </Table>
      )}
      {creating && <PartnershipDialog entityId={sp.get('entityId') ?? undefined} onClose={() => setCreating(false)} />}
    </>
  );
}

function PartnershipDialog({ record, entityId, onClose }: { record?: PartnershipFull; entityId?: string; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const nav = useNavigate();
  const qc = useQueryClient();
  const meta = usePartnershipsMeta();
  const entities = useEntities(!record);
  const [f, setF] = useState({ entityId: record?.entityId ?? entityId ?? '', titleAr: record?.titleAr ?? '', kind: record?.kind ?? '', ownerUserId: record?.ownerUserId ?? '', startDate: record?.startDate ?? '', endDate: record?.endDate ?? '', notes: record?.notes ?? '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const opt = (v: string) => (v.trim() ? v.trim() : undefined);
  const save = useMutation({
    mutationFn: () =>
      record
        ? patch<PartnershipFull>(`/sustainability/partnerships/${record._id}`, { titleAr: f.titleAr.trim(), kind: opt(f.kind), ...(f.ownerUserId !== record.ownerUserId ? { ownerUserId: f.ownerUserId } : {}), startDate: opt(f.startDate), endDate: opt(f.endDate), notes: opt(f.notes) })
        : post<PartnershipFull>('/sustainability/partnerships', { entityId: f.entityId, titleAr: f.titleAr.trim(), kind: opt(f.kind), ownerUserId: f.ownerUserId, notes: opt(f.notes) }),
    onSuccess: (p) => {
      qc.invalidateQueries({ queryKey: ['sus'] });
      toast(t('sus.common.saved'));
      onClose();
      if (!record) nav(`/sustainability/partnerships/${p._id}`);
    },
    onError: (err) => {
      setErrors(fieldErrorsFrom(err));
      toast(errorMessage(err), 'error');
    },
  });
  return (
    <Dialog open onClose={onClose} title={record ? t('actions.edit') : t('sus.partnerships.add')}>
      <div className="space-y-3">
        {!record && (
          <Field label={t('sus.partnerships.partner')} required error={errors.entityId} hint={t('sus.partnerships.partnerHint')}>
            <Select value={f.entityId} onChange={set('entityId')}>
              <option value="">{t('sus.common.choose')}</option>
              {entities.data?.items.map((e) => (
                <option key={e._id} value={e._id}>
                  {e.nameAr}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label={t('sus.partnerships.name')} required error={errors.titleAr}>
          <Input value={f.titleAr} onChange={set('titleAr')} />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('sus.partnerships.kind')} error={errors.kind}>
            {meta.data?.kinds.length ? (
              <Select value={f.kind} onChange={set('kind')}>
                <option value="">{t('sus.common.none')}</option>
                {meta.data.kinds.map((k) => <option key={k}>{k}</option>)}
              </Select>
            ) : (
              <Input value={f.kind} onChange={set('kind')} />
            )}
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
        </div>
        {record && (
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('sus.partnerships.start')}>
              <DateInput value={f.startDate} onChange={set('startDate')} />
            </Field>
            <Field label={t('sus.partnerships.end')} error={errors.endDate}>
              <DateInput value={f.endDate} onChange={set('endDate')} />
            </Field>
          </div>
        )}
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

type Sheet = 'edit' | 'feasibility' | 'state' | 'agreement' | 'review' | 'task' | null;

export function PartnershipPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const { formatDate, formatDateTime } = usePrefs();
  const q = useQuery({ queryKey: ['sus', 'partnership', id], queryFn: () => get<PartnershipFull>(`/sustainability/partnerships/${id}`), enabled: !!id });
  const [sheet, setSheet] = useState<Sheet>(null);
  const [acting, setActing] = useState<{ agreement: AgreementCard; action: ActionView } | null>(null);
  const [revising, setRevising] = useState<AgreementCard | null>(null);
  const [editing, setEditing] = useState<AgreementCard | null>(null);
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  const p = q.data;
  return (
    <>
      <PageHeader title={`${p.titleAr} — ${p.number}`} subtitle={p.entityName} actions={<Badge tone={P_TONE[p.state]}>{p.stateAr}</Badge>} />
      <div className="mb-4 flex flex-wrap gap-2">
        {p.can.edit && <Button variant="secondary" onClick={() => setSheet('edit')}>{t('actions.edit')}</Button>}
        {p.can.edit && <Button variant="secondary" onClick={() => setSheet('feasibility')}>{t('sus.partnerships.feasibility')}</Button>}
        {p.can.addAgreement && <Button variant="secondary" onClick={() => setSheet('agreement')}>{t('sus.agreements.add')}</Button>}
        {p.can.addReview && <Button variant={p.reviewDue ? 'primary' : 'secondary'} onClick={() => setSheet('review')}>{t('sus.reviews.add')}</Button>}
        {p.can.edit && <Button variant="secondary" onClick={() => setSheet('task')}>{t('sus.partnerships.addTask')}</Button>}
        {p.can.setState && <Button variant="secondary" onClick={() => setSheet('state')}>{t('sus.partnerships.changeState')}</Button>}
      </div>
      {p.reviewDue && <Alert kind="warning">{t('sus.reviews.due', { date: formatDate(p.nextReviewOn) })}</Alert>}
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          <Card title={t('sus.partnerships.data')}>
            <Row label={t('sus.partnerships.partner')}>
              <Link className={cx('text-brand-700 hover:underline', TAP)} to={`/sustainability/partners/${p.entityId}`}>{p.entityName}</Link>
            </Row>
            {p.kind && <Row label={t('sus.partnerships.kind')}>{p.kind}</Row>}
            <Row label={t('sus.partnerships.owner')}>{p.ownerName}</Row>
            <Row label={t('sus.partnerships.start')}>{p.startDate ? <span className="tabular">{formatDate(p.startDate)}</span> : '—'}</Row>
            {p.endDate && <Row label={t('sus.partnerships.end')}>{<span className="tabular">{formatDate(p.endDate)}</span>}</Row>}
            <Row label={t('sus.partnerships.lastReview')}>{p.lastReviewOn ? <span className="tabular">{formatDate(p.lastReviewOn)}</span> : '—'}</Row>
            <Row label={t('sus.partnerships.nextReview')}>{p.nextReviewOn ? <span className="tabular">{formatDate(p.nextReviewOn)}</span> : '—'}</Row>
            {p.notes && <Row label={t('sus.common.notes')}>{p.notes}</Row>}
            <div className="pt-2">
              <Attachments ids={p.attachmentIds} />
            </div>
          </Card>
          <Card title={t('sus.partnerships.feasibility')}>
            {!p.feasibility ? (
              <EmptyState title={t('sus.partnerships.noFeasibility')} />
            ) : (
              <div className="space-y-2 text-sm">
                <div>
                  <div className="text-slate-500">{t('sus.partnerships.feasibilitySummary')}</div>
                  <p className="whitespace-pre-wrap">{p.feasibility.summary}</p>
                </div>
                <div>
                  <div className="text-slate-500">{t('sus.partnerships.addedValue')}</div>
                  <p className="whitespace-pre-wrap">{p.feasibility.addedValue}</p>
                </div>
                <Attachments ids={p.feasibility.attachmentIds} />
                <p className="text-xs text-slate-500">{`${p.feasibility.byName} — ${formatDateTime(p.feasibility.at)}`}</p>
              </div>
            )}
          </Card>
          <Card title={t('sus.partnerships.actionPlan')} actions={<Link className={cx('text-sm text-brand-700 hover:underline', TAP)} to="/tasks">{t('nav.tasks')}</Link>}>
            {!p.tasks.length ? (
              <EmptyState title={t('sus.partnerships.noTasks')} />
            ) : (
              <ul className="divide-y divide-slate-100 text-sm">
                {p.tasks.map((x) => (
                  <li key={x._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <Link className={cx('min-w-0 text-brand-700 hover:underline', TAP)} to={`/tasks/${x._id}`}>{x.title}</Link>
                    <span className="text-xs text-slate-500">{`${x.assigneeName} · ${t(`tasks.status.${x.status}`, { defaultValue: x.status })}${x.dueAt ? ` · ${formatDate(x.dueAt)}` : ''}`}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <div className="space-y-4">
          <Card title={t('sus.agreements.title')}>
            {!p.agreements.length ? (
              <EmptyState title={t('sus.agreements.none')} />
            ) : (
              <ul className="space-y-3">
                {p.agreements.map((a) => (
                  <AgreementItem key={a._id} a={a} onAct={(action) => setActing({ agreement: a, action })} onRevise={() => setRevising(a)} onEdit={() => setEditing(a)} />
                ))}
              </ul>
            )}
          </Card>
          <Card title={t('sus.reviews.title')}>
            {!p.reviews.length ? (
              <EmptyState title={t('sus.reviews.none')} />
            ) : (
              <ul className="space-y-3 text-sm">
                {p.reviews.map((r) => (
                  <li key={r._id} className="rounded-lg border border-slate-100 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium tabular">{`${formatDate(r.periodFrom)} — ${formatDate(r.periodTo)}`}</span>
                      <Badge tone="blue">{r.recommendation}</Badge>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap">{r.summary}</p>
                    {r.achievements && <p className="mt-1 text-slate-600">{`${t('sus.reviews.achievements')}: ${r.achievements}`}</p>}
                    {r.obstacles && <p className="mt-1 text-slate-600">{`${t('sus.reviews.obstacles')}: ${r.obstacles}`}</p>}
                    <Attachments ids={r.attachmentIds} />
                    <p className="mt-1 text-xs text-slate-500">{`${r.byName} — ${formatDateTime(r.at)}`}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title={t('sus.common.log')}>
            <LogList items={p.log} />
          </Card>
        </div>
      </div>
      {sheet === 'edit' && <PartnershipDialog record={p} onClose={() => setSheet(null)} />}
      {sheet === 'feasibility' && <FeasibilityDialog p={p} onClose={() => setSheet(null)} />}
      {sheet === 'state' && <StateDialog p={p} onClose={() => setSheet(null)} />}
      {sheet === 'agreement' && <AgreementDialog partnershipId={p._id} onClose={() => setSheet(null)} />}
      {sheet === 'review' && <ReviewDialog p={p} onClose={() => setSheet(null)} />}
      {sheet === 'task' && <TaskDialog sourceType="sustainability_partnership" sourceId={p._id} onClose={() => setSheet(null)} />}
      {revising && <AgreementDialog partnershipId={p._id} revise={revising} onClose={() => setRevising(null)} />}
      {editing && <AgreementEditDialog agreement={editing} onClose={() => setEditing(null)} />}
      {acting && <AgreementActionDialog {...acting} onClose={() => setActing(null)} />}
    </>
  );
}

/** The states in which the signed copy can still come («لم تُرفع بعد — تُرفع عند التوقيع»). */
const UNSIGNED_STATES: string[] = ['draft', 'awaiting_approval', 'approved', 'returned'];

function AgreementItem({ a, onAct, onRevise, onEdit, showPartnership = false }: { a: AgreementCard; onAct: (action: ActionView) => void; onRevise?: () => void; onEdit?: () => void; showPartnership?: boolean }) {
  const { t } = useTranslation();
  const { formatDate, formatDateTime } = usePrefs();
  return (
    <li className="rounded-lg border border-slate-100 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 font-medium">
          {/* POL-ADM-001 [DECISIONS §47 NUM2]: the official code over the internal reference; a draft says it has none. */}
          <DocNumber code={a.code} number={a.number} pending={['draft', 'returned'].includes(a.state) ? 'draft' : a.state === 'awaiting_approval' ? 'approval' : 'none'} />
          <span>
            {`${a.kindAr}: ${a.title}`}
            {a.version > 1 && <span className="text-slate-500">{` (${t('sus.impact.version')} ${a.version})`}</span>}
          </span>
        </span>
        <Badge tone={A_TONE[a.state]}>{a.stateAr}</Badge>
      </div>
      {a.codeClassification && (
        <div className="mt-1 text-xs text-slate-500">
          {`${t('sus.coding.classification')}: ${a.codeClassification} — ${a.codeClassificationAr}`}
          {a.codeState && a.codeState !== 'approved' && <span className="text-amber-700">{` · ${t('sus.coding.codeState', { state: a.codeStateAr })}`}</span>}
        </div>
      )}
      {showPartnership && (
        <Link className={cx('text-brand-700 hover:underline', TAP)} to={`/sustainability/partnerships/${a.partnershipId}`}>
          {a.partnershipLabel}
        </Link>
      )}
      <div className="mt-1 text-xs text-slate-500">
        {`${t('sus.agreements.author')}: ${a.authorName}`}
        {a.startDate && ` · ${formatDate(a.startDate)}`}
        {a.endDate && ` — ${formatDate(a.endDate)}`}
        {a.decidedByName && ` · ${t('sus.agreements.decidedBy')}: ${a.decidedByName} (${formatDateTime(a.decidedAt)})`}
      </div>
      {a.returnReason && a.state === 'returned' && <p className="mt-1 text-red-700">{`${t('sus.agreements.returnReason')}: ${a.returnReason}`}</p>}
      {a.terminationReason && <p className="mt-1 text-slate-600">{`${t('sus.common.reason')}: ${a.terminationReason}`}</p>}
      {/* §43 Q5: the two documents say what they are; before signing the second says it is not uploaded yet. */}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={() => downloadAttachment(a.fileAttachmentId)}>
          {t('sus.agreements.file')}
        </Button>
        {a.signedAttachmentId ? (
          <Button variant="secondary" onClick={() => downloadAttachment(a.signedAttachmentId!)}>
            {t('sus.agreements.signedFile')}
          </Button>
        ) : (
          UNSIGNED_STATES.includes(a.state) && <span className="rounded-lg border border-dashed border-slate-300 px-3 py-1.5 text-xs text-slate-500">{t('sus.agreements.notSignedYet')}</span>
        )}
        {a.actions.map((x) => (
          <Button key={x.code} variant={['return', 'terminate'].includes(x.code) ? 'secondary' : 'primary'} onClick={() => onAct(x)}>
            {x.labelAr}
          </Button>
        ))}
        {a.can.revise && onRevise && (
          <Button variant="secondary" onClick={onRevise}>
            {t('sus.agreements.revise')}
          </Button>
        )}
        {/* A draft or a returned document is edited, its coding classification included (DECISIONS §47 NUM2). */}
        {a.can.edit && onEdit && (
          <Button variant="secondary" onClick={onEdit}>
            {t('sus.agreements.edit')}
          </Button>
        )}
      </div>
      <p className="mt-1 text-xs text-slate-500">{t('sus.agreements.filesHint')}</p>
    </li>
  );
}

function useSave<T>(fn: () => Promise<T>, onClose: () => void, setErrors?: (e: Record<string, string>) => void) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sus'] });
      toast(t('sus.common.saved'));
      onClose();
    },
    onError: (err) => {
      setErrors?.(fieldErrorsFrom(err));
      toast(errorMessage(err), 'error');
    },
  });
}
function Footer({ onClose, onSave, loading, disabled }: { onClose: () => void; onSave: () => void; loading: boolean; disabled?: boolean }) {
  const { t } = useTranslation();
  return (
    <FormActions>
      <Button variant="secondary" onClick={onClose}>
        {t('actions.cancel')}
      </Button>
      <Button onClick={onSave} loading={loading} disabled={disabled}>
        {t('actions.save')}
      </Button>
    </FormActions>
  );
}

function FeasibilityDialog({ p, onClose }: { p: PartnershipFull; onClose: () => void }) {
  const { t } = useTranslation();
  const [f, setF] = useState({ summary: p.feasibility?.summary ?? '', addedValue: p.feasibility?.addedValue ?? '' });
  const [files, setFiles] = useFiles();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useSave(() => put(`/sustainability/partnerships/${p._id}/feasibility`, { summary: f.summary.trim(), addedValue: f.addedValue.trim(), attachmentIds: [...(p.feasibility?.attachmentIds ?? []), ...files.map((x) => x.attachmentId)] }), onClose, setErrors);
  return (
    <Dialog open onClose={onClose} title={t('sus.partnerships.feasibility')}>
      <div className="space-y-3">
        <Field label={t('sus.partnerships.feasibilitySummary')} required error={errors.summary}>
          <Textarea rows={4} value={f.summary} onChange={(e) => setF((s) => ({ ...s, summary: e.target.value }))} />
        </Field>
        <Field label={t('sus.partnerships.addedValue')} required error={errors.addedValue}>
          <Textarea rows={3} value={f.addedValue} onChange={(e) => setF((s) => ({ ...s, addedValue: e.target.value }))} />
        </Field>
        <Field label={t('sus.common.attachments')}>
          <FilesInput files={files} onChange={setFiles} />
        </Field>
        <Footer onClose={onClose} onSave={() => save.mutate()} loading={save.isPending} />
      </div>
    </Dialog>
  );
}

function StateDialog({ p, onClose }: { p: PartnershipFull; onClose: () => void }) {
  const { t } = useTranslation();
  const [f, setF] = useState({ state: '', note: '', startDate: p.startDate ?? riyadhToday() });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useSave(() => post(`/sustainability/partnerships/${p._id}/state`, { state: f.state, ...(f.note.trim() ? { note: f.note.trim() } : {}), ...(f.state === 'active' ? { startDate: f.startDate } : {}) }), onClose, setErrors);
  return (
    <Dialog open onClose={onClose} title={t('sus.partnerships.changeState')}>
      <div className="space-y-3">
        <Alert kind="info">{t('sus.partnerships.stateHint')}</Alert>
        <Field label={t('sus.common.status')} required>
          <Select value={f.state} onChange={(e) => setF((s) => ({ ...s, state: e.target.value }))}>
            <option value="">{t('sus.common.choose')}</option>
            {SUS_PARTNERSHIP_STATES.filter((s) => s !== p.state && s !== 'awaiting_approval').map((s) => (
              <option key={s} value={s}>
                {SUS_PARTNERSHIP_STATE_AR[s]}
              </option>
            ))}
          </Select>
        </Field>
        {f.state === 'active' && (
          <Field label={t('sus.partnerships.start')}>
            <DateInput value={f.startDate} onChange={(e) => setF((s) => ({ ...s, startDate: e.target.value }))} />
          </Field>
        )}
        <Field label={t('sus.common.reason')} error={errors.note}>
          <Textarea rows={2} value={f.note} onChange={(e) => setF((s) => ({ ...s, note: e.target.value }))} />
        </Field>
        <Footer onClose={onClose} onSave={() => save.mutate()} loading={save.isPending} disabled={!f.state} />
      </div>
    </Dialog>
  );
}

/** The coding classification of a document, from the registry's classifications of its kind (a stopped one only if it is the current one). */
function ClassificationSelect({ kind, value, fixed, auto, error, onChange }: { kind: 'mou' | 'agreement'; value: string; fixed: boolean; auto: boolean; error?: string; onChange: (code: string) => void }) {
  const { t } = useTranslation();
  const meta = usePartnershipsMeta();
  const options = (meta.data?.codeClassifications[kind] ?? []).filter((c) => c.active || c.code === value);
  const stopped = options.some((c) => c.code === value && !c.active);
  return (
    <Field label={t('sus.coding.classification')} hint={t(fixed ? 'sus.coding.classificationFixed' : stopped ? 'sus.coding.classificationStopped' : 'sus.coding.classificationHint')} error={error}>
      <Select value={value} disabled={fixed} onChange={(e) => onChange(e.target.value)}>
        {auto && !fixed && <option value="">{t('sus.coding.classificationAuto')}</option>}
        {options.map((c) => (
          <option key={c.code} value={c.code}>
            {`${c.code} — ${c.nameAr}${c.active ? '' : ` (${t('sus.coding.stopped')})`}`}
          </option>
        ))}
      </Select>
    </Field>
  );
}

/** Edit a draft or a returned document: its title, dates, notes and coding classification (PATCH; the API refuses an approved one). */
function AgreementEditDialog({ agreement, onClose }: { agreement: AgreementCard; onClose: () => void }) {
  const { t } = useTranslation();
  const [f, setF] = useState({ title: agreement.title, startDate: agreement.startDate ?? '', endDate: agreement.endDate ?? '', notes: agreement.notes, codeClassification: agreement.codeClassification ?? '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useSave(
    () =>
      patch(`/sustainability/agreements/${agreement._id}`, {
        title: f.title.trim(),
        ...(f.startDate ? { startDate: f.startDate } : {}),
        ...(f.endDate ? { endDate: f.endDate } : {}),
        ...(f.notes.trim() ? { notes: f.notes.trim() } : {}),
        ...(f.codeClassification && !agreement.codeClassificationFixed ? { codeClassification: f.codeClassification } : {}),
      }),
    onClose,
    setErrors,
  );
  return (
    <Dialog open onClose={onClose} title={`${t('sus.agreements.edit')} — ${agreement.number}`}>
      <div className="space-y-3">
        <Field label={t('sus.agreements.titleField')} required error={errors.title}>
          <Input value={f.title} onChange={(e) => setF((s) => ({ ...s, title: e.target.value }))} />
        </Field>
        <ClassificationSelect kind={agreement.kind} value={f.codeClassification} fixed={agreement.codeClassificationFixed} auto={!agreement.codeClassification} error={errors.codeClassification} onChange={(code) => setF((s) => ({ ...s, codeClassification: code }))} />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('sus.partnerships.start')}>
            <DateInput value={f.startDate} onChange={(e) => setF((s) => ({ ...s, startDate: e.target.value }))} />
          </Field>
          <Field label={t('sus.partnerships.end')} error={errors.endDate}>
            <DateInput value={f.endDate} onChange={(e) => setF((s) => ({ ...s, endDate: e.target.value }))} />
          </Field>
        </div>
        <Field label={t('sus.common.notes')}>
          <Textarea rows={2} value={f.notes} onChange={(e) => setF((s) => ({ ...s, notes: e.target.value }))} />
        </Field>
        <Footer onClose={onClose} onSave={() => save.mutate()} loading={save.isPending} disabled={f.title.trim().length < 2} />
      </div>
    </Dialog>
  );
}

function AgreementDialog({ partnershipId, revise, onClose }: { partnershipId: string; revise?: AgreementCard; onClose: () => void }) {
  const { t } = useTranslation();
  // A new version of a document that has its code stays in the original's classification (its code is «إصدار معدّل»).
  const fixed = revise?.code ? revise.codeClassification : null;
  const [f, setF] = useState({ kind: revise?.kind ?? 'mou', title: revise?.title ?? '', startDate: revise?.startDate ?? '', endDate: revise?.endDate ?? '', notes: '', codeClassification: fixed ?? revise?.codeClassification ?? '' });
  const [files, setFiles] = useFiles();
  const [errors, setErrors] = useState<Record<string, string>>({});
  // Empty: the server's default by kind (DECISIONS §47 NUM2).
  const body = () => ({ kind: f.kind, title: f.title.trim(), fileAttachmentId: files[files.length - 1]?.attachmentId, ...(f.startDate ? { startDate: f.startDate } : {}), ...(f.endDate ? { endDate: f.endDate } : {}), ...(f.notes.trim() ? { notes: f.notes.trim() } : {}), ...(f.codeClassification && !fixed ? { codeClassification: f.codeClassification } : {}) });
  const save = useSave(() => (revise ? post(`/sustainability/agreements/${revise._id}/revise`, body()) : post(`/sustainability/partnerships/${partnershipId}/agreements`, body())), onClose, setErrors);
  return (
    <Dialog open onClose={onClose} title={revise ? `${t('sus.agreements.revise')} — ${revise.code ?? revise.number}` : t('sus.agreements.add')}>
      <div className="space-y-3">
        <Alert kind="info">{t(revise ? 'sus.agreements.reviseHint' : 'sus.agreements.addHint')}</Alert>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[10rem_1fr]">
          <Field label={t('sus.agreements.kind')} required>
            <Select value={f.kind} disabled={!!revise} onChange={(e) => setF((s) => ({ ...s, kind: e.target.value as 'mou' | 'agreement', codeClassification: '' }))}>
              {SUS_AGREEMENT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {SUS_AGREEMENT_KIND_AR[k]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('sus.agreements.titleField')} required error={errors.title}>
            <Input value={f.title} onChange={(e) => setF((s) => ({ ...s, title: e.target.value }))} />
          </Field>
        </div>
        <ClassificationSelect kind={f.kind} value={f.codeClassification} fixed={!!fixed} auto error={errors.codeClassification} onChange={(code) => setF((s) => ({ ...s, codeClassification: code }))} />
        <Field label={t('sus.agreements.file')} hint={t('sus.agreements.fileHint')} required error={errors.fileAttachmentId}>
          <FilesInput files={files} onChange={setFiles} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('sus.partnerships.start')}>
            <DateInput value={f.startDate} onChange={(e) => setF((s) => ({ ...s, startDate: e.target.value }))} />
          </Field>
          <Field label={t('sus.partnerships.end')} error={errors.endDate}>
            <DateInput value={f.endDate} onChange={(e) => setF((s) => ({ ...s, endDate: e.target.value }))} />
          </Field>
        </div>
        <Field label={t('sus.common.notes')}>
          <Textarea rows={2} value={f.notes} onChange={(e) => setF((s) => ({ ...s, notes: e.target.value }))} />
        </Field>
        <Footer onClose={onClose} onSave={() => save.mutate()} loading={save.isPending} disabled={!files.length || f.title.trim().length < 2} />
      </div>
    </Dialog>
  );
}

function AgreementActionDialog({ agreement, action, onClose }: { agreement: AgreementCard; action: ActionView; onClose: () => void }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [files, setFiles] = useFiles();
  const [dates, setDates] = useState({ startDate: agreement.startDate ?? riyadhToday(), endDate: agreement.endDate ?? '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const sign = action.code === 'sign';
  const run = useSave(() => post(`/sustainability/agreements/${agreement._id}/actions`, { action: action.code, ...(reason.trim() ? { reason: reason.trim() } : {}), ...(sign ? { signedAttachmentId: files[files.length - 1]?.attachmentId, startDate: dates.startDate, ...(dates.endDate ? { endDate: dates.endDate } : {}) } : {}) }), onClose, setErrors);
  return (
    <Dialog open onClose={onClose} title={`${action.labelAr} — ${agreement.code ?? agreement.number}`}>
      <div className="space-y-3">
        <p className="text-sm">{`${agreement.kindAr}: ${agreement.title}`}</p>
        {action.code === 'approve' && (
          <Button variant="secondary" onClick={() => downloadAttachment(agreement.fileAttachmentId)}>
            {t('sus.agreements.file')}
          </Button>
        )}
        {sign && (
          <>
            <Field label={t('sus.agreements.signedFile')} hint={t('sus.agreements.signedFileHint')} required error={errors.signedAttachmentId}>
              <FilesInput files={files} onChange={setFiles} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('sus.partnerships.start')}>
                <DateInput value={dates.startDate} onChange={(e) => setDates((s) => ({ ...s, startDate: e.target.value }))} />
              </Field>
              <Field label={t('sus.partnerships.end')} error={errors.endDate}>
                <DateInput value={dates.endDate} onChange={(e) => setDates((s) => ({ ...s, endDate: e.target.value }))} />
              </Field>
            </div>
          </>
        )}
        {action.requireReason && (
          <Field label={t('sus.common.reason')} required>
            <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}
        <Footer onClose={onClose} onSave={() => run.mutate()} loading={run.isPending} disabled={(action.requireReason && !reason.trim()) || (sign && !files.length)} />
      </div>
    </Dialog>
  );
}

function ReviewDialog({ p, onClose }: { p: PartnershipFull; onClose: () => void }) {
  const { t } = useTranslation();
  const meta = usePartnershipsMeta();
  const [f, setF] = useState({ periodFrom: p.lastReviewOn ?? p.startDate ?? '', periodTo: riyadhToday(), summary: '', achievements: '', obstacles: '', recommendation: '' });
  const [files, setFiles] = useFiles();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const save = useSave(() => post(`/sustainability/partnerships/${p._id}/reviews`, { periodFrom: f.periodFrom, periodTo: f.periodTo, summary: f.summary.trim(), ...(f.achievements.trim() ? { achievements: f.achievements.trim() } : {}), ...(f.obstacles.trim() ? { obstacles: f.obstacles.trim() } : {}), recommendation: f.recommendation, attachmentIds: files.map((x) => x.attachmentId) }), onClose, setErrors);
  return (
    <Dialog open onClose={onClose} title={t('sus.reviews.add')}>
      <div className="space-y-3">
        <Alert kind="info">{t('sus.reviews.hint', { n: meta.data?.reviewMonths ?? 6 })}</Alert>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('sus.reviews.from')} required error={errors.periodFrom}>
            <DateInput value={f.periodFrom} onChange={set('periodFrom')} />
          </Field>
          <Field label={t('sus.reviews.to')} required error={errors.periodTo}>
            <DateInput max={riyadhToday()} value={f.periodTo} onChange={set('periodTo')} />
          </Field>
        </div>
        <Field label={t('sus.reviews.summary')} required error={errors.summary}>
          <Textarea rows={3} value={f.summary} onChange={set('summary')} />
        </Field>
        <Field label={t('sus.reviews.achievements')}>
          <Textarea rows={2} value={f.achievements} onChange={set('achievements')} />
        </Field>
        <Field label={t('sus.reviews.obstacles')}>
          <Textarea rows={2} value={f.obstacles} onChange={set('obstacles')} />
        </Field>
        <Field label={t('sus.reviews.recommendation')} required error={errors.recommendation} hint={t('sus.common.provisionalLabels')}>
          <Select value={f.recommendation} onChange={set('recommendation')}>
            <option value="">{t('sus.common.choose')}</option>
            {meta.data?.recommendations.map((x) => <option key={x}>{x}</option>)}
          </Select>
        </Field>
        <Field label={t('sus.common.attachments')}>
          <FilesInput files={files} onChange={setFiles} />
        </Field>
        <Footer onClose={onClose} onSave={() => save.mutate()} loading={save.isPending} disabled={!f.periodFrom || !f.recommendation || f.summary.trim().length < 3} />
      </div>
    </Dialog>
  );
}

/** «خطة عمل لكل شراكة»: a task in the one tasks store, linked to the record. */
export function TaskDialog({ sourceType, sourceId, onClose }: { sourceType: string; sourceId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const meta = usePartnershipsMeta();
  const [f, setF] = useState({ title: '', assigneeId: '', dueAt: '' });
  const save = useSave(() => post('/tasks', { title: f.title.trim(), assigneeId: f.assigneeId, ...(f.dueAt ? { dueAt: localInputToIso(`${f.dueAt}T16:00`) } : {}), source: { type: sourceType, id: sourceId } }), onClose);
  return (
    <Dialog open onClose={onClose} title={t('sus.partnerships.addTask')}>
      <div className="space-y-3">
        <Field label={t('sus.tasks.title')} required>
          <Input value={f.title} onChange={(e) => setF((s) => ({ ...s, title: e.target.value }))} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('sus.tasks.assignee')} required hint={t('sus.tasks.assigneeHint')}>
            <Select value={f.assigneeId} onChange={(e) => setF((s) => ({ ...s, assigneeId: e.target.value }))}>
              <option value="">{t('sus.common.choose')}</option>
              {meta.data?.members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.fullNameAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('sus.tasks.due')}>
            <DateInput value={f.dueAt} onChange={(e) => setF((s) => ({ ...s, dueAt: e.target.value }))} />
          </Field>
        </div>
        <Footer onClose={onClose} onSave={() => save.mutate()} loading={save.isPending} disabled={f.title.trim().length < 2 || !f.assigneeId} />
      </div>
    </Dialog>
  );
}

/** «اعتماد الاتفاقيات» for the executive, and the register of MoUs and agreements for the department. */
export function AgreementsPage() {
  const { t } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const state = sp.get('state') ?? '';
  const q = useQuery({ queryKey: ['sus', 'agreements', state], queryFn: () => get<{ items: AgreementCard[]; total: number; awaiting: number }>(`/sustainability/agreements${query({ state })}`) });
  const [acting, setActing] = useState<{ agreement: AgreementCard; action: ActionView } | null>(null);
  const [editing, setEditing] = useState<AgreementCard | null>(null);
  return (
    <>
      <PageHeader title={t('sus.agreements.pageTitle')} subtitle={t('sus.agreements.subtitle')} />
      <Tabs />
      <div className="mb-3 flex flex-wrap gap-2">
        {['', 'awaiting_approval', 'approved', 'signed', 'returned'].map((s) => (
          <Button key={s || 'all'} variant={state === s ? 'primary' : 'secondary'} aria-pressed={state === s} onClick={() => setSp(s ? { state: s } : {}, { replace: true })}>
            {s ? t(`sus.agreements.filter.${s}`) : t('sus.requests.allStates')}
          </Button>
        ))}
      </div>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t('sus.agreements.none')} />
      ) : (
        <ul className="space-y-3">
          {q.data.items.map((a) => (
            <AgreementItem key={a._id} a={a} showPartnership onAct={(action) => setActing({ agreement: a, action })} onEdit={() => setEditing(a)} />
          ))}
        </ul>
      )}
      {editing && <AgreementEditDialog agreement={editing} onClose={() => setEditing(null)} />}
      {acting && <AgreementActionDialog {...acting} onClose={() => setActing(null)} />}
    </>
  );
}
