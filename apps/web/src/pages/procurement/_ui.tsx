import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { PRC_EVENT_AR } from '@eayni/shared';
import { usePrefs } from '@/lib/preferences';
import { FileUploader, downloadAttachment } from '@/shared/files/FileUploader';
import { Badge, Button, Input } from '@/shared/ui';
import { get } from '@/lib/api';
import { query, sar, type PrcLogRow, type PrcSupplierRefValue } from './_data';

/** Small building blocks of the Procurement screens — phone-first, like every screen a department manager uses. */

/**
 * A link or a small button outside running text (a record number, «فتح الطلب», «حذف»): a 44px touch target on a
 * phone, as it was from the `md` width up [CLAUDE.md golden rule 9; DECISIONS §46 M2, M7].
 */
export const TAP = 'max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center';
/** A checkbox with its words on one line: the label is 44px high on a phone; nothing changes from `md` up (M7). */
export const TAP_ROW = 'max-md:min-h-11';
/**
 * A card that only holds a list page's filters: on a phone it steps aside (no border, no padding), so the «تصفية»
 * button of `FilterBar` stands on the page as on the other list pages; from `md` up the card it always was (M2, M7).
 */
export const FILTER_CARD = 'max-md:border-0 max-md:bg-transparent max-md:shadow-none max-md:[&>div]:p-0';
/** An amount with «ر.س» beside it, the same way on every amount card (the owner's walk 2026-12-06, point 3). */
export function Sar({ halalas }: { halalas: number | null | undefined }) {
  const { t } = useTranslation();
  return (
    <>
      {sar(halalas)}
      <span className="ms-1 text-[0.6em] font-medium text-slate-500">{t('common.currency')}</span>
    </>
  );
}

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b border-slate-100 py-1.5 text-sm last:border-0">
      <span className="text-slate-500">{label}</span>
      <span className="min-w-0 break-words text-slate-900">{children}</span>
    </div>
  );
}
export function Attachments({ ids }: { ids: string[] }) {
  const { t } = useTranslation();
  if (!ids.length) return <p className="text-sm text-slate-500">{t('prc.common.noAttachments')}</p>;
  return (
    <div className="flex flex-wrap gap-2">
      {ids.map((a, i) => (
        <Button key={a} variant="secondary" onClick={() => downloadAttachment(a)}>
          {t('prc.common.attachment', { n: i + 1 })}
        </Button>
      ))}
    </div>
  );
}
export interface Picked {
  attachmentId: string;
  fileName: string;
}
export function FilesInput({ files, onChange, label }: { files: Picked[]; onChange: (next: Picked[]) => void; label?: string }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-1">
      <FileUploader label={label} onUploaded={(a) => onChange([...files, a])} />
      {files.map((x) => (
        <div key={x.attachmentId} className="flex items-center justify-between gap-2 text-xs text-slate-600">
          <span className="min-w-0 truncate">{x.fileName}</span>
          <button type="button" className={`shrink-0 text-red-700 hover:underline ${TAP}`} onClick={() => onChange(files.filter((f) => f.attachmentId !== x.attachmentId))}>
            {t('actions.remove')}
          </button>
        </div>
      ))}
    </div>
  );
}
/** Procurement's own log of a request (append-only, PrcEvent): the label comes from the event type. */
export function EventList({ items }: { items: PrcLogRow[] }) {
  const { formatDateTime } = usePrefs();
  if (!items.length) return null;
  return (
    <ol className="space-y-2 text-sm">
      {items.map((e, i) => (
        <li key={i} className="border-s-2 border-slate-200 ps-3">
          <div className="font-medium text-slate-800">
            {PRC_EVENT_AR[e.type] ?? e.type}
            {(e.from || e.to) && <span className="ms-2 text-xs font-normal text-slate-500">{[e.from, e.to].filter(Boolean).join(' ← ')}</span>}
          </div>
          <div className="text-xs text-slate-500">
            {e.byName} — {formatDateTime(e.at)}
          </div>
          {e.note && <div className="whitespace-pre-wrap text-slate-700">{e.note}</div>}
        </li>
      ))}
    </ol>
  );
}
/** The source's own log, as its port reads it. */
export function SourceLog({ items }: { items: { at: string; byName: string; labelAr: string; note: string }[] }) {
  const { formatDateTime } = usePrefs();
  if (!items.length) return null;
  return (
    <ol className="space-y-2 text-sm">
      {items.map((e, i) => (
        <li key={i} className="border-s-2 border-slate-200 ps-3">
          <div className="font-medium text-slate-800">{e.labelAr}</div>
          <div className="text-xs text-slate-500">
            {e.byName} — {formatDateTime(e.at)}
          </div>
          {e.note && <div className="whitespace-pre-wrap text-slate-700">{e.note}</div>}
        </li>
      ))}
    </ol>
  );
}
/** «الأصناف المطلوبة»: description, quantity and unit, with the specifications under each line. */
export function ItemsList({ items }: { items: { description: string; quantity: number | null; unit: string; specifications?: string }[] }) {
  const { t } = useTranslation();
  if (!items.length) return <p className="text-sm text-slate-500">{t('prc.request.noItems')}</p>;
  return (
    <ol className="space-y-2">
      {items.map((it, i) => (
        <li key={i} className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="font-medium text-slate-900">{it.description}</span>
            <span className="tabular text-slate-700">
              {it.quantity ?? '—'} {it.unit}
            </span>
          </div>
          {it.specifications && <div className="mt-1 whitespace-pre-wrap text-xs text-slate-600">{it.specifications}</div>}
        </li>
      ))}
    </ol>
  );
}
export function PriorityBadge({ priority, label }: { priority: string | null; label: string }) {
  if (!priority || priority === 'medium') return null;
  return <Badge tone={priority === 'urgent' ? 'red' : 'slate'}>{label}</Badge>;
}

