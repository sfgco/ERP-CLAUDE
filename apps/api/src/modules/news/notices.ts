import type { FilterQuery, Types } from 'mongoose';
import {
  NEWS_NOTICE_LIMIT,
  TEAM_LEAD_GRANTS,
  type NewsNotice,
  type NewsNoticesPoll,
  type NewsSeenInput,
  type RoleAssignment,
} from '@eayni/shared';
import { effectivePermission } from '../../core/rbac/service';
import { getSetting } from '../../core/settings/service';
import { Department } from '../../core/org/model';
import type { UserDoc } from '../../core/auth/model';
import { logger } from '../../logger';
import { News, NewsView, type NewsDoc } from './model';

/**
 * DECISIONS §52 ب — «الأخبار التي لم يطّلع عليها الموظف» [EP §12.3.5, §15.9]. The server alone decides what is unseen
 * for a viewer: the items live for him now (published, inside their window, for everyone or for his department, not
 * archived or deleted) with no row of his in `newsViews`. The page asks through its periodic notifications request
 * (`/notifications?with=news`, registered in `index.ts`); no new endpoint is polled.
 */

/** More live items than this for one viewer is not a feed anyone reads; the poll never reads past it. */
const LIVE_CAP = 100;
/** No team-lead grant touches news today; if one ever does, the viewer's team is read (one more query per poll). */
const TEAM_GRANTS_NEWS = TEAM_LEAD_GRANTS.some((g) => g.resource === 'news');

/**
 * The items live for this viewer now. His own items are left out: the author has seen what he wrote («مؤقت حتى اعتماد
 * المالك»). A subset of `visibilityFilter`'s published branch, so nothing here is outside what he may read.
 */
export function liveForViewer(user: UserDoc, now = new Date()): FilterQuery<NewsDoc> {
  return {
    state: 'published',
    deletedAt: null,
    publishFrom: { $lte: now },
    authorUserId: { $ne: user._id },
    $and: [
      { $or: [{ publishTo: null }, { publishTo: { $gte: now } }] },
      // Live at `now`: published by then too (an item approved later with an earlier start was not live then).
      { $or: [{ publishedAt: null }, { publishedAt: { $lte: now } }] },
      {
        $or: [
          { audienceAll: true },
          ...(user.departmentId ? [{ audienceDepartmentIds: user.departmentId }] : []),
        ],
      },
    ],
  };
}

/** The same rule over one loaded item (the detail page records the opening). */
export function isLiveForViewer(user: UserDoc, n: NewsDoc, now = new Date()): boolean {
  const dept = user.departmentId ? String(user.departmentId) : null;
  return (
    n.state === 'published' &&
    !n.deletedAt &&
    !!n.publishFrom &&
    n.publishFrom <= now &&
    (!n.publishedAt || n.publishedAt <= now) &&
    (!n.publishTo || n.publishTo >= now) &&
    String(n.authorUserId) !== String(user._id) &&
    (n.audienceAll || (!!dept && n.audienceDepartmentIds.some((id) => String(id) === dept)))
  );
}

/** The viewer's unseen items, newest first. */
async function unseenIds(user: UserDoc, now: Date): Promise<Types.ObjectId[]> {
  const live = await News.find(liveForViewer(user, now))
    .sort({ publishFrom: -1, _id: -1 })
    .limit(LIVE_CAP)
    .select('_id')
    .lean();
  if (!live.length) return [];
  const seen = await NewsView.find({ userId: user._id, newsId: { $in: live.map((l) => l._id) } })
    .select({ newsId: 1, _id: 0 })
    .lean();
  const done = new Set(seen.map((v) => String(v.newsId)));
  return live.map((l) => l._id).filter((id) => !done.has(String(id)));
}

