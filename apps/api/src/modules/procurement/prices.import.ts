import { createHash } from 'node:crypto';
import ExcelJS from 'exceljs';
import type { ClientSession } from 'mongoose';
import {
  PRC_IMPORT_CHANGES,
  PRC_PLACEMENTS,
  PRC_PLACEMENT_AR,
  createPrcPriceItemSchema,
  updatePrcPriceItemSchema,
  type PrcImportChange,
  type PrcImportPreview,
  type PrcImportRow,
  type PrcPriceFigures,
  type PrcPriceImportApplyInput,
  type PrcPriceImportPreviewInput,
  type PrcPriceKind,
  type UpdatePrcPriceItemInput,
} from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { badRequest, conflict, forbidden } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { riyadhDate } from '../../core/dates/businessDays';
import { withTransaction } from '../../db';
import { refuse } from './errors';
import { parseGrids, readGrids, type ParsedFile, type ParsedRow } from './prices.file';
import { PrcPriceItem } from './prices.model';
import {
  applyDetails,
  changesOf,
  currentPrices,
  figuresOf,
  insertEntry,
  insertItem,
  lockPriceList,
  mayExport,
  mayImport,
  maySaveImport,
  priceKey,
  priceLabel,
  priceReach,
  priceRules,
  scheduledPrices,
  startOf,
  type PriceIdentity,
  type PriceItem,
  type PriceRules,
} from './prices.service';

/**
 * «استيراد ملف الأسعار» [DECISIONS §51]: the file is read, compared with the list and shown — new items, changed prices,
 * changed details, and the file's own computed columns against the system's. Saving sends the same file back with the
 * preview's fingerprint: another list or another file since then is refused, so nothing is saved unseen. A price is
 * written as a new entry; an empty cell erases nothing; an item the file does not name stays as it is.
 */
interface Planned {
  view: PrcImportRow;
  parsed: ParsedRow;
  item?: PriceItem;
  details: UpdatePrcPriceItemInput;
}
/** A halala of difference is the rounding of a figure the file shows with more decimals. */
const TOLERANCE = 1;
const MAX_ITEMS = 400;
/** One save is one transaction inside one answer's time: a file that changes more is split instead of cut off midway. */
const MAX_CHANGES = 100;

function compare(parsed: ParsedRow, figures: PrcPriceFigures | null): PrcImportRow['mismatches'] {
  if (!figures) return [];
  return parsed.computed.flatMap((c) => {
    const expected =
      c.role === 'vat'
        ? [figures.vatHalalas]
        : c.role === 'net'
          ? [figures.netHalalas]
          : c.role === 'total'
            ? [figures.totalHalalas, figures.netHalalas]
            : [figures.netHalalas - parsed.priceHalalas!, figures.netHalalas];
    return expected.some((e) => Math.abs(e - c.halalas) <= TOLERANCE)
      ? []
      : [{ column: c.column, fileHalalas: c.halalas, systemHalalas: expected[0]! }];
  });
}

