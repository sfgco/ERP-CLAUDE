import { useQuery } from '@tanstack/react-query';
import type { KpiComparison, MktActualSource, MktKpiStatus, MktMetricUnit } from '@eayni/shared';
import { get } from '@/lib/api';
import i18n from '@/i18n';

/** Marketing [MKT] — shared types, queries and formatters of the Marketing screens. */

export interface ListMeta {
  key: string;
  labelAr: string;
  values: string[];
  provisional: boolean;
}
export interface MarketingMeta {
  departmentId: string;
  lists: Record<'platforms' | 'campaignKinds' | 'contractKinds' | 'extraContentTypes' | 'eventKinds' | 'prepStatuses', ListMeta>;
  members: { userId: string; fullNameAr: string }[];
  campaignReportDays: number;
  can: {
    createProject: boolean;
    manageLists: boolean;
    designAnalysis: boolean;
    setTargets: boolean;
    approvePlans: boolean;
    editPlans: boolean;
    publishContent: boolean;
  };
}
export interface ProjectCard {
  _id: string;
  number: string;
  nameAr: string;
  state: string;
  stateAr: string;
  ownerUserId: string;
  ownerName: string;
  platforms: string[];
  segments: string[];
  startDate: string;
  endDate: string | null;
  onProject: boolean;
  canOpen?: boolean;
}
export interface ProjectFull extends ProjectCard {
  restricted: boolean;
  strategy?: string;
  plannedBudgetHalalas?: number | null;
  logoAttachmentId?: string | null;
  members?: { userId: string; fullNameAr: string }[];
  counts?: { campaigns: number; contracts: number; accounts: number; openTasks: number };
  can?: {
    edit: boolean;
    manage: boolean;
    accounts: boolean;
    accountsEdit: boolean;
    addContract: boolean;
    addCampaign: boolean;
    addContent: boolean;
    recordActuals: boolean;
    designAnalysis: boolean;
  };
}
export interface HistoryEvent {
  _id: string;
  recordType: string;
  type: string;
  from?: string;
  to?: string;
  note?: string;
  fields?: string[];
  /** «جدولة النشر»: the publish time as a date (QA-e SUS-2); older rows carry it as text in the note. */
  scheduledAt?: string | null;
  byName?: string;
  at: string;
}
export interface Campaign {
  _id: string;
  number: string;
  projectId: string;
  projectName: string;
  nameAr: string;
  kind: string;
  segments: string[];
  platforms: string[];
  ownerUserId: string;
  ownerName: string;
  startDate: string;
  endDate: string;
  state: 'planned' | 'running' | 'ended' | 'cancelled';
  stateAr: string;
  plannedBudgetHalalas: number | null;
  description: string;
  report: { dueAt: string | null; submittedAt: string | null; attachmentId: string | null; summary: string; status: 'submitted' | 'not_due' | 'due' | 'overdue' };
  history?: HistoryEvent[];
  can?: { edit: boolean; submitReport: boolean };
}
export interface PlanCard {
  _id: string;
  number: string;
  kind: 'annual' | 'content_month' | 'operating';
  kindAr: string;
  year: number;
  month: number | null;
  title: string;
  state: 'draft' | 'awaiting_executive' | 'approved' | 'returned';
  stateAr: string;
  version: number;
  current: boolean;
  projectId: string | null;
  authorName: string;
  submittedAt: string | null;
  decidedAt: string | null;
  decidedByName: string | null;
  decisionReason: string | null;
  adherence: { total: number; due: number; done: number; overdue: number; bp: number | null };
}
export interface PlanItem {
  _id: string;
  title: string;
  date: string;
  platform: string | null;
  contentType: string | null;
  contentTypeAr: string | null;
  projectId: string | null;
  projectName: string | null;
  campaignId: string | null;
  campaignName: string | null;
  ownerUserId: string | null;
  ownerName: string | null;
  notes: string;
  status: 'planned' | 'done' | 'missed';
  overdue: boolean;
  canMark: boolean;
}
export interface PlanFull extends PlanCard {
  attachmentId: string | null;
  items: PlanItem[];
  versions: { _id: string; number: string; version: number; state: string; current: boolean }[];
  history: HistoryEvent[];
  transitions: { code: string; labelAr: string; requireReason: boolean }[];
  can: { edit: boolean; newVersion: boolean };
}
export interface ContentItem {
  _id: string;
  projectId: string;
  projectName: string;
  campaignId: string | null;
  campaignName: string | null;
  platform: string;
  contentType: string;
  contentTypeAr: string;
  title: string;
  state: string;
  stateAr: string;
  createdByName: string;
  publishedAt: string | null;
  publishedUrl: string | null;
  decidedByName: string | null;
  decisionReason: string | null;
  canSubmit: boolean;
  canDecide: boolean;
  scheduledAt: string | null;
  publishAuto: boolean;
  publishAttempts: number;
  lastPublishError: string | null;
  publishFailed: boolean;
  publishedVia: string | null;
  canSchedule: boolean;
  canPublish: boolean;
}
export interface KpiCard {
  code: string;
  nameAr: string;
  unit: MktMetricUnit;
  direction: 'higher' | 'lower';
  period: string;
  actual: number | null;
  target: number | null;
  targetFrom: string | null;
  achievementBp: number | null;
  remaining: number | null;
  status: MktKpiStatus;
  statusAr: string;
  expectedNow: number | null;
  pace: 'ahead' | 'behind' | null;
  sources: MktActualSource[];
  /** «آخر إدخال» of a typed or imported figure (DECISIONS §45 Q21). */
  enteredAt?: string | null;
  /** Against the whole month before once the month is complete (Q1); `untilEnd` while it runs. */
  compare?: KpiComparison | null;
  untilEnd?: boolean;
  pendingSlice: string | null;
  link: string | null;
}
export interface MetricRow {
  code: string;
  nameAr: string;
  unit: MktMetricUnit;
  kind: 'builtin' | 'custom';
  description: string;
  kpi: boolean;
  analysis: boolean;
  active: boolean;
  entry: 'formula' | 'computed' | 'computed_or_typed' | 'typed';
  pendingSlice: string | null;
}
export interface TargetRow {
  _id: string;
  key: string;
  metricCode: string;
  metricNameAr: string;
  unit: MktMetricUnit;
  period: string;
  scope: 'department' | 'project' | 'campaign';
  scopeId?: string;
  scopeName: string | null;
  platform?: string;
  value: number;
  previousValue: number | null;
  version: number;
  withdrawn: boolean;
  reason?: string;
  byName?: string;
  at: string;
}
export interface AnalysisCell {
  metricCode: string;
  campaignId: string | null;
  campaignName: string | null;
  platform: string | null;
  value: number;
  source: MktActualSource;
  all: { source: MktActualSource; value: number; sourceDetail?: string | null; asOf?: string | null; byName?: string | null }[];
}
export interface ProjectAnalysis {
  project: { _id: string; number: string; nameAr: string; platforms: string[] };
  period: string;
  form: { version: number; designed: boolean; metricCodes: string[]; byName: string | null; at: string | null };
  available: { code: string; nameAr: string; unit: MktMetricUnit; kind: string; description: string }[];
  cards: KpiCard[];
  entryMetrics: { code: string; nameAr: string; unit: MktMetricUnit; counted: boolean }[];
  cells: AnalysisCell[];
  history: { period: string; values: Record<string, { actual: number | null; target: number | null; status: MktKpiStatus }> }[];
  campaigns: { _id: string; number: string; nameAr: string }[];
  note: { topRegions: string[]; notes: string; byName: string; at: string } | null;
  can: { design: boolean; record: boolean; setTargets: boolean };
}