/** What the notifications poll carries for this viewer: the newest unseen items, their count and the notice's duration. */
export async function newsNotices(user: UserDoc, now = new Date()): Promise<NewsNoticesPoll> {
  const toastSeconds = await getSetting('news.toastSeconds');
  const asOf = now.toISOString();
  const none = { items: [], total: 0, toastSeconds, asOf };
  // Roles and department codes come from rbac's caches; the team query is skipped while no team grant reads news.
  const eff = await effectivePermission(
    user.roles as RoleAssignment[],
    user.departmentId ? String(user.departmentId) : undefined,
    'news',
    'view',
    TEAM_GRANTS_NEWS ? String(user._id) : undefined,
  );
  if (!eff) return none;
  const ids = await unseenIds(user, now);
  if (!ids.length) return none;
  const rows = await News.find({ _id: { $in: ids.slice(0, NEWS_NOTICE_LIMIT) } })
    .sort({ publishFrom: -1, _id: -1 })
    .select('number title kind departmentId departmentCode publishFrom')
    .lean();
  const depts = await Department.find({ _id: { $in: rows.map((r) => r.departmentId) } })
    .select('nameAr')
    .lean();
  const names = new Map(depts.map((d) => [String(d._id), d.nameAr]));
  const items: NewsNotice[] = rows.map((r) => ({
    _id: String(r._id),
    number: r.number,
    title: r.title,
    ...(r.kind ? { kind: r.kind } : {}),
    departmentCode: r.departmentCode,
    departmentName: names.get(String(r.departmentId)),
    publishFrom: r.publishFrom ? r.publishFrom.toISOString() : null,
  }));
  return { items, total: ids.length, toastSeconds, asOf };
}

/** A unique-index clash only (two tabs marking the same item): the first row stands, the rest are not errors. */
function duplicatesOnly(err: unknown): boolean {
  const e = err as { code?: number; writeErrors?: { code?: number; err?: { code?: number } }[] };
  if (e.writeErrors?.length) return e.writeErrors.every((w) => (w.code ?? w.err?.code) === 11000);
  return e.code === 11000;
}

async function insertViews(user: UserDoc, ids: Types.ObjectId[], via: 'open' | 'notice' | 'list', at: Date) {
  if (!ids.length) return 0;
  try {
    const r = await NewsView.insertMany(
      ids.map((newsId) => ({ newsId, userId: user._id, via, at })),
      { ordered: false },
    );
    return r.length;
  } catch (err) {
    if (!duplicatesOnly(err)) throw err;
    return (err as { insertedDocs?: unknown[] }).insertedDocs?.length ?? 0;
  }
}

/**
 * Mark items seen for this viewer: the ids the top notice showed, or (`all`) every item still unseen when he closes the
 * first-entry list. Only his live, unseen items are written, so a stranger's id or an item outside his audience writes
 * nothing. Like a notification's read state, the row is the record of it (no audit entry — «مؤقت حتى اعتماد المالك»).
 */
export async function markSeen(
  user: UserDoc,
  input: NewsSeenInput,
  now = new Date(),
): Promise<{ marked: number }> {
  // `all` marks only what was live when the page's last answer was made: an item that went live after it was never
  // shown in the list nor in the notice, and stays unseen.
  const at = input.all && input.asOf && input.asOf < now ? input.asOf : now;
  let ids = await unseenIds(user, at);
  if (!input.all) {
    const want = new Set(input.ids ?? []);
    ids = ids.filter((id) => want.has(String(id)));
  }
  return { marked: await insertViews(user, ids, input.all ? 'list' : 'notice', now) };
}

/** Opening an item is seeing it; a failure here never fails the page. */
export async function recordOpened(user: UserDoc, n: NewsDoc, now = new Date()): Promise<void> {
  if (!isLiveForViewer(user, n, now)) return;
  try {
    // An item already seen is a duplicate the unique index refuses and insertViews tolerates.
    await insertViews(user, [n._id], 'open', now);
  } catch (err) {
    logger.warn({ err, newsId: String(n._id) }, 'news view not recorded');
  }
}