async function readFile(input: PrcPriceImportPreviewInput): Promise<ParsedFile> {
  const parsed = parseGrids(await readGrids(input.fileBase64, input.fileName));
  if (!parsed.tables.length)
    throw badRequest(
      'لم يُعثر في الملف على جدول أسعار: تحتاج الحاويات عمودي «النوع» و«السعر»، والتوصيل «نوع السيارة» و«من» و«إلى» و«السعر»، والرافعات «المدينة» و«السعر»',
      [{ path: 'fileBase64', message: 'عناوين الأعمدة غير معروفة' }],
    );
  if (parsed.rows.length > MAX_ITEMS)
    throw badRequest(`في الملف أكثر من ${MAX_ITEMS} صنف؛ قسّمه إلى ملفين`, [
      { path: 'fileBase64', message: `الحد الأقصى ${MAX_ITEMS} صنف في الملف` },
    ]);
  return parsed;
}
/** The file against the list on the day the prices would start: read inside the save's transaction when there is one. */
async function plan(
  parsed: ParsedFile,
  input: PrcPriceImportPreviewInput,
  start: Date,
  rules: PriceRules,
  session?: ClientSession,
): Promise<{ preview: PrcImportPreview; planned: Planned[] }> {
  const items = (await PrcPriceItem.find()
    .sort({ kind: 1, position: 1 })
    .session(session ?? null)
    .lean()) as unknown as PriceItem[];
  const itemIds = items.map((i) => i._id);
  const current = await currentPrices(itemIds, start, session);
  const later = await scheduledPrices(itemIds, start, session);
  const byKey = new Map(items.map((i) => [i.key, i]));
  const byNumber = new Map(items.map((i) => [i.internalNumber, i]));
  const codes = new Map<string, PriceItem[]>();
  for (const i of items)
    if (i.kind === 'container' && i.productCode)
      codes.set(i.productCode.toUpperCase(), [...(codes.get(i.productCode.toUpperCase()) ?? []), i]);
  const seen = new Map<string, ParsedRow>();
  const named = new Set<string>();
  /** The names the list would have after the save: two rows may not end on one, a renamed item included. */
  const claimed = new Map<string, ParsedRow>();

  const planned = parsed.rows.map((p): Planned => {
    const identity: PriceIdentity = p;
    const key = priceKey(identity);
    const errors = [...p.errors];
    const warnings: string[] = [];
    let item = p.internalNumber ? byNumber.get(p.internalNumber) : byKey.get(key);
    if (p.internalNumber && (!item || item.kind !== p.kind)) {
      errors.push(`الرقم الداخلي «${p.internalNumber}» غير موجود في القائمة`);
      item = undefined;
    }
    const twin = seen.get(item ? String(item._id) : key);
    if (twin)
      errors.push(
        `الصنف مكرر في الملف (السطر ${twin.row}${twin.sheet === p.sheet ? '' : ` في «${twin.sheet}»`})`,
      );
    else seen.set(item ? String(item._id) : key, p);
    if (item) named.add(String(item._id));

    // The page's own rules hold for every row: lengths, required fields, a price above zero.
    const price = p.priceHalalas ?? undefined;
    const input =
      p.kind === 'container'
        ? {
            kind: p.kind,
            placement: p.placement,
            productCode: p.productCode,
            nameAr: p.nameAr,
            availabilityNote: p.note,
            priceHalalas: price,
          }
        : p.kind === 'delivery'
          ? {
              kind: p.kind,
              vehicleType: p.vehicleType,
              fromPlace: p.fromPlace,
              toPlace: p.toPlace,
              priceHalalas: price,
            }
          : { kind: p.kind, city: p.city, priceHalalas: price };
    if (!errors.length) {
      const checked = createPrcPriceItemSchema.safeParse(input);
      if (!checked.success) errors.push(...new Set(checked.error.issues.map((i) => i.message)));
    }
    // An existing item: its details change only through its internal number, or by a filled note; a blank cell keeps what is there.
    const details: UpdatePrcPriceItemInput = {};
    if (item) {
      const { kind: _k, priceHalalas: _p, ...fields } = input as Record<string, unknown>;
      const wanted = Object.fromEntries(
        Object.entries(fields).filter(([f, v]) => v && (p.internalNumber || f === 'availabilityNote')),
      );
      const ok = updatePrcPriceItemSchema.safeParse(wanted);
      // The file is read with single spaces: a stored double space or line break is not a change of the text.
      const stored = item as unknown as Record<string, unknown>;
      if (ok.success)
        for (const [f, v] of Object.entries(ok.data))
          if (
            String(stored[f] ?? '')
              .replace(/\s+/g, ' ')
              .trim() !== v
          )
            Object.assign(details, { [f]: v });
      if (item.active === false)
        errors.push(`الصنف موقوف (${item.internalNumber})؛ أعد تفعيله قبل استيراد سعره`);
      const nextKey = priceKey({ ...(item as unknown as PriceIdentity), ...details });
      const holder = nextKey === item.key ? undefined : byKey.get(nextKey);
      if (holder) errors.push(`يوجد صنف آخر بالاسم والرقم نفسيهما (${holder.internalNumber})`);
    } else if (p.kind === 'container' && p.productCode) {
      const same = (codes.get(p.productCode.toUpperCase()) ?? []).filter((i) => i.placement === p.placement);
      if (same.length)
        warnings.push(
          `صنف جديد يحمل رقم منتج موجوداً: ${same.map((i) => `${i.nameAr} (${i.internalNumber})`).join('، ')}`,
        );
    }
    const finalKey = item ? priceKey({ ...(item as unknown as PriceIdentity), ...details }) : key;
    const other = claimed.get(finalKey);
    if (other && !twin)
      errors.push(
        `الاسم والرقم نفسهما لصنفين في الملف (السطر ${other.row}${other.sheet === p.sheet ? '' : ` في «${other.sheet}»`})`,
      );
    if (!other) claimed.set(finalKey, p);
    const from = item ? (current.get(String(item._id))?.priceHalalas ?? null) : null;
    const fields = item ? changesOf(item, details) : [];
    const figures = price !== undefined && price > 0 ? figuresOf(p.kind, price, rules) : null;
    if (price === undefined && !errors.length)
      warnings.push(
        from === null ? 'بلا سعر: لا يُباع حتى يُدخل سعره' : 'السعر فارغ في الملف: يبقى السعر الحالي',
      );
    const next = item && price !== undefined ? later.get(String(item._id)) : undefined;
    if (next && !errors.length)
      warnings.push(`للصنف سعر آخر مسجل يسري من ${riyadhDate(next.validFrom)}، ويبقى كما هو`);
    const change: PrcImportChange = errors.length
      ? 'error'
      : !item
        ? 'new'
        : price !== undefined && price !== from
          ? 'price'
          : fields.length
            ? 'details'
            : 'same';
    return {
      parsed: p,
      item,
      details,
      view: {
        sheet: p.sheet,
        row: p.row,
        kind: p.kind,
        label: item ? priceLabel(item as unknown as PriceIdentity) : priceLabel(identity),
        placement: p.placement ?? null,
        // A new item's note is saved with it; an existing one's shows among its changed fields.
        note: item ? '' : p.note,
        change,
        fromHalalas: from,
        toHalalas: price ?? null,
        figures,
        fields,
        mismatches: compare(p, figures),
        warnings,
        errors,
      },
    };
  });

  const covered = new Set(
    parsed.rows.map((p) => (p.kind === 'container' ? `container|${p.placement}` : p.kind)),
  );
  const untouched = items.filter(
    (i) =>
      i.active !== false &&
      !named.has(String(i._id)) &&
      covered.has(i.kind === 'container' ? `container|${i.placement}` : i.kind),
  );
  const rows = planned.map((x) => x.view);
  if (rows.filter((x) => x.change !== 'same' && x.change !== 'error').length > MAX_CHANGES)
    throw badRequest(`في الملف أكثر من ${MAX_CHANGES} تغيير؛ قسّمه إلى ملفين`, [
      { path: 'fileBase64', message: `الحد الأقصى ${MAX_CHANGES} تغيير في الملف` },
    ]);
  const cells = planned.filter((x) => x.view.figures).reduce((n, x) => n + x.parsed.computed.length, 0);
  const preview: Omit<PrcImportPreview, 'fingerprint'> = {
    rows,
    counts: Object.fromEntries(
      PRC_IMPORT_CHANGES.map((c) => [c, rows.filter((x) => x.change === c).length]),
    ) as Record<PrcImportChange, number>,
    checked: { cells, mismatches: rows.reduce((n, x) => n + x.mismatches.length, 0) },
    skipped: parsed.skipped,
    tables: parsed.tables,
    untouched: untouched.map((i) => `${priceLabel(i as unknown as PriceIdentity)} — ${i.internalNumber}`),
  };
  // The file itself, the day, the whole answer and the item each row was matched to: any difference between what was
  // shown and what would be saved gives another fingerprint.
  const fingerprint = createHash('sha256')
    .update(input.fileBase64)
    .update(
      JSON.stringify([
        input.validFrom ?? '',
        preview,
        planned.map((x) => (x.item ? String(x.item._id) : null)),
      ]),
    )
    .digest('hex');
  return { preview: { fingerprint, ...preview }, planned };
}

