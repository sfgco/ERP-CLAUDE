import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  BD_DOCUMENT_KINDS,
  BD_GROWTH_KINDS,
  BD_GROWTH_STATES,
  BD_RECORD_TYPES,
  bdDocumentInputSchema,
  bdGrowthInputSchema,
} from '@eayni/shared';
import { get, post } from '@/lib/api';
import { Alert, Button, Card, EmptyState, Field, Input, Select, Spinner, Table, Td, activeFilterCount } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { FileUploader } from '@/shared/files/FileUploader';
import { FileList, TAP, When, reason } from './_ui';
import { linkTo, sar, text, type RegisterConfig } from './RegisterPages';
import { arNum } from './_format';

/**
 * b5 on the web [BD §1.7; DECISIONS §35 Q22, Q26]: «الفرص والشراكات» with the hand-over to Sales or Sustainability and the
 * owner's state read live, and «الأرشيف» with document versions and the files of every BD record.
 */
const coded = (codes: readonly string[], ns: string) => (_m: unknown, t: (k: string) => string) => codes.map((c) => ({ value: c, label: t(`${ns}.${c}`) }));
type Owner = { to: string; toAr: string; number: string; stateAr: string; assigneeName: string; outcome: string; converted: boolean; entityNameAr?: string } | null;

function GrowthHandover({ rec, refresh }: { rec: Record<string, unknown>; refresh: (r: Record<string, unknown>) => void }) {
  const { t } = useTranslation();
  const can = ((rec.actions as { code: string }[]) ?? []).some((a) => a.code === 'handover');
  const owner = rec.owner as Owner;
  const [to, setTo] = useState('');
  const [entityId, setEntity] = useState('');
  const [ownerUserId, setOwner] = useState('');
  const [err, setErr] = useState('');
  const options = useQuery({ queryKey: ['bd', 'growth', 'handover-options'], queryFn: () => get<{ entities: { id: string; nameAr: string }[]; owners: { userId: string; nameAr: string }[] }>('/bd/growth/handover-options'), enabled: can && to === 'sustainability' });
  const send = useMutation({
    mutationFn: () => post<Record<string, unknown>>(`/bd/growth/${rec._id}/actions/handover`, { to, ...(to === 'sustainability' ? { entityId, ownerUserId } : {}) }),
    onSuccess: (r) => {
      setErr('');
      refresh(r);
    },
    onError: (e) => setErr(reason(e)),
  });
  if (!owner && !can) return null;
  return (
    <Card title={t('bd.growth.handover')}>
      {owner ? (
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-slate-500">{t('bd.growth.handedTo')}</dt>
            <dd>{owner.toAr}</dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('bd.growth.ownerNumber')}</dt>
            <dd>
              <bdi>{owner.number}</bdi>
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('bd.growth.ownerState')}</dt>
            <dd>{owner.stateAr}</dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('bd.growth.ownerAssignee')}</dt>
            <dd>{text(owner.assigneeName)}</dd>
          </div>
          {owner.entityNameAr && (
            <div>
              <dt className="text-slate-500">{t('bd.growth.entity')}</dt>
              <dd>{owner.entityNameAr}</dd>
            </div>
          )}
          <div>
            <dt className="text-slate-500">{t('bd.growth.outcome')}</dt>
            <dd>{owner.converted ? t('bd.growth.converted') : text(owner.outcome)}</dd>
          </div>
          <p className="text-xs text-slate-500 sm:col-span-3">{t('bd.growth.readOnlyNote')}</p>
        </dl>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-slate-600">{t('bd.growth.handoverHint')}</p>
          {err && <Alert kind="error">{err}</Alert>}
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t('bd.growth.to')} required>
              <Select value={to} onChange={(e) => setTo(e.target.value)}>
                <option value="">{t('bd.common.choose')}</option>
                <option value="sales">{t('bd.growth.targets.sales')}</option>
                <option value="sustainability">{t('bd.growth.targets.sustainability')}</option>
              </Select>
            </Field>
            {to === 'sustainability' && (
              <>
                <Field label={t('bd.growth.entity')} required>
                  <Select value={entityId} onChange={(e) => setEntity(e.target.value)}>
                    <option value="">{options.isLoading ? t('bd.common.loading') : t('bd.common.choose')}</option>
                    {(options.data?.entities ?? []).map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.nameAr}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={t('bd.growth.susOwner')} required>
                  <Select value={ownerUserId} onChange={(e) => setOwner(e.target.value)}>
                    <option value="">{t('bd.common.choose')}</option>
                    {(options.data?.owners ?? []).map((x) => (
                      <option key={x.userId} value={x.userId}>
                        {x.nameAr}
                      </option>
                    ))}
                  </Select>
                </Field>
              </>
            )}
          </div>
          <Button loading={send.isPending} onClick={() => send.mutate()}>
            {t('bd.growth.handoverButton')}
          </Button>
        </div>
      )}
    </Card>
  );
}

