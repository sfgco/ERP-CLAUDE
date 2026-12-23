import { useQuery } from '@tanstack/react-query';
import type { DiscussionKind, DiscussionState } from '@eayni/shared';
import { get, type Paged } from '@/lib/api';

/**
 * Department discussions [SAL §10.3]. `kind: 'general'` is a «موضوع عام» with no record [DECISIONS §40 Q25]; the API
 * returns the kind on every row (an old row reads as `record`).
 */
export interface DiscussionRow {
  _id: string;
  number: string;
  kind: DiscussionKind;
  recordType?: string;
  recordId?: string;
  recordLabel?: string;
  title: string;
  details: string;
  openedByUserId: string;
  openedByName?: string;
  openedByDepartmentName?: string;
  targetDepartmentId: string;
  targetDepartmentName?: string;
  participantUserIds: string[];
  state: DiscussionState;
  lastActivityAt: string;
  createdAt: string;
}
export interface DiscussionEntryRow {
  _id: string;
  kind: 'opened' | 'message' | 'state' | 'participants';
  body?: string;
  fromState?: DiscussionState;
  toState?: DiscussionState;
  auto?: boolean;
  attachmentIds: string[];
  participantUserIds: string[];
  authorUserId: string;
  authorName?: string;
  authorDepartmentName?: string;
  at: string;
}
export interface DiscussionDetail extends DiscussionRow {
  attachmentIds: string[];
  participants: { userId: string; name: string; departmentName?: string }[];
  entries: DiscussionEntryRow[];
  side: 'requester' | 'handler' | 'both' | 'viewer';
  canReply: boolean;
  canAddParticipants: boolean;
  allowedStates: DiscussionState[];
  /** QA-c SAL-4: the reader opens the record (its module's check); absent for a general thread or an unchecked type. */
  recordOpen?: boolean;
}

const qs = (p: Record<string, string | number | boolean | undefined>) =>
  Object.entries(p)
    .filter(([, v]) => v !== undefined && v !== '' && v !== false)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join('&');

export const useDiscussions = (p: Record<string, string | number | boolean | undefined>, enabled = true) =>
  useQuery({
    queryKey: ['discussions', p],
    queryFn: () => get<Paged<DiscussionRow>>(`/discussions?${qs(p)}`),
    enabled,
  });
export const useDiscussion = (id: string) =>
  useQuery({
    queryKey: ['discussion', id],
    queryFn: () => get<DiscussionDetail>(`/discussions/${id}`),
    enabled: !!id,
  });

export const discussionTone: Record<DiscussionState, 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'brand'> =
  {
    new: 'blue',
    in_progress: 'amber',
    awaiting_reply: 'red',
    resolved: 'green',
    closed: 'slate',
  };