export async function previewImport(
  req: AuthedRequest,
  input: PrcPriceImportPreviewInput,
): Promise<PrcImportPreview> {
  if (!mayImport(await priceReach(req))) throw forbidden('يستورد ملف الأسعار قسم المشتريات');
  const parsed = await readFile(input);
  return (await plan(parsed, input, startOf(input.validFrom, new Date()), await priceRules())).preview;
}

export async function applyImport(req: AuthedRequest, input: PrcPriceImportApplyInput) {
  if (!maySaveImport(await priceReach(req))) throw forbidden('يحفظ ملف الأسعار مدير المشتريات');
  const [parsed, rules] = await Promise.all([readFile(input), priceRules()]);
  return withTransaction(async (session) => {
    await lockPriceList(session);
    return saveImport(req, input, parsed, rules, session);
  }).catch((err: unknown) => {
    if ((err as { code?: number }).code === 11000)
      throw conflict('تغيّرت القائمة بعد المعاينة؛ أعد المعاينة ثم احفظ');
    throw err;
  });
}
async function saveImport(
  req: AuthedRequest,
  input: PrcPriceImportApplyInput,
  parsed: ParsedFile,
  rules: PriceRules,
  session: ClientSession | undefined,
) {
  const start = startOf(input.validFrom, new Date());
  const { preview, planned } = await plan(parsed, input, start, rules, session);
  if (preview.fingerprint !== input.fingerprint)
    throw conflict('تغيّرت القائمة أو الملف بعد المعاينة؛ أعد المعاينة ثم احفظ');
  if (preview.counts.error)
    throw refuse(
      planned
        .filter((x) => x.view.errors.length)
        .map((x) => ({
          path: `${x.view.sheet}:${x.view.row}`,
          message: `${x.view.sheet}، السطر ${x.view.row}: ${x.view.errors[0]!}`,
        })),
    );
  const work = planned.filter((x) => x.view.change !== 'same');
  if (!work.length) throw badRequest('لا يوجد في الملف ما يغيّر القائمة');
  const note = input.fileName ? `ملف: ${input.fileName}` : '';
  for (const x of work) {
    const { parsed: p, view } = x;
    if (!x.item) {
      const base = { priceHalalas: p.priceHalalas ?? undefined };
      await insertItem(
        req,
        p.kind === 'container'
          ? {
              kind: 'container',
              placement: p.placement!,
              productCode: p.productCode,
              nameAr: p.nameAr,
              availabilityNote: p.note,
              ...base,
            }
          : p.kind === 'delivery'
            ? {
                kind: 'delivery',
                vehicleType: p.vehicleType,
                fromPlace: p.fromPlace,
                toPlace: p.toPlace,
                ...base,
              }
            : { kind: 'crane', city: p.city, ...base },
        start,
        'import',
        session,
        note,
      );
      continue;
    }
    if (view.fields.length) await applyDetails(req, x.item, x.details, 'import', session);
    if (view.change === 'price')
      await insertEntry(req, x.item, p.priceHalalas!, start, 'import', note, session);
  }
  // One audit row for the file: what changed, without the amounts (the audit log's readers may not see the cost).
  await recordAudit(
    actorFrom(req),
    {
      action: 'update',
      resource: 'procurement.prices',
      resourceId: 'import',
      sensitive: true,
      after: {
        file: input.fileName,
        counts: preview.counts,
        validFrom: start,
        priceChanged: work.filter((x) => x.view.change === 'price').map((x) => x.item!.internalNumber),
      },
    },
    session,
  );
  return { counts: preview.counts, validFrom: start };
}

