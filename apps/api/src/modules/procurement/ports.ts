import type { PrcActionDescriptor, PrcCaseActionInput, PrcPhase, PrcPriority, PrcSourceType, PrcSupplyState } from '@eayni/shared';
import type { ClientSession, Types } from 'mongoose';
import type { AuthedRequest } from '../../core/http/context';
import type { Id } from '../../db';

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
  /** P2: Finance returned it to Procurement for completion (PRC §4 «يحتاج استكمال بيانات»). */
  returnedByFinance?: boolean;
  /** P2: Finance's decision as the source recorded it, and when it reached or left Finance. */
  financeDecision?: 'approved' | 'rejected' | null;
  financeAt?: Date | null;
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

/** A quote a source recorded before this module (Q23): adopted once, as it was. */
export interface PrcLegacyQuote {
  /** Unique per source quote — the adoption is idempotent on it. */
  key: string;
  /** Marketing's ticket quote keeps its own id (the ticket's read copy carries it). */
  _id?: Types.ObjectId;
  supplierName: string;
  partyId?: string | null;
  /** Null when the source never recorded an amount (a Sales quote file). */
  totalHalalas: number | null;
  deliveryDays?: number | null;
  attachmentId: string;
  notes?: string;
  addedByUserId?: Id | null;
  addedByName?: string;
  at?: Date | null;
}
/** The read copy a source keeps of a quote entered on Procurement's page (Marketing lists its quotes). */
export interface PrcQuoteCopy {
  _id: string;
  supplierName: string;
  partyId: string | null;
  totalHalalas: number;
  deliveryDays: number | null;
  attachmentId: string;
  notes: string;
  supersedesId: string | null;
}

export interface PrcSourcePort {
  sourceType: PrcSourceType;
  /** The owner type the source's files are claimed under, so its own readers (and Finance) open the quote files. */
  attachmentOwnerType: string;
  /** P2 (Q23): the quotes the source holds from before this module. */
  legacyQuotes?(id: string): Promise<PrcLegacyQuote[]>;
  /** P2: a quote was added on Procurement's page — the source writes its read copy in the same transaction. */
  quoteAdded?(req: AuthedRequest, id: string, quote: PrcQuoteCopy, session?: ClientSession): Promise<void>;
  /** Rows of the sources that ever reached Procurement, changed since `since` (or the given ids). */
  rows(opts: { since?: Date; ids?: string[]; limit?: number }): Promise<PrcSourceRow[]>;
  /** The source as the caller may see it (404 when he may not open it). */
  detail(req: AuthedRequest, id: string): Promise<PrcSourceDetail>;
  /** One Procurement step through the source's workflow. */
  act(req: AuthedRequest, id: string, input: PrcCaseActionInput): Promise<void>;
  /** P3: ordering on this source and the steps the order and its receipts move it through. */
  supply?: PrcSupplyHooks;
  /** P5 [PRC §8]: when each record was last handed to Finance — the source's own log. */
  financeSentAt?(ids: string[]): Promise<Map<string, Date>>;
}

/**
 * P3 [PRC §5; docs/PRC_PLAN.md §4.4; DECISIONS §31 Q9, Q11, Q18]: what a source says about ordering, and how its own
 * workflow follows the order — the module's request «بانتظار التوريد … تم الاستلام», Sales «قيد المعالجة / تم الإنجاز»,
 * Marketing «قيد التنفيذ / قيد المعالجة / تم التسليم». Each hook keeps every rule of the source.
 */
export interface PrcSupplyHooks {
  /** Registry containers may be ordered on this source (a department's request; Sales' containers go to the customer). */
  registryAllowed: boolean;
  /** The source confirms receipts on its own page (Marketing's «تأكيد الاستلام»). */
  confirmsOnSource: boolean;
  /**
   * The source's transitions open their own transaction (Sales, Marketing): its steps run right after the order's
   * transaction commits, never inside it (a file the receipt claimed would otherwise conflict).
   */
  afterCommit: boolean;
  /** Finance's approval as the source recorded it: the supplier party, the amount and the quote. */
  approval(id: string): Promise<{ approved: boolean; partyId: string | null; supplierName: string; amountHalalas: number | null; quoteId: string | null }>;
  orderIssued(req: AuthedRequest, id: string, session?: ClientSession): Promise<void>;
  supplyStarted(req: AuthedRequest, id: string, session?: ClientSession): Promise<void>;
  supplyChanged(req: AuthedRequest, id: string, s: { from: PrcSupplyState; to: PrcSupplyState; documentAttachmentId?: string; day?: string }, session?: ClientSession): Promise<void>;
}