const qs = (params: Record<string, string | number | boolean | undefined | null>) => {
  const s = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '' && v !== false)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join('&');
  return s ? `?${s}` : '';
};
export const query = qs;

export const useMarketingMeta = () =>
  useQuery({ queryKey: ['mkt', 'meta'], queryFn: () => get<MarketingMeta>('/marketing/meta'), staleTime: 60_000 });
export const useProjects = (p: { state?: string; mine?: boolean; q?: string } = {}, enabled = true) =>
  useQuery({
    queryKey: ['mkt', 'projects', p],
    queryFn: () => get<{ items: ProjectCard[]; total: number; canCreate: boolean }>(`/marketing/projects${qs(p)}`),
    enabled,
  });
export const useProject = (id?: string) =>
  useQuery({ queryKey: ['mkt', 'project', id], queryFn: () => get<ProjectFull>(`/marketing/projects/${id}`), enabled: !!id });
export const useCampaigns = (p: { projectId?: string; state?: string; reportDue?: boolean; period?: string } = {}, enabled = true) =>
  useQuery({
    queryKey: ['mkt', 'campaigns', p],
    queryFn: () => get<{ items: Campaign[]; total: number }>(`/marketing/campaigns${qs(p)}`),
    enabled,
  });
export const usePlans = (p: Record<string, string | number | boolean | undefined> = {}, enabled = true) =>
  useQuery({
    queryKey: ['mkt', 'plans', p],
    queryFn: () => get<{ items: PlanCard[]; total: number; canCreate: boolean }>(`/marketing/plans${qs(p)}`),
    enabled,
  });
