import type { FinActionDescriptor, FinCaseKind, FinRequestState, FinSourceType } from '@eayni/shared';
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
  priority?: string;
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
  /** What the source says was paid (the thin stages that still record their own payment until the ledger takes over). */
  paidHalalas?: number | null;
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

export interface FinSourcePort {
  sourceType: FinSourceType;
  /** Rows changed at or after `since` (or the given ids) that ever reached Finance. */
  rows(q: { since?: Date; ids?: string[]; limit?: number }): Promise<FinSourceRow[]>;
  /** The record as the caller may see it (the source's own access rules; 404 otherwise). */
  detail(req: AuthedRequest, id: string): Promise<FinSourceDetail>;
  /** Apply one Finance step; refuses anything that is not a Finance step of this source. */
  act(req: AuthedRequest, id: string, input: { action: string; reason?: string; note?: string; values: Record<string, unknown> }): Promise<void>;
}
