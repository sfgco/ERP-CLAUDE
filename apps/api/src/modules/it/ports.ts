import type { ItActionDescriptor, ItCaseActionInput, ItPriority, ItSourceType, ItStatus } from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';

/**
 * The port every source of the IT inbox implements [docs/IT_PLAN.md §3.12; DECISIONS §32 Q1] — shaped like
 * `PrcSourcePort`, `FinSourcePort` and `OpsSourcePort`. The source keeps its number, state and log; IT reads it as one
 * row and acts through the source's own workflow, so every rule of the source (relations, «only the requester closes»,
 * events, notifications) still applies whichever page asked.
 */
export interface ItSourceRow {
  sourceType: ItSourceType;
  sourceId: string;
  number: string;
  title: string;
  /** «نوع الطلب» — the ticket's `itType`, the transfer's topic, «إنهاء خدمة». */
  typeCode: string;
  typeAr: string;
  /** «مقدم الطلب» and «القسم» [IT §7.1]. */
  requesterUserId: string | null;
  requesterName: string;
  departmentId: string | null;
  priority: ItPriority | null;
  /** The source's own state and label, shown beside IT's word (Q2). */
  state: string;
  stateAr: string;
  status: ItStatus;
  assigneeUserId: string | null;
  /** «تاريخ الطلب». */
  createdAt: Date;
  /** «تاريخ المعالجة / وقت بدء الحل». */
  processingStartedAt: Date | null;
  resolvedAt: Date | null;
  closedAt: Date | null;
  /** «تقييم الخدمة» (1–5) given by the requester at close. */
  rating: number | null;
  autoClosed: boolean;
  /** A date the source itself set (CS «الموعد المستهدف», the last working day) — a fact, not an IT rule. */
  sourceDueAt: Date | null;
  sourceDueLabelAr: string;
  /** People who take no IT step on it: the requester (plan §5.3 rule 1), the leaving employee. */
  excludedUserIds: string[];
  updatedAt: Date;
}

export interface ItSourceDetail {
  row: ItSourceRow;
  facts: { labelAr: string; value: string }[];
  attachmentIds: string[];
  log: { at: Date; byName: string; labelAr: string; note: string }[];
  /** IT's steps on the source open to the caller now. */
  actions: ItActionDescriptor[];
  sourceLink: string;
}

export interface ItSourcePort {
  sourceType: ItSourceType;
  /** Rows of the source addressed to IT (all of them, or the given ids). */
  rows(opts: { ids?: string[]; limit?: number }): Promise<ItSourceRow[]>;
  /** The source as the caller may see it (404 when it is not IT's). */
  detail(req: AuthedRequest, id: string): Promise<ItSourceDetail>;
  /** One IT step through the source's workflow. */
  act(req: AuthedRequest, id: string, input: ItCaseActionInput): Promise<void>;
}
