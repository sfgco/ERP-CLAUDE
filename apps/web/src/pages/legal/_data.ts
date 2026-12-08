import { useQuery } from '@tanstack/react-query';
import type { LegalPriority, LegalRequestType, LegalState } from '@eayni/shared';
import { get } from '@/lib/api';

/** Shapes the Legal API answers with [LEG; DECISIONS §33]; the server decides what each person receives. */
export interface LegalMeta {
  place: boolean;
  officer: boolean;
  manager: boolean;
  canSend: boolean;
  /** The server's reason when the caller has no place in Legal / may not send (owner's walk 2026-12-07, point 5a). */
  noPlaceAr: string | null;
  cannotSendAr: string | null;
  /** The signed-in user's Arabic name: «اسم مقدم الطلب» on «طلب قانوني جديد» (point 7). */
  userNameAr: string;
  senderDepartmentNameAr: string | null;
  managedDepartments: { id: string; nameAr: string }[];
  devMail: boolean;
  /** Legal only: the representative's addresses (the simulator's «From»). */
  representatives?: string[];
  types: { code: LegalRequestType; labelAr: string }[];
  priorities: { code: LegalPriority; labelAr: string }[];
  states: { code: LegalState; labelAr: string }[];
  departments: { id: string; nameAr: string; code: string }[];
}
export const useLegalMeta = () => useQuery({ queryKey: ['legal', 'meta'], queryFn: () => get<LegalMeta>('/legal/meta'), staleTime: 60_000 });

export interface LegalFile {
  attachmentId: string;
  fileName: string;
  size: number;
  mimeType: string;
}
export interface LegalRow {
  _id: string;
  number: string;
  departmentId: string;
  departmentNameAr: string;
  requesterUserId: string;
  requesterNameAr: string;
  sentAt: string;
  type: LegalRequestType;
  typeAr: string;
  typeOther: string;
  title: string;
  priority: LegalPriority;
  priorityAr: string;
  state: LegalState;
  stateAr: string;
  version: number;
  replyCount: number;
  firstReplyAt: string | null;
  lastReplyAt: string | null;
  lastSentAt: string;
  completedAt: string | null;
}
export interface LegalList {
  items: LegalRow[];
  total: number;
  page: number;
  limit: number;
  counts: Record<LegalState, number>;
}
export interface LegalVersionRow {
  version: number;
  kind: 'original' | 'resend';
  type: LegalRequestType;
  typeAr: string;
  typeOther: string;
  title: string;
  details: string;
  priority: LegalPriority;
  priorityAr: string;
  attachments: LegalFile[];
  changeNote: string;
  byNameAr: string;
  at: string;
  current: boolean;
}
export interface LegalMessageRow {
  _id: string;
  version: number;
  direction: 'out' | 'in';
  kind: string;
  kindAr: string;
  from: string;
  to: string[];
  subject: string;
  bodyText: string;
  attachments: LegalFile[];
  attachedManually: boolean;
  byNameAr: string;
  delivery: string;
  deliveryAr: string;
  provider: string | null;
  error: string | null;
  at: string;
}
export interface LegalFull extends LegalRow {
  details: string;
  attachments: LegalFile[];
  replyToken: string | null;
  versions: LegalVersionRow[];
  messages: LegalMessageRow[];
  events: { type: string; labelAr: string; from: string | null; to: string | null; version: number | null; note: string; byNameAr: string; at: string }[];
  can: { sendAgain: boolean; startReview: boolean; reply: boolean; complete: boolean; resend: boolean };
}

export const STATE_TONE: Record<LegalState, 'slate' | 'amber' | 'red' | 'green' | 'blue'> = {
  sent: 'blue',
  under_review: 'amber',
  needs_changes: 'red',
  completed: 'green',
};
export const DELIVERY_TONE: Record<string, 'slate' | 'amber' | 'red' | 'green' | 'blue'> = {
  sent: 'green',
  queued: 'amber',
  failed: 'red',
  no_recipient: 'red',
  received: 'blue',
  recorded: 'slate',
};
export const query = (o: Record<string, unknown>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== '' && v !== undefined && v !== null) p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};