// ---- «تصدير» — the same shape the import reads --------------------------------------------------------------------------------
export async function exportPrices(req: AuthedRequest): Promise<Buffer> {
  if (!mayExport(await priceReach(req))) throw forbidden('يصدّر قائمة الأسعار مدير المشتريات');
  const [items, rules] = await Promise.all([
    PrcPriceItem.find({ active: { $ne: false } })
      .sort({ kind: 1, position: 1 })
      .lean() as unknown as Promise<PriceItem[]>,
    priceRules(),
  ]);
  const current = await currentPrices(items.map((i) => i._id));
  const wb = new ExcelJS.Workbook();
  const sar = (halalas: number) => halalas / 100;
  const vatHeader = 'الضريبة';
  const sheet = (
    title: string,
    kind: PrcPriceKind,
    things: string[],
    net: string | null,
    rows: PriceItem[],
    cells: (i: PriceItem) => string[],
    tail: [string, (i: PriceItem) => string][],
  ) => {
    const ws = wb.addWorksheet(title, { views: [{ rightToLeft: true }] });
    ws.addRow([title]).font = { bold: true, size: 13 };
    ws.addRow([
      ...things,
      'السعر',
      ...(net ? [net] : []),
      vatHeader,
      'السعر مع الضريبة',
      ...tail.map(([h]) => h),
      'الرقم الداخلي',
    ]).font = { bold: true };
    for (const i of rows) {
      const price = current.get(String(i._id))?.priceHalalas;
      const f = price === undefined ? null : figuresOf(kind, price, rules);
      const row = ws.addRow([
        ...cells(i),
        price === undefined ? null : sar(price),
        ...(net ? [f ? sar(f.netHalalas) : null] : []),
        f ? sar(f.vatHalalas) : null,
        f ? sar(f.totalHalalas) : null,
        ...tail.map(([, get]) => get(i)),
        i.internalNumber,
      ]);
      row.eachCell((c) => {
        if (typeof c.value === 'number') c.numFmt = '#,##0.00';
      });
    }
    ws.columns.forEach((c) => (c.width = 22));
  };
  for (const placement of PRC_PLACEMENTS)
    sheet(
      PRC_PLACEMENT_AR[placement],
      'container',
      ['رقم المنتج', 'النوع'],
      `السعر + ${rules.markupPercent}%`,
      items.filter((i) => i.kind === 'container' && i.placement === placement),
      (i) => [i.productCode ?? '', i.nameAr ?? ''],
      [['ملاحظات', (i) => i.availabilityNote ?? '']],
    );
  sheet(
    'التوصيل',
    'delivery',
    ['نوع السيارة', 'من', 'إلى'],
    null,
    items.filter((i) => i.kind === 'delivery'),
    (i) => [i.vehicleType ?? '', i.fromPlace ?? '', i.toPlace ?? ''],
    [],
  );
  sheet(
    'الرافعات',
    'crane',
    ['المدينة'],
    null,
    items.filter((i) => i.kind === 'crane'),
    (i) => [i.city ?? ''],
    [],
  );
  await recordAudit(actorFrom(req), {
    action: 'export',
    resource: 'procurement.prices',
    resourceId: 'list',
    sensitive: true,
    after: { items: items.length },
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}