export const useContent = (p: Record<string, string | undefined> = {}, enabled = true) =>
  useQuery({
    queryKey: ['mkt', 'content', p],
    queryFn: () =>
      get<{ items: ContentItem[]; total: number; contentTypes: { code: string; labelAr: string }[] }>(`/marketing/content${qs(p)}`),
    enabled,
  });

/** Current month in Riyadh time, `YYYY-MM`. */
export function currentPeriod(now = new Date()): string {
  return new Date(now.getTime() + 3 * 3_600_000).toISOString().slice(0, 7);
}
const num = (n: number, digits = 0) => n.toLocaleString('ar-SA-u-nu-latn', { maximumFractionDigits: digits });
/** Percent isolated left-to-right so «40%» never shows as «%40» inside Arabic text. */
export const pct = (bp: number | null | undefined) => (typeof bp === 'number' ? `⁦${num(bp / 100, 1)}%⁩` : '—');
export const sar = (halalas?: number | null) =>
  typeof halalas === 'number' ? `${num(halalas / 100, 2)} ${i18n.t('common.currency')}` : '—';
/** A figure in its own unit: a count, a rate or an amount. */
export function figure(unit: MktMetricUnit, v: number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  return unit === 'bp' ? pct(v) : unit === 'halalas' ? sar(v) : num(v);
}
/** What the user types for a unit → the stored integer (percent → basis points, SAR → halalas). */
export const toStored = (unit: MktMetricUnit, typed: number) => Math.round(unit === 'count' ? typed : typed * 100);
export const fromStored = (unit: MktMetricUnit, stored: number) => (unit === 'count' ? stored : stored / 100);

export const statusTone: Record<MktKpiStatus, 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'brand'> = {
  in_progress: 'blue',
  achieved: 'green',
  below: 'red',
  exceeded: 'brand',
  no_target: 'slate',
  no_data: 'slate',
};
export const projectTone: Record<string, 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'brand'> = {
  planned: 'slate',
  in_progress: 'blue',
  paused: 'amber',
  completed: 'green',
  cancelled: 'red',
  running: 'blue',
  ended: 'green',
  draft: 'slate',
  awaiting_executive: 'amber',
  approved: 'green',
  returned: 'red',
  published: 'green',
  awaiting_approval: 'amber',
  rejected: 'red',
};
export const sourceTone: Record<MktActualSource, 'slate' | 'blue' | 'brand'> = { manual: 'slate', imported: 'blue', computed: 'brand' };

/**
 * Who may change the status of a shared event (cancel it): its organizer, a manager of the responsible department or
 * an all-scope user [MKT §9; DECISIONS §25]. Mirrors the API rule to hide the button; the API still enforces it.
 */
export function canSetSharedEventStatus(
  ev: { ownerId: string; responsibleDepartmentId?: string | null },
  user: { id: string; departmentId?: string | null; permissions: { resource: string; actions: string[]; scope: string }[] } | null | undefined,
): boolean {
  if (!user) return false;
  const grant = user.permissions.find((p) => p.resource === 'calendar');
  if (!grant?.actions.includes('edit')) return false;
  if (ev.ownerId === user.id || grant.scope === 'all') return true;
  return grant.scope === 'department' && !!ev.responsibleDepartmentId && ev.responsibleDepartmentId === user.departmentId;
}
