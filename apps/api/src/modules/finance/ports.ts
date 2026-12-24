import type { FinActionDescriptor, FinCaseKind, FinPriority, FinRequestState, FinSourceType } from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';

/**
 * The port each source module exports so Finance acts on its record without owning it [FIN §11 «قاعدة أساسية»;
 * DECISIONS §29 Q2]. The state, the number and the stage log stay on the source record; the port reads it as one
 * normalised row and applies a Finance step through the source's own workflow and rules.
 */
export interface FinSourceRow {
  sourceType: FinSourceType;
  sourceId: string;
  /** The source's own number. */
  number: string;
  departmentCode: string;
  departmentId?: string | null;
  title: string;
  /** The source's own state and its label in the source's words. */
  state: string;
  stateAr: string;
  /** The FIN §5 name of that state (DECISIONS §25 Q3 — one table). */
  finState: FinRequestState;
  kind: FinCaseKind;
  /** In Finance's own table [FIN §3]: a source with other priority codes maps them in its port (ERP-011). */
  priority?: FinPriority;
  /** When the record first reached Finance. */
  receivedAt: Date;
  /** The amount the source carries, when it has one. */
  amountHalalas: number | null;
  payee: { kind: 'supplier' | 'employee' | 'employees'; partyId?: string | null; employeeId?: string | null; name: string };
  supplierInvoiceNumber?: string;
  dueDate?: string | null;
  /** Requester, preparer, sender, owner: segregation rule 1. */
  creatorUserIds: string[];
  /** `source`: the figures are the source's own totals (payroll, settlement, advance) and are never typed by Finance. */
  figuresFrom: 'entered' | 'source';
  /** Flags the source itself carries (a proposed supplier, a late invoice…). */
  flags?: string[];
  /** The source's own record of the Finance decision, when it keeps one (who, when, the approved amount). */
  decision?: { decision: string; byUserId: string | null; at: Date | null; approvedHalalas: number | null } | null;
  /**
   * A payment the source recorded on its own page before the ledger existed (F3): adopted into the ledger once, as it
   * was. From F3 on every payment is a ledger row first and the source's fields are its read copies.
   */
  sourcePayment?: { amountHalalas: number; paidAt: Date | null; byUserId: string | null; reference: string; proofAttachmentId: string | null } | null;
  /** «المشروع أو العقد» as the source names it, and the record it links to (F4: «تقرير المشاريع», the spent figures). */
  projectLabel?: string;
  projectRef?: { type: string; id: string } | null;
  /** «نوع الطلب» of a department request. */
  requestTypeCode?: string;
  /** «تُسدَّد من العهدة»: the custody the department named on the request (Q13). */
  custodyId?: string | null;
  /**
   * FLW-3 [DECISIONS §50]: the source reached its own closed or completed state — the transition, the domain event its
   * module published with it, and when the source entered that state. Unset while the source is open. Finance then
   * closes its approval-only file (`closePending` in `cases.service.ts`); the source says only that it is done, Finance
   * decides what that means.
   */
  sourceClosed?: { event: string; transition: string; at: Date } | null;
  updatedAt: Date;
}

export interface FinSourceDetail {
  row: FinSourceRow;
  /** Read-only facts for the review page, in the source's own words. */
  facts: { labelAr: string; value: string }[];
  attachments: { attachmentId: string; labelAr: string }[];
  /** The source's own history, oldest first. */
  log: { at: Date; byName: string; labelAr: string; note: string }[];
  /** Finance steps the caller may take now (the source's workflow filtered to the Finance side). */
  actions: FinActionDescriptor[];
  /** Where the record's own page is. */
  sourceLink: string;
  extra: Record<string, unknown>;
}

export interface FinPaidInfo {
  /** The ledger's total for this record now (payments less reversals) and the approved amount. */
  paidHalalas: number;
  approvedHalalas: number;
  full: boolean;
  /** The row just written was a reversal. */
  reversed: boolean;
  last: { number: string; amountHalalas: number; paidAt: string; method: string; reference: string; proofAttachmentId: string | null };
}

export interface FinSourcePort {
  sourceType: FinSourceType;
  /** Rows changed at or after `since` (or the given ids) that ever reached Finance. */
  rows(q: { since?: Date; ids?: string[]; limit?: number }): Promise<FinSourceRow[]>;
  /** The record as the caller may see it (the source's own access rules; 404 otherwise). */
  detail(req: AuthedRequest, id: string): Promise<FinSourceDetail>;
  /** Apply one Finance step; refuses anything that is not a Finance step of this source. */
  act(req: AuthedRequest, id: string, input: { action: string; reason?: string; note?: string; values: Record<string, unknown> }): Promise<void>;
  /**
   * F3: the ledger changed — the source moves its own state and refreshes its read copies of the payment. Called after
   * the ledger row is written; `full` when the ledger covers the approved amount.
   */
  paid?(req: AuthedRequest, id: string, info: FinPaidInfo): Promise<void>;
  /**
   * The owner type of a payment's proof when the source's own readers already see it on the source record (Marketing's
   * expense, HR's settlement). Otherwise the proof belongs to the ledger row and is for the Finance roles.
   */
  proofOwnerType?: string;
}
