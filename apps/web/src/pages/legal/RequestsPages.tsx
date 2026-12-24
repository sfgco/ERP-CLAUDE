import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { legalRequestInputSchema } from '@eayni/shared';
import { get, post } from '@/lib/api';
import { Alert, Badge, Button, Card, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Td, Textarea, activeFilterCount } from '@/shared/ui';
import { PdfButton } from '@/shared/ui/PdfButton';
import { FilterBar } from '@/shared/ui/FilterBar';
import { FILTER_CARD } from '../_phone';
import { useToast } from '@/shared/ui/Toast';
import { FilesInput, Row, type Picked } from '../procurement/_ui';
import { query, useLegalMeta, type LegalFull, type LegalList } from './_data';
import { unbrokenNumber } from './_form';
import { Day, DeliveryBadge, FileList, LegalNumber, LegalTable, Ltr, StateBadges, VersionTag, When, WithNumbers, useLegalRefusal } from './_ui';
import { LegalRequestActions } from './RequestActions';

const FILTERS = ['q', 'number', 'departmentId', 'type', 'state', 'priority', 'from', 'to', 'open', 'mine'] as const;

/**
 * «الطلبات القانونية» [LEG §1, §1.8; DECISIONS §33 d]: Legal sees the requests of the four departments; a sender sees his
 * own and a department manager his department's («كل قسم فقط يظهر له خانته»). Search and filters are the archive.
 */
