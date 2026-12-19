import { useQuery } from '@tanstack/react-query';
import type {
  KpiComparison,
  KpiFreshness,
  KpiStatus,
  SalesLibraryCategory,
  SalesPerformanceNoteKind,
  SalesPerformanceRowKey,
  SalesPeriodKind,
  SalesTargetDimension,
  SalesTargetMetric,
} from '@eayni/shared';
import { get } from '@/lib/api';
import i18n from '@/i18n';
import { sar } from '../../hr/_data';

/** Sales S4 data hooks [SAL §8.2, §11, §11.1, §11.2, §13]. Figures come from the API, computed from Finance data. */

export type KpiUnit = 'halalas' | 'kg' | 'bp' | 'days' | 'count' | 'halalas_per_ton';
export interface KpiValue {
  code: string;
  nameAr: string;
  unit: KpiUnit;
  direction: 'higher' | 'lower';
  actual: number | null;
  target: number | null;
  status: KpiStatus;
  expectedNow?: number | null;
  pace?: 'ahead' | 'behind' | null;
  /** Against the same days of the previous period (DECISIONS §45 Q1). */
  compare?: KpiComparison | null;
}
export interface BoardCard {
  value: number | null;
  link?: string;
  amountHalalas?: number | null;
  /** Against the same days of the previous period (DECISIONS §45 Q1); on the amount for the invoices' cards. */
  compare?: KpiComparison | null;
  /** «لقطة حالية»: what is open now (Q2 (a)). */
  snapshot?: boolean;
  /** `period`: invoices issued in the period. `open`: everything not collected to date, whatever its month. */
  basis?: 'period' | 'open';
  /** A target over several months: how many of them have one. */
  monthsEntered?: number;
  months?: number;
}
/** The period an answer is for, as the server resolved it. */
export interface PeriodWindow {
  kind: SalesPeriodKind;
  key: string;
  months: number;
  firstMonth: string;
  lastMonth: string;
  /** Riyadh days, inclusive. */
  from: string;
  to: string;
}
export interface KpiResponse extends KpiFreshness {
  period: string;
  window: PeriodWindow;
  scope: string;
  financeDataAvailable: boolean;
  kpis: KpiValue[];
  materials: {
    itemId: string | null;
    nameAr: string;
    kg: number;
    revenueHalalas: number;
    pricePerTonHalalas: number | null;
    marketPerTonHalalas: number | null;
  }[];
  /** Credit notes (negative) and debit notes of the month, before VAT: in the revenue, on no material. */
  notesHalalas: number | null;
  board: Record<
    | 'monthlyTarget'
    | 'achieved'
    | 'achievementBp'
    | 'remaining'
    | 'newCustomers'
    | 'opportunities'
    | 'quotesSent'
    | 'quotesAccepted'
    | 'quotesRejected'
    | 'unpaidInvoices'
    | 'avgCollectionDays',
    BoardCard
  > &
    /**
     * «إجمالي الإيرادات» is not sent to a representative: his sales are `achieved`, once. The two counts are sent when
     * one employee is in view — the representative himself, or the employee the manager picked [SAL §13, §15].
     */
    Partial<Record<'revenue' | 'openTasks' | 'scheduledMeetings', BoardCard>>;
  /** The last version of the target the board shows — set, changed or withdrawn: when, by whom and why [SAL §11.1]. */
  targetChange?: {
    at: string;
    reason: string | null;
    byName: string | null;
    version: number;
    withdrawn: boolean;
  } | null;
}
export interface DashboardEmployee {
  userId: string;
  name: string;
  target: number | null;
  targetMonthsEntered: number;
  achieved: number | null;
  achievementBp: number | null;
  openTasks: number;
  scheduledMeetings: number;
  links: { customers: string; achieved: string; invoices: string; tasks: string };
}
export interface DashboardResponse extends KpiFreshness {
  period: string;
  window: PeriodWindow;
  scope: string;
  financeDataAvailable: boolean;
  sales: Record<
    'achieved' | 'monthlyTarget' | 'achievementBp' | 'remaining' | 'openDealsValue' | 'won' | 'lost',
    BoardCard
  > & { /** Not sent to a representative [SAL §15]. */ revenue?: BoardCard };
  customers: Record<'total' | 'new' | 'potential' | 'active' | 'followUpDue' | 'referredFromCs', BoardCard>;
  opportunities: Record<
    'new' | 'inProgress' | 'quotesSent' | 'quotesAccepted' | 'quotesRejected' | 'followUpOverdue',
    BoardCard
  >;
  /** The team's table: the manager's and the executive's. A representative's own figures are on «مؤشرات الأداء». */
  employees?: DashboardEmployee[];
  collection: Record<'invoices' | 'paid' | 'unpaid' | 'overdue' | 'avgCollectionDays', BoardCard>;
  /** The department's revenue, spending and budget, read-only from Finance [SAL §8.3]: never sent to a representative. */
  budget?: {
    revenueHalalas: number | null;
    spentHalalas: number | null;
    remainingBudgetHalalas: number | null;
    budgetsAvailable: boolean;
  };
  kpis: KpiValue[];
}
export interface TargetVersion {
  _id: string;
  key: string;
  period: string;
  scope: 'department' | 'user';
  userId?: string;
  dimension: SalesTargetDimension;
  dimensionKey?: string;
  metric: SalesTargetMetric;
  value: number;
  previousValue: number | null;
  version: number;
  withdrawn: boolean;
  reason?: string;
  byName?: string;
  at: string;
}
export interface TargetRow extends TargetVersion {
  userName?: string;
  dimensionLabel?: string;
  achieved: number | null;
  /** The documents behind a figure in riyals; kilograms and material figures have none. */
  achievedLink?: string;
  achievementBp: number | null;
  met: boolean | null;
  history: TargetVersion[];
}
export interface TargetsResponse {
  periods: string[];
  financeDataAvailable: boolean;
  items: TargetRow[];
  withdrawn: TargetVersion[][];
}
/** One document behind «المحقق»: an invoice, a credit note (negative) or a debit note, before VAT. */
export interface AchievedDocument {
  id: string;
  kind: 'invoice' | 'credit_note' | 'debit_note';
  kindAr: string;
  number: string;
  externalNumber: string;
  date: string;
  customerName: string;
  /** The invoice a note was issued on. */
  reference: string;
  serviceAr: string;
  subtotalHalalas: number;
  link: string;
}
export interface AchievedResponse {
  period: string;
  window: PeriodWindow;
  userId: string | null;
  userName: string | null;
  serviceType: string | null;
  /** The documents that carry no service type: the row «غير محدد» of the performance report. */
  noService: boolean;
  financeDataAvailable: boolean;
  items: AchievedDocument[];
  netHalalas: number | null;
}
/** One version of what the Sales manager typed on a row of «تقرير أداء القسم». */
export interface PerformanceNoteVersion {
  text: string;
  version: number;
  byName: string;
  at: string;
}
export interface PerformanceNoteCell {
  /** The wording in force; null when none was written or it was withdrawn. */
  current: PerformanceNoteVersion | null;
  versions: PerformanceNoteVersion[];
}
export interface PerformanceRow {
  key: SalesPerformanceRowKey;
  serviceAr: string;
  targetHalalas: number | null;
  targetMonthsEntered: number;
  actualHalalas: number | null;
  achievementBp: number | null;
  evidenceLink: string | null;
  evidence: PerformanceNoteCell;
  note: PerformanceNoteCell;
}
export interface PerformanceResponse {
  period: string;
  window: PeriodWindow;
  responsible: string[];
  generatedAt: string;
  canWriteNotes: boolean;
  financeDataAvailable: boolean;
  rows: PerformanceRow[];
  total: PerformanceRow & {
    targetSource: 'department' | 'rows' | null;
    rowsTargetHalalas: number | null;
    targetsDiffer: boolean;
  };
}
export interface SavePerformanceNote {
  period?: string;
  from?: string;
  to?: string;
  rowKey: SalesPerformanceRowKey;
  kind: SalesPerformanceNoteKind;
  text: string;
}
export interface LibraryDoc {
  _id: string;
  title: string;
  category: SalesLibraryCategory;
  description?: string;
  attachmentId: string;
  version: number;
  versions: number;
  uploadedByName?: string;
  createdAt: string;
}

