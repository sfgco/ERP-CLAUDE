import type { CalendarSharedRule } from '@eayni/shared';
import type { AuthedRequest } from '../http/context';
import { canAccessRecord } from '../access/registry';
import { getSetting } from '../settings/service';
import { Department } from '../org/model';
import type { CalendarItem } from './sources';

/**
 * «التقويم المشترك» by the linked request [EP §13; MKT §9; DECISIONS §40 Q23, Q24]. The rules are the setting
 * `calendar.sharedRules` (golden rule 10; the owner's values, «مؤقت حتى اعتماد المالك»). The core holds no knowledge of
 * any department's records: the module that owns a record type tells the calendar which conditions hold for one of its
 * records, and whether a viewer may read it. A module may also hand the shared calendar read-only items of its own
 * (a `source` rule) — the seam a later slice uses for Operations' visits (OPS_REVIEW_PLAN, CAL-ops).
 */

export interface SharedCalendarLinkReader {
  /** The conditions that hold for the record now (names its module defines), or null when the record is gone. */
  conditions: (recordId: string) => Promise<string[] | null>;
  /** Whether the viewer may read the record in the shared calendar; without it, the module's record access decides. */
  mayRead?: (req: AuthedRequest, recordId: string) => Promise<boolean>;
}
const readers = new Map<string, SharedCalendarLinkReader>();
/** Registered by the module that owns the record type (its read functions, never its models from here). */
export function registerSharedCalendarLink(recordType: string, reader: SharedCalendarLinkReader): void {
  readers.set(recordType, reader);
}

/** Read-only items a module returns for the viewer of the shared calendar; the module decides what each viewer gets. */
export type SharedCalendarSource = (req: AuthedRequest, from: Date, to: Date) => Promise<CalendarItem[]>;
const sources = new Map<string, SharedCalendarSource>();
export function registerSharedCalendarSource(name: string, fn: SharedCalendarSource): void {
  sources.set(name, fn);
}

export const sharedCalendarRules = (): Promise<CalendarSharedRule[]> => getSetting('calendar.sharedRules');

const NO_RULES = { ruleDepartmentIds: [] as string[], sharedRuleKeys: [] as string[] };

async function departmentCode(id: unknown): Promise<string | undefined> {
  if (!id) return undefined;
  return (await Department.findOne({ _id: id, deletedAt: null }).select('code').lean())?.code;
}

/**
 * The departments the rules add to an event linked to `link` (applied when the event is created and when its link
 * changes — DECISIONS §40 Q23). A rule matches when its link type is the event's, one of its conditions holds for the
 * record (none listed = any record of the type), the event needs Marketing when the rule asks it, and the organizer's
 * department is one the rule starts from (none listed = any). The organizer's department is always added. A rule whose
 * department code names no department adds nothing for that code; nothing is flagged.
 */
export async function applySharedRules(input: {
  link?: { type?: string | null; id?: string | null } | null;
  needsMarketing?: boolean | null;
  organizerDepartmentId?: unknown;
}): Promise<{ ruleDepartmentIds: string[]; sharedRuleKeys: string[] }> {
  const type = input.link?.type;
  const id = input.link?.id;
  if (!type || !id) return NO_RULES;
  const rules = (await sharedCalendarRules()).filter((r) => r.linkType === type);
  if (!rules.length) return NO_RULES;
  const reader = readers.get(type);
  // Read once, only when a rule needs it: null = the record is gone, and then no rule holds.
  let held: string[] | null | undefined;
  const conditionsHeld = async () => {
    if (held === undefined) held = reader ? await reader.conditions(id) : [];
    return held;
  };
  const organizerCode = await departmentCode(input.organizerDepartmentId);
  const matched: CalendarSharedRule[] = [];
  for (const r of rules) {
    if (r.needsMarketing && !input.needsMarketing) continue;
    if (r.fromDepartmentCodes?.length && (!organizerCode || !r.fromDepartmentCodes.includes(organizerCode)))
      continue;
    const facts = await conditionsHeld();
    if (!facts) continue;
    if (r.conditions?.length && !r.conditions.some((c) => facts.includes(c))) continue;
    matched.push(r);
  }
  if (!matched.length) return NO_RULES;
  const codes = [...new Set(matched.flatMap((r) => r.departmentCodes))];
  const depts = await Department.find({ code: { $in: codes }, deletedAt: null })
    .select('_id')
    .lean();
  const ids = new Set(depts.map((d) => String(d._id)));
  if (input.organizerDepartmentId) ids.add(String(input.organizerDepartmentId));
  return { ruleDepartmentIds: [...ids], sharedRuleKeys: matched.map((r) => r.key) };
}

/** Whether the viewer may read the linked record in the shared calendar — the owning module's answer. */
export async function mayReadSharedLink(
  req: AuthedRequest,
  link: { type?: string | null; id?: string | null } | null | undefined,
): Promise<boolean> {
  if (!link?.type || !link.id) return false;
  const reader = readers.get(link.type);
  return reader?.mayRead ? reader.mayRead(req, link.id) : canAccessRecord(req, link.type, link.id);
}

/** Department codes named by the rules (where events start from and who sees them): the menu entry's audience (Q24). */
export async function sharedRuleDepartmentCodes(): Promise<string[]> {
  const rules = await sharedCalendarRules();
  return [...new Set(rules.flatMap((r) => [...r.departmentCodes, ...(r.fromDepartmentCodes ?? [])]))];
}

/**
 * Items of the `source` rules for the viewer: a source is asked only when the viewer's department is one its rule
 * names, and returns what its module lets this viewer see. An unregistered source returns nothing.
 */
export async function collectSharedSourceItems(
  req: AuthedRequest,
  from: Date,
  to: Date,
): Promise<CalendarItem[]> {
  const rules = (await sharedCalendarRules()).filter((r) => r.source && sources.has(r.source));
  if (!rules.length) return [];
  const mine = await departmentCode(req.auth.user.departmentId);
  if (!mine) return [];
  const out: CalendarItem[] = [];
  const seen = new Set<string>();
  for (const r of rules) {
    if (!r.departmentCodes.includes(mine) || seen.has(r.source!)) continue;
    seen.add(r.source!);
    out.push(...(await sources.get(r.source!)!(req, from, to)));
  }
  return out;
}
