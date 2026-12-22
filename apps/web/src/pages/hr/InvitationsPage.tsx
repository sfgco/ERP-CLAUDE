import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Copy } from 'lucide-react';
import { HR_INVITATION_STATES, type HrInvitationState } from '@eayni/shared';
import { useAuth } from '@/lib/auth';
import { usePrefs } from '@/lib/preferences';
import { api as apiFetch, get, post } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import {
  activeFilterCount,
  Alert,
  Badge,
  Button,
  Card,
  Dialog,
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
} from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { FilterBar } from '@/shared/ui/FilterBar';
import { useHrLookups } from './_data';

/**
 * «دعوات تفعيل الحسابات» [EP §3; HR §3.1; DECISIONS §49]: HR invites employees (one, several, or an Excel file), copies a
 * link to send it itself, follows each invitation's state and history, re-sends or cancels. The API decides who may.
 */
interface InvitationRow {
  _id: string;
  employeeId: string;
  employee: { fullNameAr: string; employeeNumber: string; departmentId: string; workEmail: string } | null;
  state: HrInvitationState;
  live: boolean;
  sentAt: string;
  sendCount: number;
  openedAt?: string;
  activatedAt?: string;
  cancelledAt?: string;
  cancelReason?: string;
  expiresAt: string;
  delivery: string | null;
  createdByName?: string;
}
interface InvitationList {
  items: InvitationRow[];
  total: number;
  counts: Record<HrInvitationState, number>;
}
export interface IssuedLink {
  invitationId: string;
  employeeId: string;
  fullNameAr: string;
  link: string;
  expiresAt: string;
  delivery: string;
}
export interface InviteAnswer {
  created: IssuedLink[];
  skipped: { employeeId: string; fullNameAr?: string; reason: string; reasonAr: string }[];
}

const STATE_TONE: Record<HrInvitationState, 'blue' | 'amber' | 'green' | 'slate' | 'red'> = {
  sent: 'blue',
  opened: 'amber',
  activated: 'green',
  expired: 'red',
  cancelled: 'slate',
};

