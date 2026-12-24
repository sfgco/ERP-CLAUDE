import { z } from 'zod';
import { objectIdSchema, strictDateSchema, partialAr } from './common';

/** News & circulars [EP §12]: draft → (approval) → published → archived. */
export const NEWS_STATES = ['draft', 'pending_approval', 'published', 'rejected', 'archived'] as const;
export type NewsState = (typeof NEWS_STATES)[number];
/** EP6 [EP §12; DECISIONS §40 Q7]: «خبر» or «تعميم»; an item with no kind reads as «خبر». A circular is the executive's. */
export const NEWS_KINDS = ['news', 'circular'] as const;
export type NewsKind = (typeof NEWS_KINDS)[number];

export const createNewsSchema = z.object({
  title: z.string().trim().min(2).max(200),
  body: z.string().trim().min(2).max(20000),
  /** Publishing department; defaults to the author's department. HR / executive may publish for any. */
  departmentCode: z.string().trim().min(1).optional(),
  audienceAll: z.boolean().default(true),
  audienceDepartmentIds: z.array(objectIdSchema).default([]),
  pinned: z.boolean().default(false),
  publishFrom: strictDateSchema.nullable().optional(),
  publishTo: strictDateSchema.nullable().optional(),
  attachmentIds: z.array(objectIdSchema).default([]),
  coverAttachmentId: objectIdSchema.nullable().optional(),
  /** «خبر» (default) or «تعميم» — a circular only from the executive (checked by the server). */
  kind: z.enum(NEWS_KINDS).optional(),
});
export type CreateNewsInput = z.infer<typeof createNewsSchema>;
export const updateNewsSchema = createNewsSchema.apply(partialAr);
export const newsDecisionSchema = z.object({
  approve: z.boolean(),
  reason: z.string().trim().max(1000).optional(),
});
/**
 * DECISIONS §52 ب — «خبر لم يطّلع عليه»: the items the server counts as unseen for one viewer ride on the page's
 * periodic notifications request (`/notifications?with=news`); the page marks what it showed as seen. `ids` are the
 * items shown in the top notice; `all` closes the first-entry list (every item still unseen for this viewer that was
 * live at `asOf`, the time of the answer the page last had).
 */
export const newsSeenSchema = z
  .object({
    ids: z.array(objectIdSchema).max(100).optional(),
    all: z.boolean().optional(),
    /** With `all`: the `asOf` of the poll answer the list came from — an item live only after it is left unseen. */
    asOf: strictDateSchema.optional(),
  })
  .refine((v) => v.all === true || (v.ids?.length ?? 0) > 0, { message: 'حدّد الأخبار', path: ['ids'] });
export type NewsSeenInput = z.infer<typeof newsSeenSchema>;
/** How many unseen items the first-entry list names (the rest are counted, with a link to the news page). */
export const NEWS_NOTICE_LIMIT = 10;
/** One unseen item as the notice shows it: never its body. */
export interface NewsNotice {
  _id: string;
  number: string;
  title: string;
  kind?: NewsKind;
  departmentCode: string;
  departmentName?: string;
  publishFrom?: string | null;
}
/** The `news` part of the notifications poll: the newest unseen items, how many there are, and the notice's duration. */
export interface NewsNoticesPoll {
  items: NewsNotice[];
  total: number;
  toastSeconds: number;
  /** The server's time of this answer (ISO): what «all» marks seen is bounded by it. */
  asOf: string;
}

export const listNewsQuerySchema = z.object({
  /** feed = published now for me; archive = past items; manage = my department's items in any state. */
  view: z.enum(['feed', 'archive', 'manage', 'pending']).default('feed'),
  departmentCode: z.string().optional(),
  /** EP6: «خبر» (an item with no kind included) or «تعميم»; both when absent. */
  kind: z.enum(NEWS_KINDS).optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
