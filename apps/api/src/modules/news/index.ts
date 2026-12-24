import type { RoleAssignment } from '@eayni/shared';
import { registerJob } from '../../core/jobs/registry';
import { registerRecordAccess } from '../../core/access/registry';
import { effectivePermission } from '../../core/rbac/service';
import { registerNumberLookup } from '../../core/records/numberSearch';
import { registerPollExtra } from '../../core/notifications/pollExtras';
import { News } from './model';
import { visibilityFilter } from './service';
import { runNewsWindows } from './jobs';
import { newsNotices } from './notices';

let registered = false;
export function registerNewsModule(): void {
  if (registered) return;
  registered = true;
  // Attachments and images follow the item's visibility (published → its audience; drafts → author / department).
  registerRecordAccess('news', async (req, id) => {
    const eff = await effectivePermission(
      req.auth.user.roles as RoleAssignment[],
      req.auth.user.departmentId ? String(req.auth.user.departmentId) : undefined,
      'news',
      'view',
      String(req.auth.user._id),
    );
    if (!eff) return false;
    return !!(await News.exists({
      _id: id,
      deletedAt: null,
      ...(await visibilityFilter(req.auth.user, { resource: 'news', action: 'view', ...eff })),
    }));
  });
  // The search by number [DECISIONS §45 Q15–Q19]: an item's audience and drafts rules decide who finds it.
  registerNumberLookup('news', 'portal', async (n) => {
    const item = await News.findOne({ number: n, deletedAt: null }).select('number title').lean();
    return item ? [{ id: String(item._id), label: `${item.number} — ${item.title}` }] : [];
  });
  registerJob('news.windows', (now) => runNewsWindows(now), 'frequent');
  // DECISIONS §52 ب: the unseen items ride on the page's periodic notifications request (`/notifications?with=news`).
  registerPollExtra('news', (req) => newsNotices(req.auth.user));
}
