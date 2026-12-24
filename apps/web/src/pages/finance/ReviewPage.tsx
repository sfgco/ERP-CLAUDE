import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ApiError, get, post, put } from '@/lib/api';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, Dialog, Field, Input, PageHeader, QueryError, Select, Spinner, Textarea, FormActions, cx } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { PdfButton } from '@/shared/ui/PdfButton';
import { FileUploader, downloadAttachment } from '@/shared/files/FileUploader';
import { STATE_TONE, finError, sar, type FinCaseAction, type FinCaseFile, type FinCaseLine } from './_data';
import { Money, MoneyInput, Row, TAP, TAP_ROW } from './_ui';
import { PaymentsCard } from './PaymentsPages';

type DraftLine = Omit<FinCaseLine, 'netHalalas' | 'vatHalalas'> & { netHalalas: number | null; vatHalalas: number | null };
const problemsOf = (e: unknown) => (e instanceof ApiError && Array.isArray(e.details) ? (e.details as { message?: string }[]).map((d) => d.message ?? '').filter(Boolean) : []);

/**
 * The file of Finance over one record [FIN §5, §12, §15 steps 3–5]: the department's data read-only, Finance's own
 * figures and classification, who must approve under the authority matrix, and the steps open to the caller. A step
 * the segregation of duties forbids is shown with its reason, never hidden.
 */