const qs = (p: Record<string, string | number | boolean | undefined>) =>
  Object.entries(p)
    .filter(([, v]) => v !== undefined && v !== '' && v !== false)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join('&');

/** A period as the API takes it: a month, a quarter or a year in `period`, or `from` and `to` together. */
type PeriodParams = { period?: string; from?: string; to?: string };
export const useSalesKpi = (p: PeriodParams & { userId?: string; serviceType?: string }) =>
  useQuery({
    queryKey: ['sales', 'kpi', p],
    queryFn: () => get<KpiResponse>(`/sales/management/kpi?${qs(p)}`, { cache: 'no-store' }),
  });
export const useSalesAchieved = (
  p: PeriodParams & { userId?: string; serviceType?: string; noService?: string },
) =>
  useQuery({
    queryKey: ['sales', 'achieved', p],
    queryFn: () => get<AchievedResponse>(`/sales/management/achieved?${qs(p)}`),
  });
export const useSalesDashboard = (p: PeriodParams) =>
  useQuery({
    queryKey: ['sales', 'dashboard', p],
    queryFn: () => get<DashboardResponse>(`/sales/management/dashboard?${qs(p)}`, { cache: 'no-store' }),
  });
export const useSalesPerformance = (p: PeriodParams, enabled = true) =>
  useQuery({
    queryKey: ['sales', 'performance', p],
    queryFn: () => get<PerformanceResponse>(`/sales/management/performance?${qs(p)}`),
    enabled,
  });
