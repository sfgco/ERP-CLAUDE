import { useQuery } from '@tanstack/react-query';
import type { GovPriority, GovTaskStatus } from '@eayni/shared';
import { get } from '@/lib/api';

/** Shapes the Governance API answers with [GOV; DECISIONS §34]; the server decides what each person receives. */
export interface GovMeta {
  member: boolean;
  manager: boolean;
  executive: boolean;
  reader: boolean;
  departmentNameAr: string;
  noPlaceAr: string | null;
  /** «المرفقات الإدارية المعتمدة» in the menu (BD-r د). */
  attachments?: boolean;
  /** The categories of the «الحوكمة» menu the caller reads a file in (GOV-r ج). */
  library?: string[];
  departments: { id: string; nameAr: string; code: string }[];
  priorities: { code: GovPriority; labelAr: string }[];
  taskStatuses: { code: GovTaskStatus; labelAr: string }[];
}
export const useGovMeta = () => useQuery({ queryKey: ['governance', 'meta'], queryFn: () => get<GovMeta>('/governance/meta'), staleTime: 60_000 });

export interface GovFile {
  attachmentId: string;
  fileName: string;
  size: number;
  mimeType: string;
}
export interface GovTaskRow {
  _id: string;
  number: string;
  title: string;
  departmentId: string;
  departmentNameAr: string;
  priority: GovPriority;
  priorityAr: string;
  assignedAt: string;
  dueDate: string;
  status: GovTaskStatus;
  statusAr: string;
  late: boolean;
  assignees: { userId: string; nameAr: string; state: string; stateAr: string }[];
  approvedCount: number;
  awaitingApproval: number;
  myState: string | null;
  createdByName: string;
  completedAt: string | null;
}
export interface GovTask extends Omit<GovTaskRow, 'assignees'> {
  details: string;
  files: GovFile[];
  assignees: {
    userId: string;
    nameAr: string;
    state: string;
    stateAr: string;
    startedAt: string | null;
    reply: { text: string; at: string; files: GovFile[] } | null;
    approvedByName: string | null;
    approvedAt: string | null;
    returnReason: string | null;
    canApprove: boolean;
  }[];
  events: { type: string; typeAr: string; userId: string | null; note: string; byName: string; at: string }[];
  can: { start: boolean; reply: boolean; approve: boolean; acknowledge?: boolean };
  /** R13: the department managers' «مقروء — تم الاطلاع». */
  acknowledgments?: { userId: string; nameAr: string; at: string }[];
}
export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

export const STATUS_TONE: Record<GovTaskStatus, 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'brand'> = {
  new: 'slate',
  in_progress: 'blue',
  completed: 'green',
  late: 'red',
};
