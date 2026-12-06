import type { PrcActionDescriptor, PrcCaseActionInput, PrcPhase, PrcPriority, PrcSourceType } from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';

/**
 * The port every source of Procurement's inbox implements [docs/PRC_PLAN.md §3.11; DECISIONS §31 Q1] — shaped like
 * `OpsSourcePort` and `FinSourcePort`. The source keeps its number, state and stage log; Procurement reads it as one
 * row and acts through the source's own workflow, so every rule of the source (relations, payload, events,
 * notifications) still applies whichever page asked.
 */
export interface PrcSourceRow {
  sourceType: PrcSourceType;
  sourceId: string;
  number: string;
  departmentId: string | null;
  departmentCode: string;
  title: string;
  /** «نوع الطلب» in the source's own words. */
  typeAr: string;
  neededBy: string | null;
  priority: PrcPriority | null;
  estimatedBudgetHalalas: number | null;
  state: string;
  stateAr: string;
  phase: PrcPhase;
  /** When the source first reached Procurement. */
  arrivedAt: Date | null;
  /** The source's own deadline while Procurement holds it (Sales' 3-business-day SLA), if any. */
  dueAt: Date | null;
  /** Who raised, prepared or sent it — they take no Procurement step on it (plan §5.3 rule 1). */
  requesterUserIds: string[];
  /** Who follows it on the source's side (told of Procurement's steps by the source itself). */
  followerUserIds: string[];
  updatedAt: Date;
}

export interface PrcLine {
  description: string;
  quantity: number | null;
  unit: string;
  specifications: string;
}

export interface PrcSourceDetail {
  row: PrcSourceRow;
  facts: { labelAr: string; value: string }[];
  items: PrcLine[];
  attachmentIds: string[];
  log: { at: Date; byName: string; labelAr: string; note: string }[];
  /** Procurement's steps on the source open to the caller now. */
  actions: PrcActionDescriptor[];
  sourceLink: string;
  extra: Record<string, unknown>;
}

export interface PrcSourcePort {
  sourceType: PrcSourceType;
  /** Rows of the sources that ever reached Procurement, changed since `since` (or the given ids). */
  rows(opts: { since?: Date; ids?: string[]; limit?: number }): Promise<PrcSourceRow[]>;
  /** The source as the caller may see it (404 when he may not open it). */
  detail(req: AuthedRequest, id: string): Promise<PrcSourceDetail>;
  /** One Procurement step through the source's workflow. */
  act(req: AuthedRequest, id: string, input: PrcCaseActionInput): Promise<void>;
}
