import type { ClientSession } from 'mongoose';
import type { OpsActionDescriptor, OpsPhase, OpsSourceType } from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';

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
  /** The source's own history (stage log, events), newest last. */
  log: { at: Date; byName: string; labelAr: string; note: string }[];
  /** Operations actions the caller may take now (the source's workflow filtered to the Operations side). */
  actions: OpsActionDescriptor[];
  /** Where the referring department reads the record. */
  sourceLink: string;
  /** Extra read-only blocks the source wants shown (price agreed by Sales, weights received…). */
  extra: Record<string, unknown>;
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
  recordFindings?(req: AuthedRequest, id: string, f: { visitAt: Date; result: string; estimatedWeightKg?: number; categories?: string[]; nextAction?: string }): Promise<void>;
  /**
   * Optional: the source's own follow-up tasks on the record, raised and marked from Operations' request page through the
   * source's service and its checks (Sales scrap, SAL §5.6; DECISIONS §44 Q38 (c)). Read with `detail` (`extra`).
   */
  addTask?(req: AuthedRequest, id: string, input: Record<string, unknown>): Promise<{ _id: string; taskNumber: string | null }>;
  updateTask?(req: AuthedRequest, id: string, taskId: string, input: Record<string, unknown>): Promise<void>;
  /** Optional: assign the source's own assignee (Customer Service transfers carry theirs). */
  assign?(req: AuthedRequest, id: string, userId: string, session?: ClientSession): Promise<void>;
}