export function FinReviewPage() {
  const { t } = useTranslation();
  const { sourceType, id } = useParams();
  const toast = useToast();
  const qc = useQueryClient();
  const { formatDateTime } = usePrefs();
  const base = `/finance/cases/${sourceType}/${id}`;
  const q = useQuery({ queryKey: ['finance', 'case', sourceType, id], queryFn: () => get<FinCaseFile>(base) });
  const [error, setError] = useState<string>();
  const [problems, setProblems] = useState<string[]>([]);
  const [acting, setActing] = useState<FinCaseAction | null>(null);
  const fail = (e: unknown) => {
    setError(finError(e));
    setProblems(problemsOf(e));
  };
  const refresh = (message: string) => {
    toast(message);
    setError(undefined);
    setProblems([]);
    setActing(null);
    qc.invalidateQueries({ queryKey: ['finance'] });
  };
  const take = useMutation({ mutationFn: () => post(`${base}/take`), onSuccess: () => refresh(t('fin.review.taken')), onError: fail });
  const act = useMutation({
    mutationFn: (body: { action: string; reason?: string; note?: string; values: Record<string, unknown> }) => post(`${base}/actions`, body),
    onSuccess: () => refresh(t('fin.review.done')),
    onError: fail,
  });

  if (q.isLoading) return <Spinner />;
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  const c = q.data!;
  const differs = c.figures && typeof c.sourceAmountHalalas === 'number' && c.figures.totalHalalas !== c.sourceAmountHalalas;
  const financeEvents = c.events.filter((e) => !e.type.startsWith('step:'));
  return (
    <>
      <PageHeader
        title={`${c.sourceTypeAr} ${c.number}`}
        subtitle={`${c.title} — ${c.departmentAr}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {/* The review sheet as PDF [DECISIONS §52]: the same file, for the same readers, under the source's number. */}
            <PdfButton kind="finance.case" id={`${c.sourceType}:${c.sourceId}`} />
            <Link to="/finance/inbox">
              <Button variant="secondary">{t('fin.inbox.title')}</Button>
            </Link>
            <Link to={c.sourceType === 'fin_request' ? `/financial-requests/${c.sourceId}` : c.sourceLink}>
              <Button variant="secondary">{t('fin.review.openSource')}</Button>
            </Link>
            {c.can.take && (
              <Button variant="secondary" loading={take.isPending} onClick={() => take.mutate()}>
                {t('fin.review.take')}
              </Button>
            )}
          </div>
        }
      />
      <div className="space-y-4">
        {error && !acting && (
          <Alert kind="error">
            {error}
            {problems.length > 0 && (
              <ul className="mt-1 list-disc ps-5">
                {problems.map((p, i) => (
                  <li key={i}>{p}</li>
                ))}
              </ul>
            )}
          </Alert>
        )}
        <Card
          title={t('fin.review.sectionState')}
          actions={
            <span className="flex flex-wrap gap-1">
              {c.flags.map((f) => (
                <Badge key={f} tone={f === 'review_late' ? 'red' : 'amber'}>
                  {t(`fin.flags.${f}`)}
                </Badge>
              ))}
              <Badge tone={STATE_TONE[c.finState]}>{c.finStateAr}</Badge>
            </span>
          }
        >
          <div className="grid gap-x-8 lg:grid-cols-2">
            <div>
              <Row label={t('fin.review.kind')}>{c.kindAr}</Row>
              {c.stateAr !== c.finStateAr && <Row label={t('fin.inbox.sourceState')}>{c.stateAr}</Row>}
              <Row label={t('fin.inbox.received')}>{formatDateTime(c.receivedAt)}</Row>
              <Row label={t('fin.inbox.reviewer')}>{c.reviewerName || t('fin.inbox.noReviewer')}</Row>
              {c.reviewDueAt && <Row label={t('fin.review.reviewDue')}>{formatDateTime(c.reviewDueAt)}</Row>}
            </div>
            <div>
              <Row label={t('fin.inbox.approver')}>{c.authority.roleAr || '—'}</Row>
              {typeof c.approvedHalalas === 'number' && (
                <Row label={t('fin.review.approvedAmount')}>
                  <Money halalas={c.approvedHalalas} strong />
                </Row>
              )}
              {c.approvedAt && <Row label={t('fin.review.approvedAt')}>{formatDateTime(c.approvedAt)}</Row>}
            </div>
          </div>
          {c.authority.unset && <p className="mt-2 text-xs text-amber-700">{t('fin.review.authorityUnset')}</p>}
          {c.approvalSteps.length > 0 && (
            <ol className="mt-3 space-y-2 text-sm">
              {c.approvalSteps.map((s, i) => (
                <li key={i} className="border-s-2 border-slate-200 ps-3">
                  <div className="font-medium text-slate-800">{t(`fin.review.decisions.${s.decision}`, { defaultValue: s.decision })}</div>
                  <div className="text-xs text-slate-500">
                    {s.byName}
                    {s.at && <> — {formatDateTime(s.at)}</>}
                  </div>
                  {s.note && <div className="text-slate-700">{s.note}</div>}
                </li>
              ))}
            </ol>
          )}
          {c.actions.length > 0 && (
            <div className="mt-4 border-t border-slate-100 pt-3">
              <div className="flex flex-wrap gap-2">
                {c.actions
                  .filter((a) => !a.blockedAr)
                  .map((a) => (
                    <Button
                      key={a.code}
                      variant={a.step === 'approve' ? 'primary' : 'secondary'}
                      onClick={() => {
                        setError(undefined);
                        setProblems([]);
                        setActing(a);
                      }}
                    >
                      {a.labelAr}
                    </Button>
                  ))}
              </div>
              {c.actions
                .filter((a) => a.blockedAr)
                .map((a) => (
                  <p key={a.code} className="mt-2 text-xs text-slate-500">
                    {a.labelAr}: {a.blockedAr}
                  </p>
                ))}
            </div>
          )}
        </Card>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title={t('fin.review.sectionSource')}>
            {c.facts.map((f, i) => (
              <Row key={i} label={f.labelAr}>
                {f.value || '—'}
              </Row>
            ))}
            {c.supplier && (
              <Row label={t('fin.review.registeredSupplier')}>
                <Link className={cx('text-brand-700 hover:underline', TAP)} to={`/finance/parties/${c.supplier.partyId}`}>
                  {c.supplier.name}
                </Link>
                {!c.supplier.vatRegistered && (
                  <Badge tone="slate">
                    <span className="ms-1">{t('fin.review.noVatNumber')}</span>
                  </Badge>
                )}
              </Row>
            )}
          </Card>
          <Card title={t('fin.fields.attachments')}>
            {c.attachments.length === 0 ? (
              <p className="text-sm text-slate-500">{t('fin.request.noAttachments')}</p>
            ) : (
              <ul className="space-y-1">
                {c.attachments.map((a) => (
                  <li key={a.attachmentId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm">
                    <span className="min-w-0 truncate">{a.labelAr}</span>
                    <Button variant="secondary" onClick={() => downloadAttachment(a.attachmentId)}>
                      {t('fin.request.open')}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <Card title={t('fin.review.sectionFigures')}>
          {c.figuresFrom === 'source' ? (
            <>
              <p className="mb-2 text-sm text-slate-600">{t('fin.review.figuresFromSource')}</p>
              <Row label={t('fin.fields.total')}>
                <Money halalas={c.figures?.totalHalalas ?? c.sourceAmountHalalas} strong />
              </Row>
            </>
          ) : c.can.figures ? (
            <FiguresEditor key={`${c.figures?.at ?? 'new'}-${c.supplier?.partyId ?? ''}`} file={c} base={base} onSaved={() => refresh(t('fin.review.figuresSaved'))} />
          ) : c.figures ? (
            <>
              <FiguresTable file={c} />
              <p className="mt-2 text-xs text-slate-500">
                {t('fin.review.enteredBy')}: {c.figures.enteredByName}
                {c.figures.at && <> — {formatDateTime(c.figures.at)}</>}
              </p>
              {differs && (
                <Alert kind="warning">
                  {t('fin.review.differs', { source: sar(c.sourceAmountHalalas), finance: sar(c.figures.totalHalalas) })}
                  {c.figures.differenceReason && <> — {c.figures.differenceReason}</>}
                </Alert>
              )}
            </>
          ) : (
            <p className="text-sm text-slate-500">{c.finState === 'sent' ? t('fin.review.figuresAfterStart') : t('fin.review.noFigures')}</p>
          )}
        </Card>
        {/* FLW-3: an approval-only file closes by itself with its source (the state it had then); a payable one is closed and archived by Finance. */}
        {c.closedAt && <Alert kind="info">{c.closedWithSource ? t('fin.review.closedWithSource', { at: formatDateTime(c.closedAt), state: c.closedWithSource.sourceStateAr }) : t('fin.pay.closed', { at: formatDateTime(c.closedAt) })}</Alert>}
        <PaymentsCard file={c} base={base} onChanged={refresh} />
        {c.completions.length > 0 && (
          <Card title={t('fin.review.completions')}>
            <CompletionList items={c.completions} />
          </Card>
        )}
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title={t('fin.review.sourceLog')}>
            {c.sourceLog.length === 0 ? (
              <p className="text-sm text-slate-500">—</p>
            ) : (
              <ol className="space-y-2 text-sm">
                {c.sourceLog.map((e, i) => (
                  <li key={i} className="border-s-2 border-slate-200 ps-3">
                    <div className="font-medium text-slate-800">{e.labelAr}</div>
                    <div className="text-xs text-slate-500">
                      {e.byName} — {formatDateTime(e.at)}
                    </div>
                    {e.note && <div className="text-slate-700">{e.note}</div>}
                  </li>
                ))}
              </ol>
            )}
          </Card>
          <Card title={t('fin.review.financeLog')}>
            {financeEvents.length === 0 ? (
              <p className="text-sm text-slate-500">—</p>
            ) : (
              <ol className="space-y-2 text-sm">
                {financeEvents.map((e, i) => (
                  <li key={i} className="border-s-2 border-slate-200 ps-3">
                    <div className="font-medium text-slate-800">{t(`fin.review.events.${e.type}`, { defaultValue: e.type })}</div>
                    <div className="text-xs text-slate-500">
                      {e.byName} — {formatDateTime(e.at)}
                    </div>
                    {e.note && <div className="text-slate-700">{e.note}</div>}
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>
      </div>
      {acting && (
        <ActionDialog
          key={acting.code}
          action={acting}
          loading={act.isPending}
          error={error}
          problems={problems}
          onClose={() => setActing(null)}
          onSubmit={(body) => {
            setError(undefined);
            setProblems([]);
            act.mutate({ action: acting.code, ...body });
          }}
        />
      )}
    </>
  );
}

export function CompletionList({ items }: { items: { kind: 'request' | 'answer'; text: string; byName: string; at: string }[] }) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  return (
    <ol className="space-y-2 text-sm">
      {items.map((x, i) => (
        <li key={i} className={`rounded-lg border px-3 py-2 ${x.kind === 'request' ? 'border-amber-200 bg-amber-50' : 'border-slate-200 bg-white'}`}>
          <div className="text-xs text-slate-500">
            {x.kind === 'request' ? t('fin.review.completionRequest') : t('fin.review.completionAnswer')} — {x.byName} — {formatDateTime(x.at)}
          </div>
          <div className="text-slate-800">{x.text}</div>
        </li>
      ))}
    </ol>
  );
}

function FiguresTable({ file }: { file: FinCaseFile }) {
  const { t } = useTranslation();
  const name = (list: { code: string; nameAr: string }[], code: string) => list.find((x) => x.code === code)?.nameAr ?? code;
  return (
    <div className="space-y-2">
      {file.lines.map((l, i) => (
        <div key={i} className="rounded-lg border border-slate-200 p-3 text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="font-medium text-slate-900">{name(file.lists.expenseTypes, l.expenseTypeCode)}</span>
            <Money halalas={l.netHalalas + l.vatHalalas} strong />
          </div>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-slate-500">
            <span>{name(file.lists.taxCategories, l.taxCategory)}</span>
            <span>
              {t('fin.fields.net')}: <span dir="ltr">{sar(l.netHalalas)}</span>
            </span>
            <span>
              {t('fin.fields.vat')}: <span dir="ltr">{sar(l.vatHalalas)}</span>
            </span>
            {l.vatHalalas > 0 && <span>{l.vatRecoverable ? t('fin.review.recoverable') : t('fin.review.notRecoverable')}</span>}
            {l.costCentreId && <span>{file.lists.costCentres.find((x) => x._id === l.costCentreId)?.nameAr}</span>}
            {l.description && <span>{l.description}</span>}
          </div>
        </div>
      ))}
      <Row label={t('fin.fields.net')}>
        <Money halalas={file.figures?.netHalalas} />
      </Row>
      <Row label={t('fin.fields.vat')}>
        <Money halalas={file.figures?.vatHalalas} />
      </Row>
      <Row label={t('fin.fields.total')}>
        <Money halalas={file.figures?.totalHalalas} strong />
      </Row>
    </div>
  );
}

/** «يكمل قسم المالية التصنيف المحاسبي» [FIN §3 note]: Finance's own lines — the department's figures are never edited. */
function FiguresEditor({ file, base, onSaved }: { file: FinCaseFile; base: string; onSaved: () => void }) {
  const { t } = useTranslation();
  const blank = (): DraftLine => ({ expenseTypeCode: '', costCentreId: null, taxCategory: file.lists.taxCategories[0]?.code ?? '', vatRecoverable: true, netHalalas: null, vatHalalas: null, description: '' });
  const [lines, setLines] = useState<DraftLine[]>(file.lines.length ? file.lines : [blank()]);
  const [reason, setReason] = useState(file.figures?.differenceReason ?? '');
  const [partyId, setPartyId] = useState('');
  const [term, setTerm] = useState('');
  const [error, setError] = useState<string>();
  const [problems, setProblems] = useState<string[]>([]);
  const needsSupplier = file.flags.includes('supplier_proposed');
  const hits = useQuery({
    queryKey: ['finance', 'suppliers', term],
    queryFn: () => get<{ items: { _id: string; legalNameAr: string; crNumber: string | null }[] }>(`/finance/requests/suppliers?q=${encodeURIComponent(term)}`),
    enabled: needsSupplier,
  });
  const rate = (code: string) => file.lists.taxCategories.find((x) => x.code === code)?.rateBp ?? 0;
  const edit = (i: number, patch: Partial<DraftLine>) =>
    setLines((all) =>
      all.map((l, j) => {
        if (j !== i) return l;
        const next = { ...l, ...patch };
        // The VAT follows the category's rate until the reviewer types the invoice's own amount.
        if ('netHalalas' in patch || 'taxCategory' in patch) next.vatHalalas = next.netHalalas === null ? null : Math.round((next.netHalalas * rate(next.taxCategory)) / 10_000);
        return next;
      }),
    );
  const net = lines.reduce((s, l) => s + (l.netHalalas ?? 0), 0);
  const vat = lines.reduce((s, l) => s + (l.vatHalalas ?? 0), 0);
  const total = net + vat;
  const differs = typeof file.sourceAmountHalalas === 'number' && total !== file.sourceAmountHalalas;
  const ready = lines.every((l) => l.expenseTypeCode && l.taxCategory && l.netHalalas !== null && l.vatHalalas !== null);
  const save = useMutation({
    mutationFn: () =>
      put(`${base}/figures`, {
        lines: lines.map((l) => ({ expenseTypeCode: l.expenseTypeCode, costCentreId: l.costCentreId || undefined, taxCategory: l.taxCategory, vatRecoverable: l.vatRecoverable, netHalalas: l.netHalalas, vatHalalas: l.vatHalalas, description: l.description.trim() || undefined })),
        ...(differs && reason.trim() ? { differenceReason: reason.trim() } : {}),
        ...(partyId ? { supplierPartyId: partyId } : {}),
      }),
    onSuccess: onSaved,
    onError: (e) => {
      setError(finError(e));
      setProblems(problemsOf(e));
    },
  });
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        setError(undefined);
        setProblems([]);
        save.mutate();
      }}
    >
      {error && (
        <Alert kind="error">
          {error}
          {problems.length > 0 && (
            <ul className="mt-1 list-disc ps-5">
              {problems.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ul>
          )}
        </Alert>
      )}
      {typeof file.sourceAmountHalalas === 'number' && (
        <p className="text-sm text-slate-600">
          {t('fin.review.sourceAmount')}: <Money halalas={file.sourceAmountHalalas} />
        </p>
      )}
      {needsSupplier && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
          <p className="mb-2 text-sm text-amber-900">{t('fin.review.linkSupplierHint')}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <Input placeholder={t('fin.review.supplierSearch')} value={term} onChange={(e) => setTerm(e.target.value)} />
            <Select value={partyId} onChange={(e) => setPartyId(e.target.value)} aria-label={t('fin.review.registeredSupplier')}>
              <option value="">{t('fin.review.chooseSupplier')}</option>
              {(hits.data?.items ?? []).map((h) => (
                <option key={h._id} value={h._id}>
                  {h.legalNameAr}
                </option>
              ))}
            </Select>
          </div>
          <Link className={cx('mt-2 inline-block text-sm text-brand-700 hover:underline', TAP)} to="/finance/parties">
            {t('fin.review.registerSupplier')}
          </Link>
        </div>
      )}
      {lines.map((l, i) => (
        <div key={i} className="rounded-lg border border-slate-200 p-3">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            <Field label={t('fin.review.expenseType')} required>
              <Select value={l.expenseTypeCode} onChange={(e) => edit(i, { expenseTypeCode: e.target.value })} required>
                <option value="">—</option>
                {file.lists.expenseTypes.map((x) => (
                  <option key={x.code} value={x.code}>
                    {x.nameAr}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('fin.review.taxCategory')} required>
              <Select value={l.taxCategory} onChange={(e) => edit(i, { taxCategory: e.target.value })} required>
                {file.lists.taxCategories.map((x) => (
                  <option key={x.code} value={x.code}>
                    {x.nameAr}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('fin.fields.costCentre')}>
              <Select value={l.costCentreId ?? ''} onChange={(e) => edit(i, { costCentreId: e.target.value || null })}>
                <option value="">—</option>
                {file.lists.costCentres.map((x) => (
                  <option key={x._id} value={x._id}>
                    {x.nameAr}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('fin.fields.net')} required>
              <MoneyInput value={l.netHalalas} onChange={(v) => edit(i, { netHalalas: v })} />
            </Field>
            <Field label={t('fin.fields.vat')} required>
              <MoneyInput value={l.vatHalalas} onChange={(v) => edit(i, { vatHalalas: v })} />
            </Field>
            <Field label={t('fin.review.lineDescription')}>
              <Input value={l.description} onChange={(e) => edit(i, { description: e.target.value })} />
            </Field>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <label className={`flex items-center gap-2 text-sm text-slate-700 ${TAP_ROW}`}>
              <input type="checkbox" checked={l.vatRecoverable} onChange={(e) => edit(i, { vatRecoverable: e.target.checked })} />
              {t('fin.review.recoverable')}
            </label>
            {lines.length > 1 && (
              <Button type="button" variant="secondary" onClick={() => setLines((all) => all.filter((_, j) => j !== i))}>
                {t('fin.review.removeLine')}
              </Button>
            )}
          </div>
        </div>
      ))}
      <Button type="button" variant="secondary" onClick={() => setLines((all) => [...all, blank()])}>
        {t('fin.review.addLine')}
      </Button>
      <div>
        <Row label={t('fin.fields.net')}>
          <Money halalas={net} />
        </Row>
        <Row label={t('fin.fields.vat')}>
          <Money halalas={vat} />
        </Row>
        <Row label={t('fin.fields.total')}>
          <Money halalas={total} strong />
        </Row>
      </div>
      {differs && ready && (
        <Field label={t('fin.review.differenceReason')} hint={t('fin.review.differenceHint')} required>
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} required />
        </Field>
      )}
      <FormActions>
        <Button type="submit" loading={save.isPending} disabled={!ready}>
          {t('fin.review.saveFigures')}
        </Button>
      </FormActions>
    </form>
  );
}

/** One step with what it needs: a reason where the workflow asks for one, and the source's own fields. */
function ActionDialog({ action, loading, error, problems, onClose, onSubmit }: { action: FinCaseAction; loading: boolean; error?: string; problems: string[]; onClose: () => void; onSubmit: (body: { reason?: string; note?: string; values: Record<string, unknown> }) => void }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [files, setFiles] = useState<Record<string, { attachmentId: string; fileName: string }[]>>({});
  const setValue = (key: string, value: unknown) => setValues((v) => ({ ...v, [key]: value }));
  const missing = action.fields.some((f) => f.required && (values[f.key] === undefined || values[f.key] === null || values[f.key] === '' || (Array.isArray(values[f.key]) && !(values[f.key] as unknown[]).length)));
  return (
    <Dialog open onClose={onClose} title={action.labelAr}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          const clean = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== '' && v !== null && v !== undefined));
          // A reason the workflow asks for is the step's reason; anything else is a note on the file.
          onSubmit({ ...(reason.trim() ? (action.requireReason ? { reason: reason.trim() } : { note: reason.trim() }) : {}), values: clean });
        }}
      >
        {error && (
          <Alert kind="error">
            {error}
            {problems.length > 0 && (
              <ul className="mt-1 list-disc ps-5">
                {problems.map((p, i) => (
                  <li key={i}>{p}</li>
                ))}
              </ul>
            )}
          </Alert>
        )}
        {action.fields.map((f) => (
          <Field key={f.key} label={f.labelAr} required={f.required}>
            {f.kind === 'select' ? (
              <Select value={String(values[f.key] ?? '')} onChange={(e) => setValue(f.key, e.target.value)} required={f.required}>
                <option value="">—</option>
                {(f.options ?? []).map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.labelAr}
                  </option>
                ))}
              </Select>
            ) : f.kind === 'money' ? (
              <MoneyInput value={(values[f.key] as number | null | undefined) ?? null} onChange={(v) => setValue(f.key, v)} />
            ) : f.kind === 'date' ? (
              <Input type="date" value={String(values[f.key] ?? '')} onChange={(e) => setValue(f.key, e.target.value)} required={f.required} />
            ) : f.kind === 'textarea' ? (
              <Textarea rows={2} value={String(values[f.key] ?? '')} onChange={(e) => setValue(f.key, e.target.value)} required={f.required} />
            ) : f.kind === 'files' || f.kind === 'file' ? (
              <div>
                <FileUploader
                  onUploaded={(a) => {
                    const next = f.kind === 'file' ? [a] : [...(files[f.key] ?? []), a];
                    setFiles((all) => ({ ...all, [f.key]: next }));
                    setValue(f.key, f.kind === 'file' ? a.attachmentId : next.map((x) => x.attachmentId));
                  }}
                />
                <ul className="mt-1 text-xs text-slate-600">
                  {(files[f.key] ?? []).map((a) => (
                    <li key={a.attachmentId}>{a.fileName}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <Input value={String(values[f.key] ?? '')} onChange={(e) => setValue(f.key, e.target.value)} required={f.required} />
            )}
          </Field>
        ))}
        <Field label={action.requireReason ? t('fin.review.reason') : t('fin.review.note')} required={action.requireReason}>
          <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} required={action.requireReason} />
        </Field>
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={loading} disabled={missing || (action.requireReason && reason.trim().length < 2)}>
            {action.labelAr}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}
