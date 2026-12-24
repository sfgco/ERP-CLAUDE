import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { PRC_IMPORT_CHANGES, type PrcImportPreview, type PrcImportRow } from '@eayni/shared';
import { post } from '@/lib/api';
import { riyadhToday } from '@/lib/dates';
import { errorMessage } from '@/lib/errors';
import { Alert, Badge, Button, Card, DateInput, Field, FormActions, Table, Td } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { sar } from './_data';
import { CHANGE_TONE, MAX_FILE_BYTES, PRICES_KEY, dayAccepted, fileToBase64 } from './_prices';
import { TAP_ROW } from './_ui';

/**
 * «استيراد ملف الأسعار» [DECISIONS §51]: Excel or CSV in the shape of the owner's file. The file is read and compared
 * first; nothing is saved until the Procurement manager saves exactly what the preview showed (its fingerprint).
 */
export function PricesImport({ canSave, onClose }: { canSave: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const [file, setFile] = useState<{ fileName: string; fileBase64: string } | null>(null);
  const [fileError, setFileError] = useState('');
  const [day, setDay] = useState('');
  const [showSame, setShowSame] = useState(false);
  const dayOk = dayAccepted(day, riyadhToday());
  const preview = useMutation({
    mutationFn: (f: { fileName: string; fileBase64: string; validFrom?: string }) =>
      post<PrcImportPreview>('/procurement/prices/import/preview', f),
  });
  const apply = useMutation({
    mutationFn: () =>
      post('/procurement/prices/import/apply', {
        ...file!,
        fingerprint: preview.data!.fingerprint,
        ...(day ? { validFrom: day } : {}),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: PRICES_KEY });
      toast(t('prc.prices.import.done'));
      onClose();
    },
  });
  const pick = async (f?: File) => {
    preview.reset();
    apply.reset();
    setFile(null);
    setFileError('');
    if (!f) return;
    if (f.size > MAX_FILE_BYTES) return setFileError(t('prc.prices.import.tooLarge'));
    const next = { fileName: f.name, fileBase64: await fileToBase64(f) };
    setFile(next);
    if (dayOk) preview.mutate({ ...next, ...(day ? { validFrom: day } : {}) });
  };
  /** Another day is another comparison: the price in force then may not be today's. */
  const pickDay = (next: string) => {
    setDay(next);
    apply.reset();
    // A day still being typed («0002-…») or a past one is asked for again here, never sent; nothing is shown for it.
    if (!dayAccepted(next, riyadhToday())) return preview.reset();
    if (file) preview.mutate({ ...file, ...(next ? { validFrom: next } : {}) });
  };
  const p = preview.data;
  const work = p ? p.counts.new + p.counts.price + p.counts.details : 0;
  const rows = p?.rows.filter((x) => showSame || x.change !== 'same' || x.warnings.length > 0) ?? [];
  return (
    <Card
      className="mb-4"
      title={t('prc.prices.import.title')}
      actions={
        <Button variant="secondary" onClick={onClose}>
          {t('actions.close')}
        </Button>
      }
    >
      <div className="space-y-4">
        <Field
          label={t('prc.prices.import.file')}
          hint={t('prc.prices.import.hint')}
          error={fileError || undefined}
        >
          <input
            type="file"
            accept=".xlsx,.csv"
            className="block w-full text-sm max-md:min-h-11"
            onChange={(e) => {
              const picked = e.target.files?.[0];
              // Emptied, so the same file corrected and chosen again is read again.
              e.target.value = '';
              void pick(picked);
            }}
          />
        </Field>
        {file && (
          <p className="text-sm text-slate-700">
            {t('prc.prices.import.chosen')} <bdi className="font-medium">{file.fileName}</bdi>
          </p>
        )}
        {canSave && (
          <div className="max-w-xs">
            <Field
              label={t('prc.prices.validFrom')}
              hint={t('prc.prices.validFromHint')}
              error={dayOk ? undefined : t('prc.prices.import.dayPast')}
            >
              <DateInput min={riyadhToday()} value={day} onChange={(e) => pickDay(e.target.value)} />
            </Field>
          </div>
        )}
        {preview.isPending && <p className="text-sm text-slate-600">{t('prc.prices.import.reading')}</p>}
        {preview.isError && <Alert kind="error">{errorMessage(preview.error)}</Alert>}
        {p && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              {PRC_IMPORT_CHANGES.map((c) => (
                <Badge key={c} tone={p.counts[c] ? CHANGE_TONE[c] : 'slate'}>
                  {t(`prc.prices.import.change.${c}`)}: {p.counts[c]}
                </Badge>
              ))}
            </div>
            {p.checked.cells > 0 && (
              <Alert kind={p.checked.mismatches ? 'warning' : 'success'}>
                {p.checked.mismatches
                  ? t('prc.prices.import.mismatches', { n: p.checked.mismatches, cells: p.checked.cells })
                  : t('prc.prices.import.matches', { cells: p.checked.cells })}
              </Alert>
            )}
            {p.counts.same > 0 && (
              <label className={`flex items-center gap-2 text-sm ${TAP_ROW}`}>
                <input type="checkbox" checked={showSame} onChange={(e) => setShowSame(e.target.checked)} />
                {t('prc.prices.import.showSame')}
              </label>
            )}
            {rows.length > 0 && <Rows rows={rows} />}
            {!work && !p.counts.error && <Alert kind="info">{t('prc.prices.import.nothing')}</Alert>}
            {p.skipped.length > 0 && (
              <Notes
                title={t('prc.prices.import.skipped')}
                items={p.skipped.map((x) =>
                  t('prc.prices.import.skippedRow', {
                    sheet: x.sheet,
                    row: x.row,
                    text: x.text,
                    reason: x.reason,
                  }),
                )}
              />
            )}
            {p.untouched.length > 0 && <Notes title={t('prc.prices.import.untouched')} items={p.untouched} />}
            <Notes
              title={t('prc.prices.import.columns')}
              items={p.tables.map((x) =>
                t('prc.prices.import.table', {
                  title: x.titleAr,
                  columns: x.columns
                    .map((c) =>
                      c.as ? `${c.header} ← ${c.as}` : `${c.header} ← ${t('prc.prices.import.ignored')}`,
                    )
                    .join(t('common.listSeparator')),
                }),
              )}
            />
            {apply.isError && <Alert kind="error">{errorMessage(apply.error)}</Alert>}
            {!canSave ? (
              <Alert kind="info">{t('prc.prices.import.managerSaves')}</Alert>
            ) : (
              <FormActions>
                <Button
                  loading={apply.isPending}
                  disabled={!work || p.counts.error > 0}
                  onClick={() => apply.mutate()}
                >
                  {t('prc.prices.import.save', { n: work })}
                </Button>
              </FormActions>
            )}
            {canSave && p.counts.error > 0 && <Alert kind="error">{t('prc.prices.import.fixErrors')}</Alert>}
          </>
        )}
      </div>
    </Card>
  );
}

