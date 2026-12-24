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
