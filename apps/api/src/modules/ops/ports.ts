import type { ClientSession } from 'mongoose';
import type { OpsActionDescriptor, OpsPhase, OpsSourceType } from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { canAccessRecord, hasRecordAccess } from '../../core/access/registry';
import { getWorkflow } from '../../core/workflow/engine';
import { StageLog } from '../../core/workflow/model';

/**
 * OPS-s — a source's visits [SUS §6.2, §9; OPS §2.4; DECISIONS §43 Q21–Q23]: the sources whose readers read the visits of
 * their request and the visits' files, each with the record type under which the source module registered who may open
 * its record (the platform's record-access registry). The source module decides; Operations never re-implements its
 * rule. A source not listed here opens nothing (fail closed): Sales receives the report and the proof of its final visit
 * as files of its own request (plan C8), and no ruling opens Customer Service's transfers.
 */
export const SOURCE_VISIT_READERS: Readonly<Partial<Record<OpsSourceType, string>>> = {
  sus_initiative: 'sustainability_initiative',
  sus_destruction: 'sustainability_destruction',
};
export const opensVisitsToSource = (sourceType: string): boolean =>
  Object.prototype.hasOwnProperty.call(SOURCE_VISIT_READERS, sourceType);

/** Whether the source module lets the caller open this record. False for a source not listed or with no registered check. */
export async function sourceMayOpen(req: AuthedRequest, sourceType: string, sourceId: string): Promise<boolean> {
  const recordType = opensVisitsToSource(sourceType) ? SOURCE_VISIT_READERS[sourceType as OpsSourceType] : undefined;
  if (!recordType || !hasRecordAccess(recordType) || !/^[0-9a-f]{24}$/i.test(sourceId)) return false;
  return canAccessRecord(req, recordType, sourceId);
}

/**
 * The port each source module exports so Operations acts on its record without owning it [OPS §2.1; DECISIONS §28
 * Q1]. The state, the number and the stage log stay on the source record; the port reads it as one normalized row and
 * applies an Operations action through the source's own workflow and rules.
 */
export interface OpsSourceRow {
  sourceType: OpsSourceType;
  sourceId: string;
  /** «رقم الطلب» — the source's own number. */
  number: string;
  /** «القسم المحيل». */
  departmentCode: string;
  /** «تاريخ الإحالة». */
  referredAt: Date;
  /** «الجهة المستفيدة». */
  beneficiary: { name: string; customerId?: string; entityId?: string };
  /** «نوع الخدمة». */
  serviceType: string;
  serviceAr: string;
  /** «المنطقة والمدينة والعنوان» as the source has them. */
  region: string;
  city: string;
  address: string;
  locationUrl: string;
  /** The date the referring side asked for, and the appointment already set on the source. */
  requestedAt: Date | null;
  scheduledAt: Date | null;
  state: string;
  stateAr: string;
  phase: OpsPhase;
  /** The source's own stage deadline (workflow SLA, CS target date); null when it has none. */
  dueAt: Date | null;
  /** The assignee the source itself holds (Sustainability appointment, Customer Service transfer). */
  sourceAssigneeUserId: string | null;
  /** The people of the referring department who follow it (Sales owner, Sustainability requester, CS follow-up owner). */
  followerUserIds: string[];
  /** The contact at the site, when the source has one. */
  contact?: { name: string; phone: string };
  /** «مدة التأجير» (days) of a rental — the expected return of delivered containers. */
  rentalDays?: number;
  updatedAt: Date;
}

export interface OpsSourceDetail {
  row: OpsSourceRow;
  /** Read-only facts for the Operations page, in the source's own words. */
  facts: { labelAr: string; value: string }[];
  attachmentIds: string[];
  /** The source's own history (stage log, events), newest last; an appointment set on a row is a date, never text (QA-e SUS-2). */
  log: { at: Date; byName: string; labelAr: string; note: string; scheduledAt?: Date | null }[];
  /** Operations actions the caller may take now (the source's workflow filtered to the Operations side). */
  actions: OpsActionDescriptor[];
  /** Where the referring department reads the record. */
  sourceLink: string;
  /** Extra read-only blocks the source wants shown (price agreed by Sales, weights received…). */
  extra: Record<string, unknown>;
}

/**
 * QA owner FLW-13 [OPS §2.1, §2.4; DECISIONS §50 «قرارات المالك 2026-12-24»]: the source's own step that closed the request
 * for Operations — its Arabic name in the source's workflow, the reason given with it and when — read from the platform's
 * stage log, which every source writes through `applyTransition`.
 */
export interface OpsSourceClosure {
  code: string;
  labelAr: string;
  reason: string;
  at: Date;
  /** Who took the step (left out of Operations' notices about it). */
  byUserId: string | null;
}
/** The last step of the record's workflow that brought it into `state`, named as the workflow names it; null when none. */
export async function closingStepOf(recordType: string, recordId: string, state: string, workflowType: string): Promise<OpsSourceClosure | null> {
  const s = await StageLog.findOne({ recordType, recordId, toState: state }).sort({ at: -1, _id: -1 }).lean();
  if (!s) return null;
  const def = await getWorkflow(workflowType).catch(() => null);
  const labelAr = def?.transitions.find((t) => t.code === s.transition)?.labelAr ?? def?.states[state]?.labelAr ?? '';
  return { code: s.transition, labelAr, reason: (s.reason ?? '').trim(), at: s.at, byUserId: s.actorUserId ?? null };
}

export interface OpsSourcePort {
  sourceType: OpsSourceType;
  /** Rows changed at or after `since` (or the given ids), that ever reached Operations. */
  rows(q: { since?: Date; ids?: string[]; limit?: number }): Promise<OpsSourceRow[]>;
  /** The record as the caller may see it (the source's own access rules; 404 otherwise). */
  detail(req: AuthedRequest, id: string): Promise<OpsSourceDetail>;
  /** Apply one Operations action; refuses anything that is not an Operations action. */
  act(req: AuthedRequest, id: string, input: { action: string; reason?: string; note?: string; values: Record<string, unknown> }): Promise<void>;
  /** Optional: record what an inspection visit found in the source's own log (Sales scrap assessments). */
  recordFindings?(req: AuthedRequest, id: string, f: { visitAt: Date; result: string; estimatedWeightKg?: number; categories?: string[]; nextAction?: string; visitNumber: string }): Promise<void>;
  /**
   * Optional: the source's own follow-up tasks on the record, raised and marked from Operations' request page through the
   * source's service and its checks (Sales scrap, SAL §5.6; DECISIONS §44 Q38 (c)). Read with `detail` (`extra`).
   */
  addTask?(req: AuthedRequest, id: string, input: Record<string, unknown>): Promise<{ _id: string; taskNumber: string | null }>;
  updateTask?(req: AuthedRequest, id: string, taskId: string, input: Record<string, unknown>): Promise<void>;
  /** Optional: assign the source's own assignee (Customer Service transfers carry theirs). */
  assign?(req: AuthedRequest, id: string, userId: string, session?: ClientSession): Promise<void>;
  /** Optional: the source's step that closed the request for Operations, with its reason (QA owner FLW-13). */
  closedBy?(id: string): Promise<OpsSourceClosure | null>;
  /**
   * Optional: the source's steps that may be taken back (Sales «تم إيقاف المشروع» → «استئناف», «إعادة إلى المبيعات للتعديل»;
   * Operations' «رفض الطلب» of a Sustainability request → «إعادة الإرسال»), by transition code. FLW-13 cancels no visit after
   * one; it tells the visits' people and the desk, who decide.
   */
  reversibleSteps?: readonly string[];
}