function Rows({ rows }: { rows: PrcImportRow[] }) {
  const { t } = useTranslation();
  const notes = (x: PrcImportRow) => [
    ...x.errors,
    ...x.warnings,
    ...(x.note ? [`${t('prc.prices.fields.availabilityNote')}: ${x.note}`] : []),
    ...x.fields.map((f) =>
      t('prc.prices.log.change', {
        field: t(`prc.prices.fields.${f.field}`),
        from: f.from || '—',
        to: f.to || '—',
      }),
    ),
    ...x.mismatches.map((m) =>
      t('prc.prices.import.mismatch', {
        column: m.column,
        file: sar(m.fileHalalas),
        system: sar(m.systemHalalas),
      }),
    ),
  ];
  return (
    <Table
      primary={[1, 0, 2, 3]}
      head={[
        t('prc.prices.import.result'),
        t('prc.prices.import.item'),
        t('prc.prices.import.from'),
        t('prc.prices.import.to'),
        t('prc.prices.netPrice'),
        t('prc.prices.total'),
        t('prc.prices.import.notes'),
        t('prc.prices.import.place'),
      ]}
    >
      {rows.map((x) => (
        <tr
          key={`${x.sheet}-${x.row}-${x.kind}-${x.label}`}
          className={x.change === 'error' ? 'bg-red-50' : ''}
        >
          <Td>
            <Badge tone={CHANGE_TONE[x.change]}>{t(`prc.prices.import.change.${x.change}`)}</Badge>
          </Td>
          <Td className="font-medium">
            {x.label}
            {x.placement && (
              <div className="text-xs font-normal text-slate-500">
                {t(`prc.prices.placement.${x.placement}`)}
              </div>
            )}
          </Td>
          <Td className="tabular">{sar(x.fromHalalas)}</Td>
          <Td className="tabular font-semibold">{sar(x.toHalalas)}</Td>
          <Td className="tabular">{sar(x.figures?.netHalalas)}</Td>
          <Td className="tabular">{sar(x.figures?.totalHalalas)}</Td>
          <Td>
            {notes(x).length ? (
              <ul className="space-y-0.5 text-xs text-slate-700">
                {notes(x).map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            ) : (
              '—'
            )}
          </Td>
          <Td className="text-xs text-slate-500">
            {t('prc.prices.import.rowAt', { sheet: x.sheet, row: x.row })}
          </Td>
        </tr>
      ))}
    </Table>
  );
}

function Notes({ title, items }: { title: string; items: string[] }) {
  return (
    <details className="text-sm">
      <summary className={`cursor-pointer font-medium text-slate-700 ${TAP_ROW}`}>
        {title} ({items.length})
      </summary>
      <ul className="mt-1 list-disc space-y-0.5 ps-5 text-slate-600">
        {items.map((x, i) => (
          <li key={i}>{x}</li>
        ))}
      </ul>
    </details>
  );
}
