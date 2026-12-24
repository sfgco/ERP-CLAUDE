import type { ClientSession } from 'mongoose';
import { Attachment } from '../../core/files/model';
import { User } from '../../core/auth/model';
import { BdEvent } from './model';
import type { Id } from '../../db';

/**
 * Small pieces every BD record shares [BD §1.6; plan §5.9]: the append-only event log, the file rows of a record, names of
 * people and departments. Nothing here writes another department's record.
 */
export async function logBdEvent(
  e: { recordType: string; recordId: Id; type: string; note?: string; data?: unknown; byUserId?: Id; byName?: string; at?: Date },
  session?: ClientSession,
): Promise<void> {
  await BdEvent.create([{ ...e, at: e.at ?? new Date() }], session ? { session } : {});
}

export async function eventsOf(recordType: string, recordId: Id) {
  const rows = await BdEvent.find({ recordType, recordId }).sort({ at: 1 }).lean();
  return rows.map((e) => ({ type: e.type, note: e.note ?? '', data: e.data ?? null, byName: e.byName ?? '', at: e.at }));
}

export async function fileRows(ids: unknown[]) {
  const uniq = [...new Set((ids ?? []).map(String))];
  if (!uniq.length) return [];
  const rows = await Attachment.find({ _id: { $in: uniq } }).select('originalName size mimeType').lean();
  const byId = new Map(rows.map((a) => [String(a._id), a]));
  return uniq.map((id) => ({ attachmentId: id, fileName: byId.get(id)?.originalName ?? '', size: byId.get(id)?.size ?? 0, mimeType: byId.get(id)?.mimeType ?? '' }));
}

export async function userNames(ids: unknown[]): Promise<Map<string, string>> {
  const uniq = [...new Set(ids.filter(Boolean).map(String))];
  if (!uniq.length) return new Map();
  const rows = await User.find({ _id: { $in: uniq } }).select('displayNameAr').lean();
  return new Map(rows.map((u) => [String(u._id), u.displayNameAr ?? '']));
}

/** An active account in one of `departmentIds` (Q13, Q17); null when there is none. */
export async function activeUserIn(userId: string, departmentIds: (string | null | undefined)[]) {
  const ids = departmentIds.filter(Boolean).map(String);
  const u = await User.findOne({ _id: userId, status: 'active', deletedAt: null }).select('displayNameAr departmentId').lean();
  if (!u || !u.departmentId || !ids.includes(String(u.departmentId))) return null;
  return u;
}

export const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
