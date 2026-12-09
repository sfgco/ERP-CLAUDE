import { BD_EVENT_TYPE_AR, BD_LOG_RECORD_TYPE_AR, BD_ALERT_RULES, BD_KPIS, BD_SAVING_STATE_AR, normalizeArabic, type BdLogQuery } from '@eayni/shared';
import type { Model } from 'mongoose';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { registerExportResource } from '../../core/export/service';
import { riyadhDate } from '../../core/dates/businessDays';
import { requireReader } from './access';
import { BdAlert, BdDocument, BdEvent, BdGrowth, BdImprovement, BdPlan, BdProject, BdRecommendation, BdRisk } from './model';
import { escapeRegex } from './records';
import { bdKpis } from './kpi';

/**
 * «سجل كامل للتعديلات والإجراءات والاعتمادات مع إمكانية البحث والتصدير» [BD §1.6; plan §5.9, §16]: every step on every BD
 * record (append-only `bdEvents`), searched by the record's number or title, the note or the person, and exported through
 * the core export builder as `bd.log`, with BD's registers, alerts and KPIs as `bd.*` reports (permission `bd.reports`:
 * BD and the executive — Q36).
 */
type Kind = keyof typeof BD_LOG_RECORD_TYPE_AR;
type AnyModel = Model<Record<string, unknown>>;
const M = <T>(m: T) => m as unknown as AnyModel;
const SOURCES: Record<Kind, { model: AnyModel; title: string; path: string }> = {
  project: { model: M(BdProject), title: 'nameAr', path: 'projects' },
  plan: { model: M(BdPlan), title: 'title', path: 'plans' },
  improvement: { model: M(BdImprovement), title: 'title', path: 'improvements' },
  risk: { model: M(BdRisk), title: 'title', path: 'risks' },
  recommendation: { model: M(BdRecommendation), title: 'text', path: 'recommendations' },
  growth: { model: M(BdGrowth), title: 'title', path: 'growth' },
  document: { model: M(BdDocument), title: 'title', path: 'archive' },
};
const str = (v: unknown) => (v == null ? '' : String(v));

export interface BdLogRow {
  at: Date;
  recordType: string;
  recordTypeAr: string;
  recordId: string;
  number: string;
  title: string;
  type: string;
  typeAr: string;
  note: string;
  byName: string;
  link: string;
}

async function collect(q: Partial<BdLogQuery>, cap: number): Promise<{ rows: BdLogRow[]; total: number }> {
  const f: Record<string, unknown> = {};
  if (q.type) f.recordType = q.type;
  if (q.from || q.to) f.at = { ...(q.from ? { $gte: new Date(`${q.from}T00:00:00+03:00`) } : {}), ...(q.to ? { $lte: new Date(`${q.to}T23:59:59.999+03:00`) } : {}) };
  const text = (q.q ?? '').trim();
  if (text) {
    const rx = new RegExp(escapeRegex(normalizeArabic(text)), 'i');
    const raw = new RegExp(escapeRegex(text), 'i');
    const kinds = (q.type ? [q.type] : Object.keys(SOURCES)) as Kind[];
    const hits = await Promise.all(kinds.map(async (k) => (await SOURCES[k].model.find({ $or: [{ number: raw }, { searchText: rx }, { [SOURCES[k].title]: raw }] }).select('_id').limit(500).lean()).map((d) => d._id)));
    f.$or = [{ recordId: { $in: hits.flat() } }, { note: raw }, { byName: raw }];
  }
  const [events, total] = await Promise.all([BdEvent.find(f).sort({ at: -1 }).limit(cap).lean(), BdEvent.countDocuments(f)]);
  const byKind = new Map<string, Set<string>>();
  for (const e of events) (byKind.get(e.recordType) ?? byKind.set(e.recordType, new Set()).get(e.recordType)!).add(str(e.recordId));
  const names = new Map<string, { number: string; title: string }>();
  await Promise.all(
    [...byKind].map(async ([k, ids]) => {
      const src = SOURCES[k as Kind];
      if (!src) return;
      for (const d of await src.model.find({ _id: { $in: [...ids] } }).select(`number ${src.title}`).lean()) names.set(`${k}:${str(d._id)}`, { number: str(d.number), title: str((d as Record<string, unknown>)[src.title]) });
    }),
  );
  return {
    total,
    rows: events.map((e) => {
      const n = names.get(`${e.recordType}:${str(e.recordId)}`);
      const src = SOURCES[e.recordType as Kind];
      return {
        at: e.at,
        recordType: e.recordType,
        recordTypeAr: BD_LOG_RECORD_TYPE_AR[e.recordType as Kind] ?? e.recordType,
        recordId: str(e.recordId),
        number: n?.number ?? '',
        title: n?.title ?? '',
        type: e.type,
        typeAr: BD_EVENT_TYPE_AR[e.type] ?? e.type,
        note: e.note ?? '',
        byName: e.byName ?? '',
        link: src ? `/bd/${src.path}/${str(e.recordId)}` : '',
      };
    }),
  };
}