export const useSalesTargets = (p: { period?: string; from?: string; to?: string; userId?: string }) =>
  useQuery({
    queryKey: ['sales', 'targets', p],
    queryFn: () => get<TargetsResponse>(`/sales/management/targets?${qs(p)}`),
  });
export const useSalesLibrary = () =>
  useQuery({
    queryKey: ['sales', 'library'],
    queryFn: () => get<{ items: LibraryDoc[]; canManage: boolean }>('/sales/management/library'),
  });
export const useLibraryHistory = (id: string | null) =>
  useQuery({
    queryKey: ['sales', 'library', id, 'history'],
    queryFn: () =>
      get<{ items: (LibraryDoc & { replacedById?: string })[] }>(`/sales/management/library/${id}/history`),
    enabled: !!id,
  });

/** Current month in Riyadh time, `YYYY-MM`. */
export function currentPeriod(now = new Date()): string {
  return new Date(now.getTime() + 3 * 3_600_000).toISOString().slice(0, 7);
}

const num = (n: number, digits = 0) =>
  n.toLocaleString('ar-SA-u-nu-latn', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
export const tons = (kg: number | null | undefined) =>
  typeof kg === 'number' ? `${num(kg / 1000, 3)} ${i18n.t('sales.kpi.tonUnit')}` : '—';
/** Percent isolated left-to-right so «40%» never shows as «%40» inside Arabic text. */
export const pct = (bp: number | null | undefined) =>
  typeof bp === 'number' ? `\u2066${num(bp / 100, 1)}%\u2069` : '—';
export const days = (d: number | null | undefined) =>
  typeof d === 'number' ? `${num(d, 1)} ${i18n.t('sales.kpi.dayUnit')}` : '—';

/** Display a KPI value in its unit. */
export function formatKpi(unit: KpiUnit, v: number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  switch (unit) {
    case 'halalas':
      return sar(v);
    case 'halalas_per_ton':
      return `${sar(v)} / ${i18n.t('sales.kpi.tonUnit')}`;
    case 'kg':
      return tons(v);
    case 'bp':
      return pct(v);
    case 'days':
      return days(v);
    default:
      return num(v);
  }
}

export const kpiTone: Record<KpiStatus, 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'brand'> = {
  below: 'red',
  achieved: 'green',
  exceeded: 'brand',
  no_target: 'slate',
  no_data: 'slate',
};
