import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { FIN_ATTACHMENT_KINDS, FIN_PRIORITIES, FIN_PROJECT_REF_TYPES, vatOf, type FinAttachmentKind, type FinPriority } from '@eayni/shared';
import { get, patch, post } from '@/lib/api';
import { fieldErrorsFrom } from '@/lib/errors';
import { Alert, Button, Card, DateInput, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Textarea } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { FileUploader } from '@/shared/files/FileUploader';
import { finError, qs, sar, useFinMeta, type FinCustodyCard, type FinRequestFull } from './_data';
import { MoneyInput } from './_ui';
import { TAP } from '../_phone';

interface SupplierHit {
  _id: string;
  legalNameAr: string;
  vatRegistered: boolean;
  crNumber: string | null;
}
interface FormState {
  departmentId: string;
  typeCode: string;
  supplierMode: 'registered' | 'proposed';
  partyId: string;
  partyName: string;
  proposedName: string;
  proposedVat: string;
  proposedCr: string;
  payeeEmployeeId: string;
  supplierInvoiceNumber: string;
  invoiceDate: string;
  dueDate: string;
  description: string;
  net: number | null;
  ratePercent: string;
  vat: number | null;
  total: number | null;
  refType: string;
  refId: string;
  costCentreId: string;
  custodyId: string;
  attachments: { attachmentId: string; kind: FinAttachmentKind; fileName: string }[];
  priority: FinPriority;
  notes: string;
}
const empty: FormState = { departmentId: '', typeCode: '', supplierMode: 'registered', partyId: '', partyName: '', proposedName: '', proposedVat: '', proposedCr: '', payeeEmployeeId: '', custodyId: '', supplierInvoiceNumber: '', invoiceDate: '', dueDate: '', description: '', net: null, ratePercent: '15', vat: null, total: null, refType: '', refId: '', costCentreId: '', attachments: [], priority: 'normal', notes: '' };

/**
 * «طلب مالي جديد» [FIN §3, §15]: the department manager (or the delegate) fills what is on the invoice and attaches it.
 * No accounting field is asked for — Finance completes the classification. Saved as a draft; sending is the manager's step.
 */