export function InvitationsPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { formatDateTime } = usePrefs();
  const lk = useHrLookups();
  const qc = useQueryClient();
  const toast = useToast();
  const [state, setState] = useState<HrInvitationState | ''>('');
  const [q, setQ] = useState('');
  const [sendOpen, setSendOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [answer, setAnswer] = useState<InviteAnswer | null>(null);
  const [historyOf, setHistoryOf] = useState<string | null>(null);
  const [cancelOf, setCancelOf] = useState<InvitationRow | null>(null);
  const params = new URLSearchParams({ limit: '100', ...(state ? { state } : {}), ...(q ? { q } : {}) });
  const list = useQuery({
    queryKey: ['hr-invitations', state, q],
    queryFn: () => get<InvitationList>(`/hr/invitations?${params}`),
  });
  const canCreate = can('hr.invitations', 'create');
  const canEdit = can('hr.invitations', 'edit');
  const refresh = () => qc.invalidateQueries({ queryKey: ['hr-invitations'] });
  const resend = useMutation({
    mutationFn: (id: string) => post<IssuedLink>(`/hr/invitations/${id}/resend`),
    onSuccess: (r) => {
      refresh();
      setAnswer({ created: [r], skipped: [] });
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <>
      <PageHeader
        title={t('hr.invitations.title')}
        subtitle={t('hr.invitations.hint')}
        actions={
          canCreate && (
            <>
              <Button onClick={() => setSendOpen(true)}>{t('hr.invitations.send')}</Button>
              {can('hr.employees', 'create') && (
                <Button variant="secondary" onClick={() => setImportOpen(true)}>
                  {t('hr.invitations.import')}
                </Button>
              )}
            </>
          )
        }
      />
      <Card>
        <FilterBar
          className="mb-3 grid gap-2 sm:grid-cols-2"
          active={activeFilterCount({ state, q })}
          onClear={() => {
            setState('');
            setQ('');
          }}
        >
          <Input
            aria-label={t('actions.search')}
            placeholder={t('hr.invitations.searchHint')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <Select
            aria-label={t('common.status')}
            value={state}
            onChange={(e) => setState(e.target.value as HrInvitationState | '')}
          >
            <option value="">
              {t('common.status')}: {t('common.all')}
            </option>
            {HR_INVITATION_STATES.map((s) => (
              <option key={s} value={s}>
                {`${t(`hr.invitations.states.${s}`)} (${list.data?.counts[s] ?? 0})`}
              </option>
            ))}
          </Select>
        </FilterBar>
        {list.isError ? (
          <QueryError error={list.error} onRetry={() => list.refetch()} />
        ) : list.isLoading ? (
          <Spinner />
        ) : !list.data?.items.length ? (
          <EmptyState
            title={t('hr.invitations.empty')}
            hint={canCreate ? t('hr.invitations.emptyHint') : undefined}
          />
        ) : (
          <Table
            head={[
              t('hr.employee'),
              t('common.status'),
              t('hr.invitations.sentAt'),
              t('hr.invitations.expiresAt'),
              t('hr.invitations.mail'),
              t('common.actions'),
            ]}
          >
            {list.data.items.map((r) => (
              <tr key={r._id}>
                <Td className="md:min-w-52">
                  {r.employee ? (
                    <Link
                      to={`/hr/employees/${r.employeeId}`}
                      className="font-medium text-brand-800 hover:underline"
                    >
                      {r.employee.fullNameAr}
                    </Link>
                  ) : (
                    '—'
                  )}
                  {r.employee && (
                    <div className="text-xs text-slate-500">
                      {`${r.employee.employeeNumber} · ${lk.deptName(r.employee.departmentId)}`}
                      <div className="break-all" dir="ltr">
                        {r.employee.workEmail}
                      </div>
                    </div>
                  )}
                </Td>
                <Td>
                  <Badge tone={STATE_TONE[r.state]}>{t(`hr.invitations.states.${r.state}`)}</Badge>
                  {r.sendCount > 1 && (
                    <div className="text-xs text-slate-500">
                      {t('hr.invitations.sendCount', { n: r.sendCount })}
                    </div>
                  )}
                  {r.openedAt && (
                    <div className="text-xs text-slate-500">
                      {t('hr.invitations.openedOn', { date: formatDateTime(r.openedAt) })}
                    </div>
                  )}
                  {r.activatedAt && (
                    <div className="text-xs text-slate-500">
                      {t('hr.invitations.activatedOn', { date: formatDateTime(r.activatedAt) })}
                    </div>
                  )}
                  {r.cancelReason && <div className="text-xs text-slate-500">{r.cancelReason}</div>}
                </Td>
                <Td className="tabular text-xs">{formatDateTime(r.sentAt)}</Td>
                <Td className="tabular text-xs">{r.live ? formatDateTime(r.expiresAt) : '—'}</Td>
                <Td className="text-xs">{r.delivery ? t(`hr.invitations.delivery.${r.delivery}`) : '—'}</Td>
                <Td>
                  <div className="flex flex-wrap gap-1">
                    <Button variant="ghost" onClick={() => setHistoryOf(r._id)}>
                      {t('hr.invitations.history')}
                    </Button>
                    {canEdit && r.live && (
                      <>
                        <Button
                          variant="secondary"
                          loading={resend.isPending && resend.variables === r._id}
                          onClick={() => resend.mutate(r._id)}
                        >
                          {t('hr.invitations.resend')}
                        </Button>
                        <Button variant="ghost" onClick={() => setCancelOf(r)}>
                          {t('hr.invitations.cancel')}
                        </Button>
                      </>
                    )}
                  </div>
                </Td>
              </tr>
            ))}
          </Table>
        )}
        <p className="mt-3 text-xs text-slate-500">{t('hr.invitations.copyHint')}</p>
      </Card>

      {sendOpen && (
        <SendDialog
          onClose={() => setSendOpen(false)}
          onSent={(r) => {
            setSendOpen(false);
            refresh();
            setAnswer(r);
          }}
        />
      )}
      {importOpen && (
        <ImportDialog
          onClose={() => setImportOpen(false)}
          onImported={(r) => {
            setImportOpen(false);
            refresh();
            qc.invalidateQueries({ queryKey: ['employees'] });
            if (r) setAnswer(r);
          }}
        />
      )}
      {answer && <InviteResultDialog answer={answer} onClose={() => setAnswer(null)} />}
      {historyOf && <HistoryDialog id={historyOf} onClose={() => setHistoryOf(null)} />}
      {cancelOf && (
        <CancelDialog
          row={cancelOf}
          onClose={() => setCancelOf(null)}
          onDone={() => {
            setCancelOf(null);
            refresh();
            toast(t('hr.invitations.cancelled'));
          }}
        />
      )}
    </>
  );
}

/**
 * The links of the invitations just made or re-sent, with «نسخ الرابط» (§49): the server gives each link once; copying
 * it is recorded in the invitation's history (without the link). Also used from the employee file and the new-employee form.
 */
export function InviteResultDialog({ answer, onClose }: { answer: InviteAnswer; onClose: () => void }) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const toast = useToast();
  const [copied, setCopied] = useState<Set<string>>(new Set());
  const copy = async (c: IssuedLink) => {
    try {
      await navigator.clipboard.writeText(c.link);
      setCopied((s) => new Set(s).add(c.invitationId));
      toast(t('hr.invitations.copied'));
      await post(`/hr/invitations/${c.invitationId}/link-copied`).catch(() => undefined);
    } catch {
      toast(t('hr.invitations.copyFailed'), 'error');
    }
  };
  return (
    <Dialog open onClose={onClose} title={t('hr.invitations.resultTitle')}>
      <div className="space-y-3">
        {answer.created.length > 0 && (
          <Alert kind="success">{t('hr.invitations.created', { n: answer.created.length })}</Alert>
        )}
        <ul className="space-y-3">
          {answer.created.map((c) => (
            <li key={c.invitationId} className="rounded-lg border border-slate-200 p-3">
              <div className="font-medium">{c.fullNameAr}</div>
              <div className="text-xs text-slate-500">
                {`${t(`hr.invitations.delivery.${c.delivery}`)} · ${t('hr.invitations.expiresOn', { date: formatDateTime(c.expiresAt) })}`}
              </div>
              <code dir="ltr" className="mt-2 block break-all rounded bg-slate-100 px-2 py-1.5 text-xs">
                {c.link}
              </code>
              <Button variant="secondary" className="mt-2 w-full sm:w-auto" onClick={() => copy(c)}>
                <Copy className="size-4" aria-hidden />
                {copied.has(c.invitationId) ? t('hr.invitations.copiedShort') : t('hr.invitations.copyLink')}
              </Button>
            </li>
          ))}
        </ul>
        {answer.skipped.length > 0 && (
          <Alert kind="warning">
            {t('hr.invitations.skipped', { n: answer.skipped.length })}
            <ul className="mt-1 list-disc ps-5">
              {answer.skipped.map((s) => (
                <li key={s.employeeId}>{`${s.fullNameAr ?? '—'}: ${s.reasonAr}`}</li>
              ))}
            </ul>
          </Alert>
        )}
        {answer.created.some((c) => c.delivery !== 'sent') && (
          <Alert kind="info">{t('hr.invitations.devOutboxHint')}</Alert>
        )}
        <p className="text-xs text-slate-500">{t('hr.invitations.onceHint')}</p>
        <FormActions>
          <Button onClick={onClose}>{t('actions.close')}</Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

interface Candidate {
  _id: string;
  fullNameAr: string;
  employeeNumber: string;
  departmentId: string;
  workEmail: string;
  account: 'none' | 'awaiting' | 'temporary';
}

function SendDialog({ onClose, onSent }: { onClose: () => void; onSent: (r: InviteAnswer) => void }) {
  const { t } = useTranslation();
  const lk = useHrLookups();
  const [q, setQ] = useState('');
  const [dept, setDept] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const params = new URLSearchParams({ ...(q ? { q } : {}), ...(dept ? { departmentId: dept } : {}) });
  const cands = useQuery({
    queryKey: ['hr-invitations', 'candidates', q, dept],
    queryFn: () => get<{ items: Candidate[] }>(`/hr/invitations/candidates?${params}`),
  });
  const send = useMutation({
    mutationFn: () => post<InviteAnswer>('/hr/invitations', { employeeIds: [...picked] }),
    onSuccess: onSent,
  });
  const items = cands.data?.items ?? [];
  const toggle = (id: string) =>
    setPicked((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <Dialog open onClose={onClose} title={t('hr.invitations.send')}>
      <div className="space-y-3">
        <p className="text-sm text-slate-600">{t('hr.invitations.sendHint')}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <Input
            placeholder={t('hr.invitations.searchHint')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <Select value={dept} onChange={(e) => setDept(e.target.value)}>
            <option value="">
              {t('admin.users.department')}: {t('common.all')}
            </option>
            {lk.departments.map((d) => (
              <option key={d._id} value={d._id}>
                {d.nameAr}
              </option>
            ))}
          </Select>
        </div>
        {cands.isError ? (
          <QueryError error={cands.error} onRetry={() => cands.refetch()} />
        ) : cands.isLoading ? (
          <Spinner />
        ) : !items.length ? (
          <EmptyState title={t('hr.invitations.noCandidates')} />
        ) : (
          <>
            <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                className="size-5"
                checked={items.every((c) => picked.has(c._id))}
                onChange={(e) => setPicked(e.target.checked ? new Set(items.map((c) => c._id)) : new Set())}
              />
              {t('hr.invitations.pickAll', { n: items.length })}
            </label>
            <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
              {items.map((c) => (
                <li key={c._id}>
                  <label className="flex min-h-11 cursor-pointer items-start gap-3 px-3 py-2">
                    <input
                      type="checkbox"
                      className="mt-1 size-5"
                      checked={picked.has(c._id)}
                      onChange={() => toggle(c._id)}
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">{c.fullNameAr}</span>
                      <span className="block text-xs text-slate-500">{`${c.employeeNumber} · ${lk.deptName(c.departmentId)}`}</span>
                      <span className="block break-all text-xs text-slate-500" dir="ltr">
                        {c.workEmail}
                      </span>
                      {c.account === 'temporary' && (
                        <span className="block text-xs text-amber-700">
                          {t('hr.invitations.voidsTemporary')}
                        </span>
                      )}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </>
        )}
        {send.isError && <Alert kind="error">{errorMessage(send.error)}</Alert>}
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button disabled={!picked.size} loading={send.isPending} onClick={() => send.mutate()}>
            {t('hr.invitations.sendN', { n: picked.size })}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

interface ImportAnswer {
  rows: number;
  valid: number;
  imported: number;
  errors: { row: number; errors: string[] }[];
  invitations?: InviteAnswer;
}

function ImportDialog({
  onClose,
  onImported,
}: {
  onClose: () => void;
  onImported: (r: InviteAnswer | null) => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const [b64, setB64] = useState('');
  const [invite, setInvite] = useState(true);
  const [result, setResult] = useState<ImportAnswer | null>(null);
  const run = useMutation({
    mutationFn: (dryRun: boolean) =>
      post<ImportAnswer>('/hr/invitations/import', { fileBase64: b64, dryRun, invite }),
    onSuccess: (r) => {
      setResult(r);
      if (r.imported) {
        toast(t('hr.invitations.importDone', { n: r.imported }));
        onImported(r.invitations ?? null);
      }
    },
  });
  const pick = async (file?: File) => {
    if (!file) return;
    const buf = new Uint8Array(await file.arrayBuffer());
    let s = '';
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    setB64(btoa(s));
    setResult(null);
  };
  const template = async () => {
    try {
      const res = await apiFetch<Response>('/hr/invitations/import/template', { raw: true });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(await res.blob());
      a.download = 'employees-invitations-template.xlsx';
      a.click();
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };
  return (
    <Dialog open onClose={onClose} title={t('hr.invitations.import')}>
      <div className="space-y-3">
        <p className="text-sm text-slate-600">{t('hr.invitations.importHint')}</p>
        <Button variant="secondary" className="w-full sm:w-auto" onClick={template}>
          {t('hr.invitations.template')}
        </Button>
        <Field label={t('hr.invitations.file')}>
          <input
            type="file"
            accept=".xlsx"
            className="block min-h-11 w-full text-sm"
            onChange={(e) => pick(e.target.files?.[0])}
          />
        </Field>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-5"
            checked={invite}
            onChange={(e) => setInvite(e.target.checked)}
          />
          {t('hr.invitations.inviteImported')}
        </label>
        {result && (
          <Alert kind={result.errors.length ? 'warning' : 'success'}>
            {t('hr.invitations.importSummary', { rows: result.rows, valid: result.valid })}
            {result.errors.length > 0 && <div className="mt-1">{t('hr.invitations.importNothing')}</div>}
            <ul className="mt-1 list-disc ps-5">
              {result.errors.map((e) => (
                <li
                  key={e.row}
                >{`${t('hr.invitations.row', { n: e.row })}: ${e.errors.join(t('common.listSeparator'))}`}</li>
              ))}
            </ul>
          </Alert>
        )}
        {run.isError && <Alert kind="error">{errorMessage(run.error)}</Alert>}
        <FormActions>
          <Button variant="secondary" disabled={!b64 || run.isPending} onClick={() => run.mutate(true)}>
            {t('hr.invitations.check')}
          </Button>
          <Button
            disabled={!b64 || run.isPending || !result || result.errors.length > 0 || result.imported > 0}
            onClick={() => run.mutate(false)}
          >
            {t('hr.invitations.run')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

interface Detail extends InvitationRow {
  history: { type: string; at: string; actorName?: string; meta: { delivery?: string; reason?: string } }[];
}

function HistoryDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const d = useQuery({
    queryKey: ['hr-invitations', 'detail', id],
    queryFn: () => get<Detail>(`/hr/invitations/${id}`),
  });
  return (
    <Dialog open onClose={onClose} title={t('hr.invitations.historyTitle')}>
      {d.isError ? (
        <QueryError error={d.error} onRetry={() => d.refetch()} />
      ) : !d.data ? (
        <Spinner />
      ) : (
        <div className="space-y-3">
          <div>
            <div className="font-medium">{d.data.employee?.fullNameAr}</div>
            <Badge tone={STATE_TONE[d.data.state]}>{t(`hr.invitations.states.${d.data.state}`)}</Badge>
          </div>
          <ol className="space-y-2 border-s-2 border-slate-200 ps-4">
            {d.data.history.map((h, i) => (
              <li key={i} className="text-sm">
                <div className="font-medium">{t(`hr.invitations.events.${h.type}`)}</div>
                <div className="text-xs text-slate-500">
                  {[
                    formatDateTime(h.at),
                    h.actorName,
                    h.meta.delivery && t(`hr.invitations.delivery.${h.meta.delivery}`),
                    h.meta.reason,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              </li>
            ))}
          </ol>
          <FormActions>
            <Button onClick={onClose}>{t('actions.close')}</Button>
          </FormActions>
        </div>
      )}
    </Dialog>
  );
}

function CancelDialog({
  row,
  onClose,
  onDone,
}: {
  row: InvitationRow;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const m = useMutation({
    mutationFn: () =>
      post(`/hr/invitations/${row._id}/cancel`, reason.trim() ? { reason: reason.trim() } : {}),
    onSuccess: onDone,
  });
  return (
    <Dialog open onClose={onClose} title={t('hr.invitations.cancelTitle')}>
      <div className="space-y-3">
        <p className="text-sm">{t('hr.invitations.cancelHint', { name: row.employee?.fullNameAr ?? '' })}</p>
        <Field label={t('hr.invitations.cancelReason')}>
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.back')}
          </Button>
          <Button variant="danger" loading={m.isPending} onClick={() => m.mutate()}>
            {t('hr.invitations.cancel')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

/** «إرسال دعوة تفعيل» from the employee file (§49). */
export function InviteEmployeeButton({ employeeId }: { employeeId: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [answer, setAnswer] = useState<InviteAnswer | null>(null);
  const m = useMutation({
    mutationFn: () => post<InviteAnswer>('/hr/invitations', { employeeIds: [employeeId] }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['hr-invitations'] });
      if (r.created.length) setAnswer(r);
      else toast(r.skipped[0]?.reasonAr ?? t('common.error'), 'info');
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <>
      <Button variant="secondary" loading={m.isPending} onClick={() => m.mutate()}>
        {t('hr.invitations.inviteOne')}
      </Button>
      {answer && <InviteResultDialog answer={answer} onClose={() => setAnswer(null)} />}
    </>
  );
}