export function LegalRequestsPage() {
  const { t } = useTranslation();
  const meta = useLegalMeta();
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useState(1);
  const filters = Object.fromEntries(FILTERS.map((k) => [k, params.get(k) ?? ''])) as Record<(typeof FILTERS)[number], string>;
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
    setPage(1);
  };
  const q = useQuery({
    queryKey: ['legal', 'requests', filters, page],
    queryFn: () => get<LegalList>(`/legal/requests${query({ ...filters, page, limit: 25 })}`),
    enabled: !!meta.data?.place,
  });
  if (meta.isLoading) return <Spinner />;
  if (meta.isError) return <QueryError error={meta.error} onRetry={() => meta.refetch()} />;
  const m = meta.data!;
  if (!m.place) return <EmptyState title={m.noPlaceAr ?? ''} />;
  return (
    <>
      <PageHeader
        title={t('legal.requests.title')}
        subtitle={m.officer ? t('legal.requests.subtitleLegal') : t('legal.requests.subtitleDepartment')}
        actions={
          m.canSend ? (
            <Link to="/legal/requests/new">
              <Button>{t('legal.requests.new')}</Button>
            </Link>
          ) : undefined
        }
      />
      {q.data && (
        <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {m.states.map((s) => (
            <button key={s.code} type="button" onClick={() => set('state', filters.state === s.code ? '' : s.code)} className={`min-h-11 rounded-lg border px-3 py-2 text-start ${filters.state === s.code ? 'border-brand-500 bg-brand-50' : 'border-slate-200 bg-white'}`}>
              <div className="text-xs text-slate-500">{s.labelAr}</div>
              <div className="tabular text-lg font-semibold text-slate-900">{q.data.counts[s.code] ?? 0}</div>
            </button>
          ))}
        </div>
      )}
      {/* On a phone the filters fold behind the filter button [DECISIONS §46 M1, M9]; a state picked from the tiles above counts and
          the sheet's "clear" clears it, as M2's rule says. From `md` up the card as it was. */}
      <Card className={FILTER_CARD}>
        <FilterBar
          active={activeFilterCount(filters)}
          onClear={() => {
            setParams(new URLSearchParams(), { replace: true });
            setPage(1);
          }}
        >
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <Input placeholder={t('legal.requests.search')} value={filters.q} onChange={(e) => set('q', e.target.value)} />
            <Input placeholder={t('legal.fields.number')} value={filters.number} onChange={(e) => set('number', e.target.value)} dir="ltr" />
            {m.officer && (
              <Select value={filters.departmentId} onChange={(e) => set('departmentId', e.target.value)} aria-label={t('legal.fields.department')}>
                <option value="">{t('legal.requests.allDepartments')}</option>
                {m.departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.nameAr}
                  </option>
                ))}
              </Select>
            )}
            <Select value={filters.type} onChange={(e) => set('type', e.target.value)} aria-label={t('legal.fields.type')}>
              <option value="">{t('legal.requests.allTypes')}</option>
              {m.types.map((x) => (
                <option key={x.code} value={x.code}>
                  {x.labelAr}
                </option>
              ))}
            </Select>
            <Select value={filters.priority} onChange={(e) => set('priority', e.target.value)} aria-label={t('legal.fields.priority')}>
              <option value="">{t('legal.requests.allPriorities')}</option>
              {m.priorities.map((x) => (
                <option key={x.code} value={x.code}>
                  {x.labelAr}
                </option>
              ))}
            </Select>
            <Field label={t('legal.requests.from')}>
              <Input type="date" value={filters.from} onChange={(e) => set('from', e.target.value)} />
            </Field>
            <Field label={t('legal.requests.to')}>
              <Input type="date" value={filters.to} onChange={(e) => set('to', e.target.value)} />
            </Field>
          </div>
          <div className="mt-2 flex flex-wrap gap-2 text-sm">
            {(['open', 'mine'] as const).map((k) => (
              <label key={k} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 px-3">
                <input type="checkbox" checked={filters[k] === 'true'} onChange={(e) => set(k, e.target.checked ? 'true' : '')} />
                {t(`legal.requests.only.${k}`)}
              </label>
            ))}
          </div>
        </FilterBar>
      </Card>
      <div className="mt-4">
        {q.isError ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : q.isLoading || !q.data ? (
          <Spinner />
        ) : !q.data.items.length ? (
          <EmptyState title={t('legal.requests.empty')} />
        ) : (
          <>
            <p className="mb-2 text-sm text-slate-600">{t('legal.requests.total', { n: q.data.total })}</p>
            <ul className="space-y-2 md:hidden">
              {q.data.items.map((r) => (
                <li key={r._id}>
                  <Link to={`/legal/requests/${r._id}`} className="block rounded-lg border border-slate-200 bg-white p-3 hover:bg-slate-50">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <LegalNumber value={r.number} className="text-sm" />
                      <StateBadges r={r} />
                    </div>
                    <div className="mt-1 font-medium text-slate-900">{r.title}</div>
                    <div className="mt-1 text-xs text-slate-500">
                      <bdi>{r.departmentNameAr}</bdi> — <bdi>{r.requesterNameAr}</bdi> — <Day at={r.sentAt} />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="hidden md:block">
              <LegalTable head={[t('legal.fields.number'), t('legal.fields.title'), t('legal.fields.type'), t('legal.fields.department'), t('legal.fields.requester'), t('legal.fields.sentAt'), t('legal.fields.state'), t('legal.fields.lastReplyAt')]}>
                {q.data.items.map((r) => (
                  <tr key={r._id} className="hover:bg-slate-50">
                    <Td>
                      <LegalNumber value={r.number} to={`/legal/requests/${r._id}`} />
                    </Td>
                    <Td>{r.title}</Td>
                    <Td>{r.type === 'other' && r.typeOther ? `${r.typeAr} — ${r.typeOther}` : r.typeAr}</Td>
                    <Td>{r.departmentNameAr}</Td>
                    <Td>{r.requesterNameAr}</Td>
                    <Td>
                      <Day at={r.sentAt} />
                    </Td>
                    <Td>
                      <StateBadges r={r} />
                    </Td>
                    <Td>
                      <Day at={r.lastReplyAt} />
                    </Td>
                  </tr>
                ))}
              </LegalTable>
            </div>
            <div className="mt-3 flex items-center justify-between">
              <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                {t('legal.common.previous')}
              </Button>
              <span className="text-sm text-slate-600">{t('legal.requests.page', { page, pages: Math.max(1, Math.ceil(q.data.total / q.data.limit)) })}</span>
              <Button variant="secondary" disabled={page * q.data.limit >= q.data.total} onClick={() => setPage(page + 1)}>
                {t('legal.common.next')}
              </Button>
            </div>
          </>
        )}
      </div>
    </>
  );
}

/** «طلب قانوني جديد» [LEG §2]: the number, department, name and date are the system's; the sender fills the rest. */
export function LegalNewRequestPage() {
  const { t } = useTranslation();
  const meta = useLegalMeta();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState({ type: '', typeOther: '', title: '', details: '', priority: 'normal' });
  const [files, setFiles] = useState<Picked[]>([]);
  const body = { ...form, typeOther: form.type === 'other' ? form.typeOther : undefined, attachmentIds: files.map((f) => f.attachmentId) };
  const { errors, refusal, refused, clearBanner } = useLegalRefusal(legalRequestInputSchema, body);
  const send = useMutation({
    mutationFn: () => post<LegalFull & { mail: { delivery: string; deliveryAr: string } }>('/legal/requests', body),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['legal'] });
      toast(t('legal.new.sent', { number: r.number, mail: r.mail.deliveryAr }));
      navigate(`/legal/requests/${r._id}`);
    },
    onError: refused,
  });
  if (meta.isLoading) return <Spinner />;
  if (meta.isError) return <QueryError error={meta.error} onRetry={() => meta.refetch()} />;
  const m = meta.data!;
  if (!m.canSend) return <EmptyState title={m.cannotSendAr ?? ''} />;
  const set = (k: keyof typeof form, v: string) => setForm({ ...form, [k]: v });
  return (
    <>
      <PageHeader title={t('legal.new.title')} subtitle={t('legal.new.subtitle')} />
      <Card>
        <div className="mb-3 grid grid-cols-1 gap-x-6 sm:grid-cols-2">
          <Row label={t('legal.fields.number')}>{t('legal.new.numberAuto')}</Row>
          <Row label={t('legal.fields.department')}>{m.senderDepartmentNameAr}</Row>
          <Row label={t('legal.fields.requester')}>
            <bdi data-legal-requester>{m.userNameAr}</bdi>
          </Row>
          <Row label={t('legal.fields.sentAt')}>
            <Day at={new Date()} />
          </Row>
        </div>
        {refusal && <Alert kind="error">{refusal}</Alert>}
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            clearBanner();
            send.mutate();
          }}
        >
          <Field label={t('legal.fields.type')} error={errors.type} required>
            <Select value={form.type} onChange={(e) => set('type', e.target.value)}>
              <option value="">{t('legal.new.chooseType')}</option>
              {m.types.map((x) => (
                <option key={x.code} value={x.code}>
                  {x.labelAr}
                </option>
              ))}
            </Select>
          </Field>
          {form.type === 'other' && (
            <Field label={t('legal.fields.typeOther')} error={errors.typeOther} required>
              <Input value={form.typeOther} onChange={(e) => set('typeOther', e.target.value)} maxLength={120} />
            </Field>
          )}
          <Field label={t('legal.fields.title')} error={errors.title} required>
            <Input value={form.title} onChange={(e) => set('title', e.target.value)} maxLength={200} />
          </Field>
          <Field label={t('legal.fields.details')} error={errors.details} required>
            <Textarea rows={6} value={form.details} onChange={(e) => set('details', e.target.value)} />
          </Field>
          <Field label={t('legal.fields.attachments')} error={errors.attachmentIds}>
            <FilesInput files={files} onChange={setFiles} />
          </Field>
          <Field label={t('legal.fields.priority')} error={errors.priority} required>
            <Select value={form.priority} onChange={(e) => set('priority', e.target.value)}>
              {m.priorities.map((x) => (
                <option key={x.code} value={x.code}>
                  {x.labelAr}
                </option>
              ))}
            </Select>
          </Field>
          <p className="text-sm text-slate-600">{t('legal.new.sendHint')}</p>
          <FormActions className="md:justify-start">
            <Button type="submit" loading={send.isPending}>
              {t('legal.new.send')}
            </Button>
          </FormActions>
        </form>
      </Card>
    </>
  );
}