/**
 * «المورد» on a quote or a request for quotations [DECISIONS §31 Q8]: a supplier of the party register, searched by name
 * or number, or — when it is not there yet — a proposed name (with its registration or VAT number if known) until
 * Finance adds it through «طلب إضافة مورد».
 */
export function SupplierPicker({ value, onChange }: { value: PrcSupplierRefValue | null; onChange: (next: PrcSupplierRefValue | null) => void }) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<'party' | 'proposed'>(value && 'proposed' in value ? 'proposed' : 'party');
  const [text, setText] = useState('');
  const found = useQuery({
    queryKey: ['procurement', 'supplierSearch', text],
    queryFn: () => get<{ items: { _id: string; legalNameAr: string; crNumber: string | null }[] }>(`/procurement/suppliers/search${query({ q: text })}`),
    enabled: mode === 'party',
    staleTime: 30_000,
  });
  const proposed = value && 'proposed' in value ? value.proposed : { name: '', crNumber: '', vatNumber: '' };
  const setProposed = (next: { name: string; crNumber?: string; vatNumber?: string }) => {
    const clean = { name: next.name, ...(next.crNumber?.trim() ? { crNumber: next.crNumber.trim() } : {}), ...(next.vatNumber?.trim() ? { vatNumber: next.vatNumber.trim() } : {}) };
    onChange(next.name.trim() ? { proposed: clean, label: next.name.trim() } : null);
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant={mode === 'party' ? 'primary' : 'secondary'} onClick={() => setMode('party')}>
          {t('prc.suppliers.fromRegister')}
        </Button>
        <Button type="button" variant={mode === 'proposed' ? 'primary' : 'secondary'} onClick={() => setMode('proposed')}>
          {t('prc.suppliers.proposed')}
        </Button>
      </div>
      {mode === 'party' ? (
        <>
          {value && 'partyId' in value && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm">
              <span>{value.label}</span>
              <button type="button" className="min-h-11 text-xs text-red-700 hover:underline" onClick={() => onChange(null)}>
                {t('actions.remove')}
              </button>
            </div>
          )}
          <Input value={text} placeholder={t('prc.suppliers.searchHint')} onChange={(e) => setText(e.target.value)} />
          <ul className="max-h-48 space-y-1 overflow-y-auto text-sm">
            {(found.data?.items ?? []).map((p) => (
              <li key={p._id}>
                <button type="button" className="min-h-11 w-full rounded px-2 py-1 text-start hover:bg-slate-100" onClick={() => onChange({ partyId: p._id, label: p.legalNameAr })}>
                  {p.legalNameAr}
                  {p.crNumber && (
                    <span className="ms-2 font-mono text-xs text-slate-500" dir="ltr">
                      {p.crNumber}
                    </span>
                  )}
                </button>
              </li>
            ))}
            {found.data && !found.data.items.length && <li className="text-slate-500">{t('prc.suppliers.noneFound')}</li>}
          </ul>
        </>
      ) : (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Input value={proposed.name} placeholder={t('prc.suppliers.name')} onChange={(e) => setProposed({ ...proposed, name: e.target.value })} />
          <Input dir="ltr" value={proposed.crNumber ?? ''} placeholder={t('prc.suppliers.cr')} onChange={(e) => setProposed({ ...proposed, crNumber: e.target.value })} />
          <Input dir="ltr" value={proposed.vatNumber ?? ''} placeholder={t('prc.suppliers.vat')} onChange={(e) => setProposed({ ...proposed, vatNumber: e.target.value })} />
          <p className="text-xs text-amber-800 sm:col-span-3">{t('prc.suppliers.proposedHint')}</p>
        </div>
      )}
    </div>
  );
}
