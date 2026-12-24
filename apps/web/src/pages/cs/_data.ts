import { useQuery } from '@tanstack/react-query';
import { get } from '@/lib/api';

/** Customer Service [CS §6] — shared types, queries and helpers of the department's screens. */
export type Tone = 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'brand';
export const STATE_TONE: Record<string, Tone> = { new: 'slate', in_progress: 'blue', awaiting_reply: 'amber', transferred: 'brand', completed: 'green', closed: 'slate' };
export const TRANSFER_TONE: Record<string, Tone> = { new: 'slate', in_progress: 'blue', awaiting_reply: 'amber', completed: 'green', returned: 'red', closed: 'slate' };
export const PRIORITY_TONE: Record<string, Tone> = { high: 'red', medium: 'amber', low: 'slate' };

export interface CsMeta {
  member: boolean;
  manager: boolean;
  platforms: string[];
  agents: { userId: string; fullNameAr: string }[];
  channels: { channel: string; labelAr: string; connected: boolean; adapters: string[] }[];
  leadEntityTypes: string[];
  segments: { code: string; labelAr: string }[];
  marketing: boolean;
  sandbox: boolean;
  can: Record<'viewConversations' | 'createConversation' | 'assign' | 'viewCustomers' | 'createCustomer' | 'editLists', boolean> & Record<string, boolean>;
}
export const useCsMeta = () => useQuery({ queryKey: ['cs', 'meta'], queryFn: () => get<CsMeta>('/cs/meta'), staleTime: 5 * 60_000 });

export interface ConversationCard {
  _id: string;
  number: string;
  customerId: string | null;
  customerNumber: string | null;
  customerName: string;
  phone: string | null;
  organizationName: string | null;
  linked: boolean;
  channel: string;
  channelAr: string;
  platform: string | null;
  type: string;
  typeAr: string;
  subject: string;
  assigneeUserId: string | null;
  assigneeName: string;
  priority: string;
  priorityAr: string;
  state: string;
  stateAr: string;
  open: boolean;
  transferredToCode: string | null;
  repeatedComplaint: boolean;
  receivedAt: string;
  firstResponseAt: string | null;
  responseDueAt: string | null;
  resolveDueAt: string | null;
  completedAt: string | null;
  closedAt: string | null;
  ratingScore: number | null;
  responseOverdue: boolean;
  resolutionOverdue: boolean;
}
export interface CustomerCard {
  _id: string;
  number: string;
  kind: 'organization' | 'individual';
  nameAr: string;
  phone: string | null;
  email: string | null;
  region: string | null;
  city: string | null;
  status: string;
  ownerName: string;
}
export interface CustomerBase extends CustomerCard {
  organizationType: string | null;
  activity: string | null;
  source: string;
  contacts: { _id: string; nameAr: string; jobTitle: string | null; phone: string | null; email: string | null }[];
}
export interface MessageRow {
  _id: string;
  kind: 'inbound' | 'outbound' | 'call' | 'internal_note';
  channel: string;
  body: string;
  attachmentIds: string[];
  authorName: string;
  occurredAt: string;
  source: string;
  call: { direction: string; outcome: string; followUpTaskId: string | null; followUpTaskNumber: string | null } | null;
  delivery: string | null;
}
export interface LogRow {
  _id: string;
  type: string;
  from: string | null;
  to: string | null;
  note: string;
  fields: string[];
  byName: string;
  at: string;
}
export interface ActionView {
  code: string;
  labelAr: string;
  requireReason: boolean;
}
export interface ConversationFull extends ConversationCard {
  details: string;
  contact: { name: string; phone: string | null; organizationName: string | null; email: string | null } | null;
  customer: CustomerBase | null;
  attachmentIds: string[];
  resolution: string;
  rating: { score: number; comment: string; at: string; source: string } | null;
  previous: { _id: string; number: string; subject: string; typeAr: string; stateAr: string } | null;
  waitedMinutes: number;
  targetsSet: { response: boolean; resolution: boolean };
  messages: MessageRow[];
  suggestedCustomers: CustomerCard[];
  earlier: { _id: string; number: string; subject: string; type: string; typeAr: string; stateAr: string; receivedAt: string }[];
  actions: ActionView[];
  can: Record<'message' | 'edit' | 'take' | 'assign' | 'link' | 'rate' | 'transfer' | 'lead', boolean> & Record<string, boolean>;
  log: LogRow[];
  transfers: TransferCard[];
  lead: LeadCard | null;
}

