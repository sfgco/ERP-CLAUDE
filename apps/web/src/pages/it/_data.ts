import { useQuery } from '@tanstack/react-query';
import type { ItActionDescriptor, ItPriority, ItSourceType, ItStatus } from '@eayni/shared';
import { get } from '@/lib/api';

/** Shapes the IT API answers with [IT §7.1; DECISIONS §32]; the server decides what each role receives. */
export interface ItMeta {
  staff: boolean;
  manager: boolean;
  executive: boolean;
  reader: boolean;
  sources: { code: ItSourceType; labelAr: string }[];
  statuses: { code: ItStatus; labelAr: string }[];
  priorities: { code: ItPriority; labelAr: string }[];
  types: { code: string; labelAr: string }[];
  people: { userId: string; fullNameAr: string; manager: boolean }[];
}
export const useItMeta = () => useQuery({ queryKey: ['it', 'meta'], queryFn: () => get<ItMeta>('/it/meta'), staleTime: 60_000 });

export interface ItRow {
  sourceType: ItSourceType;
  sourceAr: string;
  sourceId: string;
  number: string;
  title: string;
  typeCode: string;
  typeAr: string;
  requesterName: string;
  departmentAr: string;
  priority: ItPriority | null;
  priorityAr: string;
  status: ItStatus;
  statusAr: string;
  state: string;
  stateAr: string;
  assigneeUserId: string | null;
  assigneeName: string;
  createdAt: string;
  processingStartedAt: string | null;
  resolvedAt: string | null;
  closedAt: string | null;
  rating: number | null;
  late: boolean;
  dueAt: string | null;
  dueLabelAr: string;
}
export interface ItList {
  items: ItRow[];
  total: number;
  page: number;
  limit: number;
  counts: Record<ItStatus | 'late' | 'unassigned', number>;
  targetsSet: boolean;
}
export interface ItFull extends ItRow {
  facts: { labelAr: string; value: string }[];
  attachmentIds: string[];
  sourceLog: { at: string; byName: string; labelAr: string; note: string }[];
  sourceLink: string;
  actions: ItActionDescriptor[];
  canEdit: boolean;
  notes: string;
  assets: { _id: string; number: string; label: string }[];
  // it3 [DECISIONS §32 Q22, Q24]: the systems the request is about and the outage it belongs to.
  systems: { _id: string; nameAr: string }[];
  outage: { _id: string; number: string; title: string; ongoing: boolean } | null;
  checklist: { code: string; labelAr: string; done: boolean; note: string; at: string | null; byName: string }[];
  log: { type: string; from: string | null; to: string | null; note: string | null; byName: string; at: string }[];
}

export function query(params: Record<string, string | number | boolean | undefined | null>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '' && v !== false) p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}
export const supportPath = (r: { sourceType: string; sourceId: string }) => `/it/support/${r.sourceType}/${r.sourceId}`;
export const STATUS_TONE: Record<ItStatus, 'blue' | 'amber' | 'green' | 'red' | 'slate'> = { new: 'blue', in_progress: 'amber', done: 'green', stalled: 'red' };