/** «السجل» — paged, newest first. */
export async function bdLog(req: AuthedRequest, q: BdLogQuery) {
  requireReader(req, 'سجل تطوير الأعمال');
  const { rows, total } = await collect(q, q.page * q.limit);
  await recordAudit(actorFrom(req), { action: 'view', resource: 'bd.log', meta: { q: q.q ?? null, type: q.type ?? null } });
  return { items: rows.slice((q.page - 1) * q.limit), total, page: q.page, limit: q.limit };
}

let registered = false;
/** BD's reports in the core export builder (Excel/PDF) — `bd.reports:export`, BD and the executive (plan §16). */
export function registerBdExports(): void {
  if (registered) return;
  registered = true;
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  registerExportResource({
    resource: 'bd.log',
    labelAr: 'سجل تطوير الأعمال',
    permissionResource: 'bd.reports',
    fields: [
      { key: 'at', labelAr: 'الوقت', kind: 'datetime' },
      { key: 'recordTypeAr', labelAr: 'السجل' },
      { key: 'number', labelAr: 'الرقم' },
      { key: 'title', labelAr: 'العنوان' },
      { key: 'typeAr', labelAr: 'الإجراء' },
      { key: 'note', labelAr: 'الملاحظة' },
      { key: 'byName', labelAr: 'بواسطة' },
    ],
    query: async ({ filters, limit }) => (await collect({ q: text(filters.q), type: (text(filters.type) || undefined) as Kind | undefined, from: text(filters.from) || undefined, to: text(filters.to) || undefined }, limit)).rows as unknown as Record<string, unknown>[],
  });
  const register = (resource: string, labelAr: string, model: AnyModel, title: string, extra: { key: string; labelAr: string; kind?: 'date' | 'datetime' | 'money'; get: (d: Record<string, unknown>) => unknown }[]) =>
    registerExportResource({
      resource,
      labelAr,
      permissionResource: 'bd.reports',
      fields: [{ key: 'number', labelAr: 'الرقم' }, { key: 'title', labelAr: 'العنوان' }, { key: 'state', labelAr: 'الحالة' }, ...extra.map(({ key, labelAr: l, kind }) => ({ key, labelAr: l, kind })), { key: 'createdAt', labelAr: 'تاريخ التسجيل', kind: 'date' as const }],
      query: async ({ filters, limit }) => {
        const f: Record<string, unknown> = { deletedAt: null };
        if (text(filters.state)) f.state = text(filters.state);
        const rows = await model.find(f).sort({ createdAt: -1 }).limit(limit).lean();
        return rows.map((d: Record<string, unknown>) => ({ number: d.number, title: d[title], state: d.state, createdAt: d.createdAt, ...Object.fromEntries(extra.map((x) => [x.key, x.get(d)])) }));
      },
    });
  register('bd.projects', 'المشاريع التطويرية', M(BdProject), 'nameAr', [
    { key: 'startDate', labelAr: 'تاريخ البداية', get: (d) => d.startDate },
    { key: 'endDate', labelAr: 'تاريخ النهاية', get: (d) => d.endDate },
  ]);
  register('bd.plans', 'الخطط التشغيلية', M(BdPlan), 'title', [{ key: 'year', labelAr: 'السنة', get: (d) => d.year }]);
  register('bd.improvements', 'فرص التطوير', M(BdImprovement), 'title', [
    { key: 'kind', labelAr: 'النوع', get: (d) => d.kind },
    { key: 'implementedAt', labelAr: 'تاريخ التنفيذ', kind: 'date', get: (d) => d.implementedAt ?? null },
    { key: 'savingState', labelAr: 'الوفر', get: (d) => BD_SAVING_STATE_AR[(d.savingConfirmation as { state?: keyof typeof BD_SAVING_STATE_AR } | null)?.state as keyof typeof BD_SAVING_STATE_AR] ?? '' },
    { key: 'confirmedHalalas', labelAr: 'الوفر المؤكد', kind: 'money', get: (d) => (d.savingConfirmation as { confirmedHalalas?: number } | null)?.confirmedHalalas ?? null },
  ]);
  register('bd.risks', 'المخاطر والتحديات', M(BdRisk), 'title', [
    { key: 'ownerName', labelAr: 'المسؤول', get: (d) => d.ownerName },
    { key: 'deadline', labelAr: 'الموعد', get: (d) => d.deadline },
  ]);
  register('bd.recommendations', 'التوصيات', M(BdRecommendation), 'text', [
    { key: 'responsibleName', labelAr: 'المسؤول', get: (d) => d.responsibleName },
    { key: 'dueDate', labelAr: 'تاريخ الاستحقاق', get: (d) => d.dueDate },
  ]);
  register('bd.growth', 'الفرص والشراكات', M(BdGrowth), 'title', [
    { key: 'partyName', labelAr: 'الجهة', get: (d) => d.partyName },
    { key: 'expectedValueHalalas', labelAr: 'القيمة المتوقعة', kind: 'money', get: (d) => d.expectedValueHalalas ?? null },
    { key: 'handover', labelAr: 'الإحالة', get: (d) => (d.handover as { refNumber?: string } | null)?.refNumber ?? '' },
  ]);
  registerExportResource({
    resource: 'bd.alerts',
    labelAr: 'سجل التنبيهات الذكية',
    permissionResource: 'bd.reports',
    fields: [
      { key: 'at', labelAr: 'الوقت', kind: 'datetime' },
      { key: 'departmentAr', labelAr: 'الإدارة' },
      { key: 'reasonAr', labelAr: 'السبب' },
      { key: 'period', labelAr: 'الفترة' },
      { key: 'messageAr', labelAr: 'التنبيه' },
    ],
    query: async ({ limit }) =>
      (await BdAlert.find({}).sort({ at: -1 }).limit(limit).lean()).map((a) => {
        const rule = BD_ALERT_RULES.find((x) => x.code === a.rule);
        return { at: a.at, departmentAr: rule?.departmentAr ?? '', reasonAr: rule?.reasonAr ?? '', period: a.period, messageAr: a.messageAr };
      }),
  });
  registerExportResource({
    resource: 'bd.kpi',
    labelAr: 'مؤشرات أداء تطوير الأعمال',
    permissionResource: 'bd.reports',
    fields: [
      { key: 'nameAr', labelAr: 'المؤشر' },
      { key: 'period', labelAr: 'الفترة' },
      { key: 'value', labelAr: 'القيمة' },
      { key: 'unitAr', labelAr: 'الوحدة' },
    ],
    query: async ({ filters, userId }) => {
      const period = text(filters.period) || riyadhDate(new Date()).slice(0, 7);
      // The export gate already checked `bd.reports:export` (BD and the executive): the KPIs are read as the executive reads them.
      const req = { auth: { user: { _id: userId, roles: [] }, roleCodes: ['executive'], ip: '', userAgent: 'bd-export', requestId: 'bd-export' } } as unknown as AuthedRequest;
      const res = await bdKpis(req, { period });
      return res.items.map((k) => {
        const def = BD_KPIS.find((x) => x.code === k.code);
        const v = k.actual;
        return { nameAr: k.nameAr, period: res.periodAr, value: v === null ? '' : def?.unit === 'halalas' || def?.unit === 'bp' ? v / 100 : v, unitAr: def?.unit === 'halalas' ? 'ر.س' : def?.unit === 'bp' ? '٪' : 'عدد' };
      });
    },
  });
}