/** The request page [LEG §2, §3]: the request, «الرد القانوني» and the correspondence, «سجل التعديلات», the log. */
export function LegalRequestPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: ['legal', 'request', id], queryFn: () => get<LegalFull>(`/legal/requests/${id}`) });
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  const r = q.data!;
  const replies = r.messages.filter((x) => x.kind === 'representative_reply' || x.kind === 'officer_reply');
  return (
    <>
      <PageHeader title={`${unbrokenNumber(r.number)} — ${r.title}`} subtitle={t('legal.request.subtitle', { department: r.departmentNameAr })} actions={<PdfButton kind="legal.request" id={r._id} />} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title={t('legal.request.sendFields')}>
            <Row label={t('legal.fields.number')}>
              <LegalNumber value={r.number} />
            </Row>
            <Row label={t('legal.fields.department')}>{r.departmentNameAr}</Row>
            <Row label={t('legal.fields.requester')}>{r.requesterNameAr}</Row>
            <Row label={t('legal.fields.sentAt')}>
              <When at={r.sentAt} />
            </Row>
            <Row label={t('legal.fields.type')}>{r.type === 'other' && r.typeOther ? `${r.typeAr} — ${r.typeOther}` : r.typeAr}</Row>
            <Row label={t('legal.fields.title')}>{r.title}</Row>
            <Row label={t('legal.fields.priority')}>{r.priorityAr}</Row>
            <Row label={t('legal.fields.version')}>{r.version}</Row>
            {r.replyToken && (
              <Row label={t('legal.fields.replyToken')}>
                <bdi dir="ltr" className="whitespace-nowrap font-mono">
                  {r.replyToken}
                </bdi>
              </Row>
            )}
            <div className="mt-3">
              <div className="mb-1 text-sm text-slate-500">{t('legal.fields.details')}</div>
              <p className="whitespace-pre-wrap text-sm text-slate-900">{r.details}</p>
            </div>
            <div className="mt-3">
              <div className="mb-1 text-sm text-slate-500">{t('legal.fields.attachments')}</div>
              <FileList files={r.attachments} />
            </div>
          </Card>
          <Card title={t('legal.request.followFields')}>
            <Row label={t('legal.fields.state')}>
              <StateBadges r={r} />
            </Row>
            <Row label={t('legal.fields.receivedAt')}>
              {!r.firstReplyAt ? (
                t('legal.request.noReplyYet')
              ) : r.lastReplyAt && r.lastReplyAt !== r.firstReplyAt ? (
                <>
                  {t('legal.request.firstReply')} <When at={r.firstReplyAt} /> — {t('legal.request.lastReply')} <When at={r.lastReplyAt} />
                </>
              ) : (
                <When at={r.firstReplyAt} />
              )}
            </Row>
            <Row label={t('legal.fields.replyCount')}>{r.replyCount}</Row>
            {r.completedAt && (
              <Row label={t('legal.fields.completedAt')}>
                <When at={r.completedAt} />
              </Row>
            )}
          </Card>
          <Card title={t('legal.request.replies')}>
            {!replies.length ? (
              <p className="text-sm text-slate-500">{t('legal.request.noReplyYet')}</p>
            ) : (
              <ol className="space-y-3">
                {replies.map((x) => (
                  <li key={x._id} className="rounded-lg border border-slate-200 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span className="font-medium text-slate-900">{x.kindAr}</span>
                      <span className="text-xs text-slate-500" data-legal-meta>
                        {x.kind === 'officer_reply' ? <bdi>{x.byNameAr}</bdi> : <Ltr>{x.from}</Ltr>} — <When at={x.at} /> — <VersionTag n={x.version} />
                      </span>
                    </div>
                    {x.attachedManually && <Badge tone="amber">{t('legal.request.attachedManually', { name: x.byNameAr })}</Badge>}
                    <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-800">
                      <WithNumbers text={x.bodyText} />
                    </p>
                    <div className="mt-2">
                      <FileList files={x.attachments} />
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Card>
          <Card title={t('legal.request.versions')}>
            <ol className="space-y-3">
              {r.versions.map((v) => (
                <li key={v.version} className="rounded-lg border border-slate-200 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span className="font-medium text-slate-900">
                      <VersionTag n={v.version} /> {v.current && <Badge tone="green">{t('legal.request.current')}</Badge>}
                    </span>
                    <span className="text-xs text-slate-500">
                      <bdi>{v.byNameAr}</bdi> — <When at={v.at} />
                    </span>
                  </div>
                  {v.changeNote && (
                    <p className="mt-1 text-sm text-slate-700">
                      <span className="text-slate-500">{t('legal.fields.changeNote')}: </span>
                      {v.changeNote}
                    </p>
                  )}
                  <details className="mt-2 text-sm">
                    <summary className="cursor-pointer text-brand-700 max-md:py-3">{t('legal.request.versionContent')}</summary>
                    <div className="mt-2 space-y-1">
                      <Row label={t('legal.fields.type')}>{v.type === 'other' && v.typeOther ? `${v.typeAr} — ${v.typeOther}` : v.typeAr}</Row>
                      <Row label={t('legal.fields.title')}>{v.title}</Row>
                      <Row label={t('legal.fields.priority')}>{v.priorityAr}</Row>
                      <p className="whitespace-pre-wrap text-slate-800">{v.details}</p>
                    </div>
                  </details>
                  <div className="mt-2">
                    <FileList files={v.attachments} />
                  </div>
                </li>
              ))}
            </ol>
          </Card>
          <Card title={t('legal.request.correspondence')}>
            <ol className="space-y-2">
              {r.messages.map((x) => (
                <li key={x._id} className="border-s-2 border-slate-200 ps-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-slate-900">{x.kindAr}</span>
                    <DeliveryBadge delivery={x.delivery} label={x.deliveryAr} />
                    <span className="text-xs text-slate-500">
                      <When at={x.at} /> — <VersionTag n={x.version} />
                    </span>
                  </div>
                  {x.direction === 'out' && x.to.length > 0 && (
                    <div className="text-xs text-slate-500">
                      <Ltr>{x.to.join(', ')}</Ltr>
                    </div>
                  )}
                  {x.error && <div className="text-xs text-red-700">{x.error}</div>}
                  <div className="break-words text-xs text-slate-600">
                    <WithNumbers text={x.subject} />
                  </div>
                </li>
              ))}
            </ol>
          </Card>
        </div>
        <div className="space-y-4">
          <LegalRequestActions r={r} />
          <Card title={t('legal.request.log')}>
            <ol className="space-y-2 text-sm">
              {r.events.map((e, i) => (
                <li key={i} className="border-s-2 border-slate-200 ps-3">
                  <div className="font-medium text-slate-800">
                    {e.labelAr}
                    {(e.from || e.to) && <span className="ms-2 text-xs font-normal text-slate-500">{[e.from, e.to].filter(Boolean).join(' ← ')}</span>}
                  </div>
                  <div className="text-xs text-slate-500">
                    <bdi>{e.byNameAr || t('legal.common.system')}</bdi> — <When at={e.at} />
                  </div>
                  {e.note && <div className="whitespace-pre-wrap text-slate-700">{e.note}</div>}
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
    </>
  );
}