export function query(params: Record<string, string | number | boolean | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '' && v !== false) sp.set(k, String(v));
  const s = sp.toString();
  return s ? `?${s}` : '';
}
export const overdueOf = (c: { responseOverdue: boolean; resolutionOverdue: boolean }) => c.responseOverdue || c.resolutionOverdue;

// ---- C2: transfers and leads [CS §6.7, §6.8] ---------------------------------------------------------
export interface TransfersMeta {
  cs: boolean;
  canTransfer: boolean;
  manager: boolean;
  receiving: string | null;
  receivingManager: boolean;
  /** R11: a member of a department whose manager directs every transfer — he sees only what is assigned to him. */
  routed?: boolean;
  departments: { code: string; nameAr: string; topics: string[] }[];
}
export const useTransfersMeta = () => useQuery({ queryKey: ['cs', 'transfers', 'meta'], queryFn: () => get<TransfersMeta>('/cs/transfers/meta'), staleTime: 5 * 60_000 });

export interface TransferCard {
  _id: string;
  number: string;
  customerName: string;
  customerNumber: string | null;
  customerId: string | null;
  conversationId: string | null;
  conversationNumber: string | null;
  fromDepartmentAr: string;
  toDepartmentCode: string;
  toDepartmentAr: string;
  topic: string;
  priority: string;
  importanceAr: string;
  followUpUserId: string;
  followUpName: string;
  assigneeUserId: string | null;
  assigneeName: string;
  transferredAt: string;
  targetDate: string | null;
  state: string;
  stateAr: string;
  open: boolean;
  pending: boolean;
  misrouted: boolean;
  resultAt: string | null;
  closedAt: string | null;
  overdue: boolean;
}
export interface TransferFull extends TransferCard {
  description: string;
  attachmentIds: string[];
  result: string;
  resultByName: string;
  resultAttachmentIds: string[];
  question: string;
  answer: string;
  misroutedInfo: { reason: string; by: string; byName: string; at: string } | null;
  withdrawn: boolean;
  actions: ActionView[];
  can: Record<'follow' | 'take' | 'assign', boolean>;
  side: 'cs' | 'receiving';
  log: LogRow[];
}
export interface LeadCard {
  _id: string;
  number: string;
  customerName: string;
  contactName: string;
  phone: string;
  region: string;
  city: string;
  entityType: string;
  interest: string;
  channel: string;
  targetDepartment: string;
  referredAt: string;
  referredByName: string;
  assigneeName: string;
  state: string;
  outcome: string;
  open: boolean;
  converted: boolean;
  conversationId: string | null;
  conversationNumber: string | null;
}

// ---- C3: the customer file with the shared data [CS §6.6] --------------------------------------------------
export type ShareFileKind = 'contract_file' | 'invoice_file' | 'certificates';
export interface CustomerFile {
  customer: CustomerBase & { segment: string | null };
  conversations: ConversationCard[];
  counts: { conversations: number; open: number; complaints: number };
  data: {
    contracts?: { _id: string; number: string; contractType: string; startDate: string; endDate: string; stateAr: string; schedule: { plannedAt: string; kind: string; status: string; doneAt: string | null }[]; hasSignedFile: boolean; canDownload: boolean; canSend: boolean }[];
    lastInvoice?: { _id: string; number: string; externalNumber: string; issueDateTime: string; dueDate: string; totalHalalas: number; collectionStateAr: string; hasFile: boolean; canDownload: boolean; canSend: boolean } | null;
    /** Sales requests, and (QA owner FLW-15) the field visits on the customer's transfers to Operations — `visitNumber` set. */
    requests?: { _id: string; number: string; typeAr: string; title: string; createdAt: string | null; stateAr: string; closed: boolean; visitAt: string | null; completedAt: string | null; weightKg: number | null; closingOutcome: string | null; visitNumber?: string; visitTypeAr?: string; visitReason?: string | null }[];
    weights?: { rows: { _id: string; number: string; receivedOn: string | null; sourceLabel: string; totalKg: number; lines: { materialName: string; weightKg: number }[] }[]; totalKg: number };
    certificates?: { _id: string; number: string; kindAr: string; issuedAt: string; attachmentId: string; canDownload: boolean; canSend: boolean }[];
    complaints?: { _id: string; number: string; subject: string; stateAr: string; receivedAt: string; repeatedComplaint: boolean }[];
    salesLog?: { _id: string; at: string; methodAr: string; authorName: string }[];
  };
  hidden: { kind: string; labelAr: string }[];
  can: { setSegment: boolean };
  segments: { code: string; labelAr: string }[];
}
export const sar = (halalas: number) => new Intl.NumberFormat('ar-SA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(halalas / 100);
export const kg = (v: number) => new Intl.NumberFormat('ar-SA').format(v);