// ---- Owner's walk 2026-12-09, point 4: the same entity already has an opportunity — a warning, never a refusal ----------
type SameParty = { _id: string; number: string; title: string; stateAr: string };
export function SamePartyList({ items, titleKey }: { items: SameParty[]; titleKey: string }) {
  const { t } = useTranslation();
  if (!items.length) return null;
  return (
    <Alert kind="warning">
      <p className="font-medium">{t(titleKey)}</p>
      <ul className="mt-1 list-inside list-disc space-y-0.5">
        {items.map((g) => (
          <li key={g._id}>
            <Link className={`text-brand-700 hover:underline ${TAP}`} to={`/bd/growth/${g._id}`}>
              <bdi>{g.number}</bdi>
            </Link>{' '}
            — {g.title} ({g.stateAr})
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs">{t('bd.growth.samePartyHint')}</p>
    </Alert>
  );
}
/** On the form: asked once the entity's name has rested for a moment. */
function SamePartyNotice({ partyName }: { partyName: string }) {
  const [name, setName] = useState(partyName.trim());
  useEffect(() => {
    const h = setTimeout(() => setName(partyName.trim()), 400);
    return () => clearTimeout(h);
  }, [partyName]);
  const q = useQuery({ queryKey: ['bd', 'growth', 'same-party', name], queryFn: () => get<{ items: SameParty[] }>(`/bd/growth/same-party?partyName=${encodeURIComponent(name)}`), enabled: name.length >= 2 });
  return <SamePartyList items={name.length >= 2 ? (q.data?.items ?? []) : []} titleKey="bd.growth.samePartyForm" />;
}

export const GROWTH: RegisterConfig = {
  name: 'growth',
  /** A phone card: every column, the kind too — a details button for one value is not worth a tap (DECISIONS §46 M8). */
  cardColumns: [0, 1, 2, 3, 4, 5],
  ns: 'bd.growth',
  schema: bdGrowthInputSchema,
  states: BD_GROWTH_STATES,
  fields: [
    { key: 'kind', labelKey: 'bd.common.kind', kind: 'select', required: true, options: coded(BD_GROWTH_KINDS, 'bd.growth.kinds') },
    { key: 'title', labelKey: 'bd.growth.titleField', kind: 'text', required: true },
    { key: 'partyName', labelKey: 'bd.growth.partyName', kind: 'text', required: true },
    { key: 'departmentId', labelKey: 'bd.door.department', kind: 'department' },
    { key: 'expectedValueHalalas', labelKey: 'bd.growth.expectedValue', kind: 'money' },
    { key: 'description', labelKey: 'bd.growth.description', kind: 'textarea', required: true, wide: true },
    { key: 'feasibility', labelKey: 'bd.growth.feasibility', kind: 'textarea', wide: true },
  ],
  kindFilter: coded(BD_GROWTH_KINDS, 'bd.growth.kinds'),
  columns: [
    { labelKey: 'bd.growth.titleField', cell: (r) => text(r.title) },
    { labelKey: 'bd.common.kind', cell: (r) => text(r.kindAr) },
    { labelKey: 'bd.growth.partyName', cell: (r) => text(r.partyName) },
    { labelKey: 'bd.growth.expectedValue', cell: (r, t) => <bdi>{sar(r.expectedValueHalalas, t)}</bdi> },
  ],
  facts: [
    { labelKey: 'bd.common.kind', value: (r) => text(r.kindAr) },
    { labelKey: 'bd.growth.partyName', value: (r) => text(r.partyName) },
    { labelKey: 'bd.growth.expectedValue', value: (r, t) => sar(r.expectedValueHalalas, t) },
    { labelKey: 'bd.growth.description', value: (r) => text(r.description) },
    { labelKey: 'bd.growth.feasibility', value: (r) => text(r.feasibility) },
    { labelKey: 'bd.growth.decidedBy', value: (r) => text(r.decidedByName) },
  ],
  ownActions: ['handover'],
  formNotice: (values) => <SamePartyNotice partyName={values.partyName ?? ''} />,
  section: (rec, refresh) => (
    <>
      <SamePartyList items={(rec.sameParty as SameParty[]) ?? []} titleKey="bd.growth.samePartyRecord" />
      <GrowthHandover rec={rec} refresh={refresh} />
    </>
  ),
};

// ---- «الأرشيف» --------------------------------------------------------------------------------------------------------
type Version = { version: number; attachmentId: string; fileName: string; size: number; mimeType: string; uploadedByName: string; at: string };
function DocumentVersions({ rec, refresh }: { rec: Record<string, unknown>; refresh: (r: Record<string, unknown>) => void }) {
  const { t } = useTranslation();
  const versions = (rec.versions as Version[]) ?? [];
  const [fileId, setFile] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const add = useMutation({
    mutationFn: () => post<Record<string, unknown>>(`/bd/archive/${rec._id}/versions`, { fileId, note }),
    onSuccess: (r) => {
      setErr('');
      setFile('');
      setNote('');
      refresh(r);
    },
    onError: (e) => setErr(reason(e)),
  });
  return (
    <Card title={t('bd.archive.versions')}>
      <Table head={[t('bd.archive.version'), t('bd.archive.file'), t('bd.archive.uploadedBy'), t('bd.archive.at')]}>
        {versions.map((v) => (
          <tr key={v.version}>
            <Td>{arNum(v.version)}</Td>
            <Td>
              <FileList files={[v]} />
            </Td>
            <Td>{v.uploadedByName}</Td>
            <Td>
              <When at={v.at} />
            </Td>
          </tr>
        ))}
      </Table>
      {!!rec.canAddVersion && (
        <div className="mt-4 space-y-2 border-t border-slate-100 pt-3">
          <h3 className="font-semibold">{t('bd.archive.addVersion')}</h3>
          {err && <Alert kind="error">{err}</Alert>}
          {fileId && <p className="text-sm text-slate-600">{t('bd.common.fileAttached')}</p>}
          <FileUploader onUploaded={(x) => setFile(x.attachmentId)} label={t('bd.common.attach')} />
          <Field label={t('bd.common.noteOptional')}>
            <Input value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <Button loading={add.isPending} onClick={() => add.mutate()}>
            {t('bd.archive.addVersion')}
          </Button>
        </div>
      )}
    </Card>
  );
}
type ArchiveFile = { attachmentId: string; fileName: string; size: number; mimeType: string; recordType: string; recordId: string; uploadedByName: string; at: string };
function RecordsFiles() {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const qs = new URLSearchParams({ ...(q ? { q } : {}), ...(type ? { type } : {}) }).toString();
  const files = useQuery({ queryKey: ['bd', 'archive', 'files', qs], queryFn: () => get<{ items: ArchiveFile[]; total: number }>(`/bd/archive/files?${qs}`) });
  return (
    <Card title={t('bd.archive.recordsFiles')}>
      <p className="mb-2 text-sm text-slate-600">{t('bd.archive.recordsFilesHint')}</p>
      {/* On a phone the two filters fold behind the filter button (DECISIONS §46 M1, M8). */}
      <FilterBar
        className="mb-3 grid gap-3 sm:grid-cols-3"
        active={activeFilterCount({ q, type })}
        onClear={() => {
          setQ('');
          setType('');
        }}
      >
        <Field label={t('bd.common.search')}>
          <Input key={q} defaultValue={q} onBlur={(e) => setQ(e.target.value.trim())} />
        </Field>
        <Field label={t('bd.archive.recordType')}>
          <Select value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">{t('bd.common.all')}</option>
            {BD_RECORD_TYPES.map((x) => (
              <option key={x} value={x}>
                {t(`bd.archive.recordTypes.${x}`)}
              </option>
            ))}
          </Select>
        </Field>
      </FilterBar>
      {files.isLoading ? (
        <Spinner />
      ) : !files.data?.items.length ? (
        <EmptyState title={t('bd.archive.noFiles')} />
      ) : (
        <Table head={[t('bd.archive.file'), t('bd.archive.record'), t('bd.archive.uploadedBy'), t('bd.archive.at')]}>
          {files.data.items.map((f) => (
            <tr key={f.attachmentId}>
              <Td>
                <FileList files={[f]} />
              </Td>
              <Td>{linkTo(f.recordType, f.recordId, t(`bd.archive.recordTypes.${f.recordType}`))}</Td>
              <Td>{f.uploadedByName}</Td>
              <Td>
                <When at={f.at} />
              </Td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}
export const ARCHIVE: RegisterConfig = {
  name: 'archive',
  ns: 'bd.archive',
  schema: bdDocumentInputSchema,
  states: ['current'],
  fields: [
    { key: 'title', labelKey: 'bd.archive.titleField', kind: 'text', required: true, wide: true },
    { key: 'kind', labelKey: 'bd.common.kind', kind: 'select', required: true, options: coded(BD_DOCUMENT_KINDS, 'bd.archive.kinds') },
    { key: 'year', labelKey: 'bd.plans.year', kind: 'year', required: true },
    { key: 'departmentId', labelKey: 'bd.door.department', kind: 'department' },
    { key: 'linkedType', labelKey: 'bd.archive.recordType', kind: 'select', options: coded(BD_RECORD_TYPES, 'bd.archive.recordTypes') },
    { key: 'linkedId', labelKey: 'bd.archive.linkedId', kind: 'text' },
    { key: 'summary', labelKey: 'bd.archive.summary', kind: 'textarea', wide: true },
    { key: 'fileId', labelKey: 'bd.archive.file', kind: 'file', required: true, wide: true },
  ],
  noAttachments: true,
  kindFilter: coded(BD_DOCUMENT_KINDS, 'bd.archive.kinds'),
  columns: [
    { labelKey: 'bd.archive.titleField', cell: (r) => text(r.title) },
    { labelKey: 'bd.common.kind', cell: (r) => text(r.kindAr) },
    { labelKey: 'bd.plans.year', cell: (r) => text(r.year) },
    { labelKey: 'bd.archive.record', cell: (r, t) => (r.linkedType ? linkTo(String(r.linkedType), r.linkedId, t(`bd.archive.recordTypes.${r.linkedType}`)) : '—') },
  ],
  facts: [
    { labelKey: 'bd.common.kind', value: (r) => text(r.kindAr) },
    { labelKey: 'bd.plans.year', value: (r) => text(r.year) },
    { labelKey: 'bd.archive.summary', value: (r) => text(r.summary) },
    { labelKey: 'bd.archive.record', value: (r, t) => (r.linkedType ? linkTo(String(r.linkedType), r.linkedId, t(`bd.archive.recordTypes.${r.linkedType}`)) : '—') },
  ],
  section: (rec, refresh) => <DocumentVersions rec={rec} refresh={refresh} />,
  listExtra: () => <RecordsFiles />,
};