export function FinRequestFormPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const meta = useFinMeta();
  const current = useQuery({ queryKey: ['finance', 'request', id], queryFn: () => get<FinRequestFull>(`/finance/requests/${id}`), enabled: !!id });
  const [f, setF] = useState<FormState>(empty);
  const [loaded, setLoaded] = useState(false);
  const [term, setTerm] = useState('');
  const [newKind, setNewKind] = useState<FinAttachmentKind>('invoice');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const up = (next: Partial<FormState>) => setF((s) => ({ ...s, ...next }));
  // The open custodies of the chosen department — an invoice may be settled from one (Q13).
  const custodies = useQuery({ queryKey: ['finance', 'custodies', 'open', f.departmentId], queryFn: () => get<FinCustodyCard[]>(`/finance/requests/custodies${qs({ departmentId: f.departmentId })}`), enabled: !!f.departmentId });

  useEffect(() => {
    if (loaded || !meta.data) return;
    if (!id) {
      setF((s) => ({ ...s, departmentId: meta.data.departments[0]?._id ?? '', typeCode: meta.data.requestTypes[0]?.code ?? '' }));
      setLoaded(true);
      return;
    }
    const r = current.data;
    if (!r) return;
    setF({
      departmentId: r.departmentId,
      typeCode: r.typeCode ?? '',
      supplierMode: r.supplier.proposed ? 'proposed' : 'registered',
      partyId: r.supplier.partyId ?? '',
      partyName: r.supplier.partyId ? r.supplier.name : '',
      proposedName: r.supplier.proposed?.name ?? '',
      proposedVat: r.supplier.proposed?.vatNumber ?? '',
      proposedCr: r.supplier.proposed?.crNumber ?? '',
      payeeEmployeeId: r.payee.employeeId ?? '',
      supplierInvoiceNumber: r.supplierInvoiceNumber,
      invoiceDate: r.invoiceDate ?? '',
      dueDate: r.dueDate ?? '',
      description: r.description,
      net: r.claimed.netHalalas,
      ratePercent: r.claimed.vatRateBp === null ? '15' : String(r.claimed.vatRateBp / 100),
      vat: r.claimed.vatHalalas,
      total: r.claimed.totalHalalas,
      refType: r.projectRef?.type ?? '',
      refId: r.projectRef?.id ?? '',
      costCentreId: r.costCentreId ?? '',
      custodyId: r.custodyId ?? '',
      attachments: r.attachments.map((a) => ({ attachmentId: a.attachmentId, kind: a.kind, fileName: a.fileName })),
      priority: r.priority,
      notes: r.notes,
    });
    setLoaded(true);
  }, [id, loaded, meta.data, current.data]);

  const type = meta.data?.requestTypes.find((x) => x.code === f.typeCode);
  const employeePayee = type?.payeeKind === 'employee';
  const suppliers = useQuery({
    queryKey: ['finance', 'suppliers', term],
    queryFn: () => get<{ items: SupplierHit[] }>(`/finance/requests/suppliers?q=${encodeURIComponent(term)}`),
    enabled: !employeePayee && f.supplierMode === 'registered' && !f.partyId && term.trim().length >= 2,
  });
  const employees = useQuery({
    queryKey: ['finance', 'payee-employees', f.departmentId],
    queryFn: () => get<{ items: { employeeId: string; fullNameAr: string; employeeNumber: string }[] }>(`/finance/requests/payee-employees?departmentId=${f.departmentId}`),
    enabled: employeePayee && !!f.departmentId,
  });

  const rateBp = /^\d+(\.\d{1,2})?$/.test(f.ratePercent) ? Math.round(Number(f.ratePercent) * 100) : null;
  /** «قيمة الضريبة» and «الإجمالي» follow the net and the rate until the manager types what the invoice says. */
  const setNet = (net: number | null, bp: number | null = rateBp) => {
    const vat = net !== null && bp !== null ? vatOf(net, bp) : f.vat;
    up({ net, vat, total: net !== null && vat !== null ? net + vat : f.total });
  };

  const save = useMutation({
    mutationFn: () => {
      const body = {
        ...(id ? {} : { departmentId: f.departmentId || undefined }),
        typeCode: f.typeCode || undefined,
        supplier: employeePayee ? null : f.supplierMode === 'registered' ? (f.partyId ? { partyId: f.partyId } : null) : f.proposedName.trim() ? { proposed: { name: f.proposedName.trim(), vatNumber: f.proposedVat.trim() || undefined, crNumber: f.proposedCr.trim() || undefined } } : null,
        payeeEmployeeId: employeePayee ? f.payeeEmployeeId || null : null,
        supplierInvoiceNumber: f.supplierInvoiceNumber.trim(),
        invoiceDate: f.invoiceDate || null,
        dueDate: f.dueDate || null,
        description: f.description.trim(),
        netHalalas: f.net,
        vatRateBp: rateBp,
        vatHalalas: f.vat,
        totalHalalas: f.total,
        projectRef: f.refType && f.refId.trim() ? { type: f.refType, id: f.refId.trim() } : null,
        costCentreId: f.costCentreId || null,
        custodyId: f.typeCode === 'custody' ? null : f.custodyId || null,
        attachments: f.attachments.map((a) => ({ attachmentId: a.attachmentId, kind: a.kind })),
        priority: f.priority,
        notes: f.notes.trim(),
      };
      return id ? patch<FinRequestFull>(`/finance/requests/${id}`, body) : post<FinRequestFull>('/finance/requests', body);
    },
    onSuccess: (r) => {
      toast(t('fin.form.saved', { number: r.number }));
      qc.invalidateQueries({ queryKey: ['finance'] });
      nav(`/financial-requests/${r._id}`);
    },
    onError: (e) => {
      setErrors(fieldErrorsFrom(e));
      setError(finError(e));
    },
  });

  if (meta.isLoading || (id && current.isLoading)) return <Spinner />;
  if (meta.isError) return <QueryError error={meta.error} onRetry={() => meta.refetch()} />;
  if (id && current.isError) return <QueryError error={current.error} onRetry={() => current.refetch()} />;
  const m = meta.data!;
  if (!m.canRaise) return <EmptyState title={t('fin.requests.noReach')} hint={t('fin.requests.noReachHint')} />;
  if (id && current.data && !current.data.can.edit) return <EmptyState title={t('fin.form.notEditable')} />;

  return (
    <>
      <PageHeader title={id ? t('fin.form.editTitle', { number: current.data?.number ?? '' }) : t('fin.requests.new')} subtitle={t('fin.form.subtitle')} />
      <form
        className="space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          setError(undefined);
          setErrors({});
          save.mutate();
        }}
      >
        {error && <Alert kind="error">{error}</Alert>}
        <Card title={t('fin.form.sectionRequest')}>
          <div className="grid gap-3 sm:grid-cols-2">
            {!id && m.departments.length > 1 && (
              <Field label={t('fin.fields.department')} required error={errors.departmentId}>
                <Select value={f.departmentId} onChange={(e) => up({ departmentId: e.target.value, payeeEmployeeId: '', custodyId: '' })}>
                  {m.departments.map((d) => (
                    <option key={d._id} value={d._id}>
                      {d.nameAr}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <Field label={t('fin.fields.type')} required error={errors.typeCode}>
              <Select value={f.typeCode} onChange={(e) => up({ typeCode: e.target.value })}>
                <option value="">—</option>
                {m.requestTypes.map((x) => (
                  <option key={x.code} value={x.code}>
                    {x.nameAr}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('fin.fields.priority')}>
              <Select value={f.priority} onChange={(e) => up({ priority: e.target.value as FinPriority })}>
                {FIN_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {t(`fin.priorities.${p}`)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="mt-3">
            <Field label={t('fin.fields.description')} required error={errors.description}>
              <Textarea rows={3} value={f.description} onChange={(e) => up({ description: e.target.value })} />
            </Field>
          </div>
        </Card>

        {employeePayee ? (
          <Card title={t('fin.form.sectionPayee')}>
            <Field label={t('fin.fields.payeeEmployee')} required hint={t('fin.form.payeeHint')} error={errors.payeeEmployeeId}>
              <Select value={f.payeeEmployeeId} onChange={(e) => up({ payeeEmployeeId: e.target.value })}>
                <option value="">—</option>
                {employees.data?.items.map((e) => (
                  <option key={e.employeeId} value={e.employeeId}>
                    {e.fullNameAr} — {e.employeeNumber}
                  </option>
                ))}
              </Select>
            </Field>
          </Card>
        ) : (
          <Card title={t('fin.form.sectionSupplier')}>
            <div className="mb-3 flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-2 max-md:min-h-11">
                <input type="radio" checked={f.supplierMode === 'registered'} onChange={() => up({ supplierMode: 'registered' })} /> {t('fin.form.supplierRegistered')}
              </label>
              <label className="flex items-center gap-2 max-md:min-h-11">
                <input type="radio" checked={f.supplierMode === 'proposed'} onChange={() => up({ supplierMode: 'proposed' })} /> {t('fin.form.supplierProposed')}
              </label>
            </div>
            {f.supplierMode === 'registered' ? (
              f.partyId ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm">
                  <span className="font-medium">{f.partyName}</span>
                  <Button type="button" variant="secondary" onClick={() => up({ partyId: '', partyName: '' })}>
                    {t('fin.form.changeSupplier')}
                  </Button>
                </div>
              ) : (
                <Field label={t('fin.fields.supplier')} hint={t('fin.form.supplierSearchHint')} error={errors.supplier ?? errors.partyId}>
                  <Input value={term} onChange={(e) => setTerm(e.target.value)} placeholder={t('fin.form.supplierSearch')} />
                  {suppliers.data && (
                    <span className="mt-1 block space-y-1">
                      {suppliers.data.items.length === 0 && <span className="block text-xs text-slate-500">{t('fin.form.supplierNone')}</span>}
                      {suppliers.data.items.map((s) => (
                        <button key={s._id} type="button" className="block w-full rounded-lg border border-slate-200 px-3 py-2 text-start text-sm hover:bg-slate-50 max-md:min-h-11 max-md:py-3" onClick={() => up({ partyId: s._id, partyName: s.legalNameAr })}>
                          {s.legalNameAr}
                          <span className="ms-2 text-xs text-slate-500">{s.vatRegistered ? t('fin.form.vatRegistered') : t('fin.form.vatNotRegistered')}</span>
                        </button>
                      ))}
                    </span>
                  )}
                </Field>
              )
            ) : (
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label={t('fin.fields.supplier')} required hint={t('fin.form.proposedHint')} error={errors.name}>
                  <Input value={f.proposedName} onChange={(e) => up({ proposedName: e.target.value })} />
                </Field>
                <Field label={t('fin.fields.vatNumber')} error={errors.vatNumber}>
                  <Input dir="ltr" inputMode="numeric" value={f.proposedVat} onChange={(e) => up({ proposedVat: e.target.value })} />
                </Field>
                <Field label={t('fin.fields.crNumber')} error={errors.crNumber}>
                  <Input dir="ltr" inputMode="numeric" value={f.proposedCr} onChange={(e) => up({ proposedCr: e.target.value })} />
                </Field>
              </div>
            )}
          </Card>
        )}

        <Card title={t('fin.form.sectionInvoice')}>
          <div className="grid gap-3 sm:grid-cols-3">
            {!employeePayee && (
              <>
                <Field label={t('fin.fields.supplierInvoiceNumber')} required={type?.invoiceRequired} error={errors.supplierInvoiceNumber}>
                  <Input dir="ltr" value={f.supplierInvoiceNumber} onChange={(e) => up({ supplierInvoiceNumber: e.target.value })} />
                </Field>
                <Field label={t('fin.fields.invoiceDate')} required={type?.invoiceRequired} error={errors.invoiceDate}>
                  <DateInput value={f.invoiceDate} onChange={(e) => up({ invoiceDate: e.target.value })} />
                </Field>
              </>
            )}
            <Field label={t('fin.fields.dueDate')} required error={errors.dueDate}>
              <DateInput value={f.dueDate} onChange={(e) => up({ dueDate: e.target.value })} />
            </Field>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field label={t('fin.fields.net')} required error={errors.netHalalas}>
              <MoneyInput value={f.net} onChange={(v) => setNet(v)} invalid={!!errors.netHalalas} />
            </Field>
            <Field label={t('fin.fields.vatRate')} error={errors.vatRateBp}>
              <Input
                dir="ltr"
                inputMode="decimal"
                value={f.ratePercent}
                onChange={(e) => {
                  const text = e.target.value;
                  const bp = /^\d+(\.\d{1,2})?$/.test(text) ? Math.round(Number(text) * 100) : null;
                  const vat = f.net !== null && bp !== null ? vatOf(f.net, bp) : f.vat;
                  up({ ratePercent: text, vat, total: f.net !== null && vat !== null ? f.net + vat : f.total });
                }}
              />
            </Field>
            <Field label={t('fin.fields.vat')} error={errors.vatHalalas}>
              <MoneyInput value={f.vat} onChange={(v) => up({ vat: v, total: f.net !== null && v !== null ? f.net + v : f.total })} invalid={!!errors.vatHalalas} />
            </Field>
            <Field label={t('fin.fields.total')} required error={errors.totalHalalas}>
              <MoneyInput value={f.total} onChange={(v) => up({ total: v })} invalid={!!errors.totalHalalas} />
            </Field>
          </div>
          <p className="mt-2 text-xs text-slate-500">{t('fin.form.amountsHint')}</p>
        </Card>

        <Card title={t('fin.form.sectionLinks')}>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t('fin.fields.projectType')}>
              <Select value={f.refType} onChange={(e) => up({ refType: e.target.value })}>
                <option value="">{t('fin.form.noProject')}</option>
                {FIN_PROJECT_REF_TYPES.map((x) => (
                  <option key={x} value={x}>
                    {t(`fin.projectTypes.${x}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('fin.fields.projectNumber')} hint={t('fin.form.projectHint')} error={errors.projectRef ?? errors.id}>
              <Input dir="ltr" value={f.refId} onChange={(e) => up({ refId: e.target.value })} disabled={!f.refType} />
            </Field>
            <Field label={t('fin.fields.costCentre')} error={errors.costCentreId}>
              <Select value={f.costCentreId} onChange={(e) => up({ costCentreId: e.target.value })}>
                <option value="">—</option>
                {m.costCentres.map((c) => (
                  <option key={c._id} value={c._id}>
                    {c.nameAr}
                  </option>
                ))}
              </Select>
            </Field>
            {f.typeCode !== 'custody' && (custodies.data ?? []).length > 0 && (
              <Field label={t('fin.fields.custody')} hint={t('fin.form.custodyHint')} error={errors.custodyId}>
                <Select value={f.custodyId} onChange={(e) => up({ custodyId: e.target.value })}>
                  <option value="">{t('fin.form.notFromCustody')}</option>
                  {(custodies.data ?? []).map((c) => (
                    <option key={c._id} value={c._id}>
                      {t('fin.form.custodyOption', { number: c.number, holder: c.holderName, balance: sar(c.balanceHalalas) })}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </div>
        </Card>

        <Card title={t('fin.fields.attachments')}>
          <p className="mb-2 text-xs text-slate-500">{t('fin.form.attachmentsHint')}</p>
          <div className="flex flex-wrap items-end gap-2">
            <Field label={t('fin.fields.attachmentKind')}>
              <Select value={newKind} onChange={(e) => setNewKind(e.target.value as FinAttachmentKind)}>
                {FIN_ATTACHMENT_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(`fin.attachmentKinds.${k}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <FileUploader onUploaded={(a) => setF((s) => ({ ...s, attachments: [...s.attachments, { ...a, kind: newKind }] }))} />
          </div>
          {errors.attachments && <div className="mt-1 text-xs text-red-600">{errors.attachments}</div>}
          <ul className="mt-2 space-y-1">
            {f.attachments.map((a) => (
              <li key={a.attachmentId} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm">
                <span className="min-w-0 truncate">
                  <span className="me-2 text-xs text-slate-500">{t(`fin.attachmentKinds.${a.kind}`)}</span>
                  {a.fileName}
                </span>
                <button type="button" className={`shrink-0 text-xs text-red-700 hover:underline ${TAP} max-md:justify-center`} onClick={() => setF((s) => ({ ...s, attachments: s.attachments.filter((x) => x.attachmentId !== a.attachmentId) }))}>
                  {t('actions.remove')}
                </button>
              </li>
            ))}
          </ul>
        </Card>

        <Card>
          <Field label={t('fin.fields.notes')} error={errors.notes}>
            <Textarea rows={2} value={f.notes} onChange={(e) => up({ notes: e.target.value })} />
          </Field>
        </Card>

        <FormActions className="flex-wrap">
          <Link to={id ? `/financial-requests/${id}` : '/financial-requests'}>
            <Button type="button" variant="secondary" className="max-md:w-full">
              {t('actions.cancel')}
            </Button>
          </Link>
          <Button type="submit" loading={save.isPending}>
            {current.data?.state === 'needs_completion' ? t('actions.save') : t('fin.form.saveDraft')}
          </Button>
        </FormActions>
        <p className="text-end text-xs text-slate-500">{current.data?.state === 'needs_completion' ? t('fin.form.completionHint') : m.canSend ? t('fin.form.sendHintManager') : t('fin.form.sendHintDelegate')}</p>
      </form>
    </>
  );
}
