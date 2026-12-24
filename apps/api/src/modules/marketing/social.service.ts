import { createHmac, timingSafeEqual } from 'node:crypto';
import type { ScheduleMktContentInput } from '@eayni/shared';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { actorFrom, SYSTEM_ACTOR, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { notify } from '../../core/notifications/service';
import { getSetting } from '../../core/settings/service';
import { decrypt, deriveKey, encrypt } from '../../core/auth/crypto';
import { riyadhPeriod } from '../../core/kpi/service';
import { logger } from '../../logger';
import { env } from '../../config';
import { canOnProject, loadProjectFor, marketingManagerUserIds } from './access';
import { socialAdapter, socialAdapters_, type SocialAdapter, type SocialContext } from './adapters';
import { systemImportActuals } from './analysis.service';
import { MktConnection, MktContentItem, MktPlan, MktPlatformAccount, MktProject } from './model';
import { logEvent } from './service';
import type { FieldsOf, Id } from '../../db';

/**
 * Marketing M4 [MKT §16 «المرحلة الرابعة — جدولة المحتوى والربط الآلي بمنصات التواصل وبرنامج الإحالة»]:
 *  - a platform account is linked by OAuth through an adapter — never a password [MKT §7.1, §15.11; Q1]. Tokens are
 *    encrypted at rest in `MktConnection` and no function of this file returns them;
 *  - approved material is scheduled [MKT-06]; the publish job publishes through the connected account or reminds the
 *    team to publish by hand; a failed publish is retried, then reported once;
 *  - a connected account's figures are imported with the adapter and the time as their source [MKT §12.2 ملاحظة].
 * The referral program and targeted notifications live in the customer app and stay seams (`adapters.ts`).
 */
const OID = /^[0-9a-f]{24}$/i;
const STATE_TTL_MS = 10 * 60_000;
/** Minutes before the next automatic attempt: 5, 15, then 60. */
const RETRY_MINUTES = [5, 15, 60];

// ------------------------------------------------------------------------------------------------
// Providers and connections
// ------------------------------------------------------------------------------------------------
const adapterFor = (a: SocialAdapter, platform: string) => a.platforms.includes('*') || a.platforms.includes(platform);

export async function listProviders(req: AuthedRequest, projectId: string) {
  await loadProjectFor(req, projectId, 'marketing.accounts', 'view');
  return {
    items: socialAdapters_().map((a) => ({ code: a.code, nameAr: a.nameAr, platforms: a.platforms, configured: a.configured(), sandbox: !!a.sandbox, canPublish: !!a.publish, canFetchMetrics: !!a.fetchMetrics })),
    // Real platform adapters are added when the cooperative's developer apps exist; until then nothing is connected.
    note: 'الربط الآلي بالمنصات الحقيقية يحتاج حساب مطوّر واعتماد تطبيق الجمعية لدى كل منصة',
  };
}

/**
 * The only address a platform may send the manager back to: the configured web origin plus a fixed path. It is never
 * taken from the client — a redirect address chosen by the caller would let an authorization code be sent elsewhere.
 */
export const OAUTH_CALLBACK_PATH = '/marketing/oauth/callback';
export const oauthRedirectUri = (): string => `${env().APP_URL.replace(/\/+$/, '')}${OAUTH_CALLBACK_PATH}`;

const sign = (payload: string) => createHmac('sha256', deriveKey('sign')).update(`mkt-oauth|${payload}`).digest('base64url');
function packState(data: { accountId: string; userId: string; provider: string; exp: number }): string {
  const payload = Buffer.from(JSON.stringify(data)).toString('base64url');
  return `${payload}.${sign(payload)}`;
}
function openState(state: string) {
  const [payload, sig] = state.split('.');
  const expected = payload ? sign(payload) : '';
  if (!payload || !sig || sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) throw badRequest('طلب الربط غير صالح');
  const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { accountId: string; userId: string; provider: string; exp: number };
  if (data.exp < Date.now()) throw badRequest('انتهت صلاحية طلب الربط؛ ابدأ من جديد');
  return data;
}

async function loadAccount(req: AuthedRequest, projectId: string, accountId: string) {
  const p = await loadProjectFor(req, projectId, 'marketing.accounts', 'edit');
  const acc = OID.test(accountId) ? await MktPlatformAccount.findOne({ _id: accountId, projectId: p._id, deletedAt: null }) : null;
  if (!acc) throw notFound();
  return { p, acc };
}

/** Step 1: where to send the manager to authorize. The state ties the answer to this account, this user and ten minutes. */
export async function startConnection(req: AuthedRequest, projectId: string, accountId: string, input: { provider: string; redirectUri?: string }) {
  const { acc } = await loadAccount(req, projectId, accountId);
  const redirectUri = oauthRedirectUri();
  if (input.redirectUri !== undefined && input.redirectUri !== redirectUri) throw badRequest('عنوان العودة غير مسموح', [{ path: 'redirectUri', message: 'يحدده النظام' }]);
  const adapter = socialAdapter(input.provider);
  if (!adapter || !adapterFor(adapter, acc.platform)) throw badRequest('لا يوجد ربط لهذه المنصة', [{ path: 'provider', message: 'اختر من القائمة' }]);
  if (!adapter.configured()) throw badRequest('الربط بهذه المنصة غير مهيأ بعد');
  const state = packState({ accountId: String(acc._id), userId: String(req.auth.user._id), provider: adapter.code, exp: Date.now() + STATE_TTL_MS });
  return { authUrl: adapter.authUrl(state, redirectUri) };
}

/** Step 2: the platform sent the manager back with a code; exchange it and keep the tokens encrypted. */
export async function completeConnection(req: AuthedRequest, input: { state: string; code: string }) {
  const st = openState(input.state);
  if (st.userId !== String(req.auth.user._id)) throw forbidden('طلب الربط بدأه مستخدم آخر');
  const acc = await MktPlatformAccount.findOne({ _id: st.accountId, deletedAt: null });
  const p = acc ? await MktProject.findOne({ _id: acc.projectId, deletedAt: null }) : null;
  if (!acc || !p || !(await canOnProject(req, 'marketing.accounts', 'edit', p))) throw forbidden();
  const adapter = socialAdapter(st.provider);
  if (!adapter?.configured()) throw badRequest('الربط بهذه المنصة غير مهيأ بعد');
  let tokens;
  try {
    tokens = await adapter.exchange(input.code, oauthRedirectUri());
  } catch (err) {
    throw badRequest(`تعذّر إتمام الربط: ${err instanceof Error ? err.message : 'خطأ من المنصة'}`);
  }
  const now = new Date();
  await MktConnection.updateOne(
    { accountId: acc._id },
    { $set: { projectId: p._id, provider: adapter.code, accessTokenEnc: encrypt(tokens.accessToken), refreshTokenEnc: tokens.refreshToken ? encrypt(tokens.refreshToken) : null, expiresAt: tokens.expiresAt ?? null, externalId: tokens.externalId ?? null, connectedByUserId: req.auth.user._id, connectedAt: now, lastSyncError: null } },
    { upsert: true },
  );
  acc.set('connection', { state: 'connected', provider: adapter.code, connectedAt: now });
  await acc.save();
  // The audit entry says who linked what and through which provider — never the tokens.
  await recordAudit(actorFrom(req), { action: 'update', resource: 'marketing.accounts', resourceId: String(acc._id), after: { connection: 'connected', provider: adapter.code }, sensitive: true });
  await logEvent(req, { recordType: 'project', recordId: p._id, projectId: p._id, type: 'account_connected', to: acc.platform, note: `${acc.handle} — ${adapter.nameAr}` });
  return { accountId: String(acc._id), projectId: String(p._id), connection: { state: 'connected' as const, provider: adapter.code, providerName: adapter.nameAr, connectedAt: now } };
}

export async function disconnectAccount(req: AuthedRequest, projectId: string, accountId: string) {
  const { p, acc } = await loadAccount(req, projectId, accountId);
  await MktConnection.deleteOne({ accountId: acc._id });
  acc.set('connection', { state: 'none' });
  await acc.save();
  // Scheduled material that counted on this account falls back to a reminder to publish by hand.
  await MktContentItem.updateMany({ publishAccountId: acc._id, state: 'approved', scheduledAt: { $ne: null } }, { $set: { publishAuto: false, publishAccountId: null } });
  await recordAudit(actorFrom(req), { action: 'update', resource: 'marketing.accounts', resourceId: String(acc._id), after: { connection: 'none' }, sensitive: true });
  await logEvent(req, { recordType: 'project', recordId: p._id, projectId: p._id, type: 'account_disconnected', to: acc.platform, note: acc.handle });
  return { accountId: String(acc._id), connection: { state: 'none' as const } };
}

/** Tokens for the adapter call only — decrypted in memory, never returned to a caller of the API. */
async function contextFor(accountId: Id | null | undefined): Promise<{ ctx: SocialContext; adapter: SocialAdapter; projectId: FieldsOf<typeof MktPlatformAccount>['projectId']; platform: string; connectedByUserId: FieldsOf<typeof MktConnection>['connectedByUserId'] } | null> {
  const conn = await MktConnection.findOne({ accountId }).lean();
  const acc = conn ? await MktPlatformAccount.findOne({ _id: accountId, deletedAt: null }).lean() : null;
  const adapter = conn ? socialAdapter(conn.provider) : undefined;
  if (!conn || !acc || !adapter) return null;
  return {
    adapter,
    projectId: acc.projectId,
    platform: acc.platform,
    connectedByUserId: conn.connectedByUserId,
    ctx: { platform: acc.platform, handle: acc.handle, tokens: { accessToken: decrypt(conn.accessTokenEnc), refreshToken: conn.refreshTokenEnc ? decrypt(conn.refreshTokenEnc) : undefined, expiresAt: conn.expiresAt ?? undefined, externalId: conn.externalId ?? undefined } },
  };
}

// ------------------------------------------------------------------------------------------------
// Metrics from connected accounts [MKT §12.2 ملاحظة]
// ------------------------------------------------------------------------------------------------
async function syncOne(accountId: Id, now: Date): Promise<number> {
  const c = await contextFor(accountId);
  if (!c?.adapter.fetchMetrics) return 0;
  const period = riyadhPeriod(now);
  try {
    const rows = await c.adapter.fetchMetrics(c.ctx, period);
    const stamp = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', dateStyle: 'short', timeStyle: 'short', hour12: false }).format(now);
    const written = await systemImportActuals({ projectId: c.projectId, period, platform: c.platform, sourceDetail: `ربط آلي: ${c.adapter.nameAr} — ${stamp}`, rows, onBehalfOfUserId: c.connectedByUserId });
    await MktConnection.updateOne({ accountId }, { $set: { lastSyncAt: now, lastSyncError: null } });
    await MktPlatformAccount.updateOne({ _id: accountId }, { $set: { 'connection.lastSyncAt': now } });
    return written;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.warn({ accountId: String(accountId), err: message }, 'marketing metrics sync failed');
    await MktConnection.updateOne({ accountId }, { $set: { lastSyncError: message.slice(0, 300) } });
    return 0;
  }
}
export async function syncAccount(req: AuthedRequest, projectId: string, accountId: string) {
  const { acc } = await loadAccount(req, projectId, accountId);
  if (acc.connection?.state !== 'connected') throw badRequest('الحساب غير مربوط');
  const rows = await syncOne(acc._id, new Date());
  await recordAudit(actorFrom(req), { action: 'update', resource: 'marketing.accounts', resourceId: String(acc._id), after: { metricsSynced: rows } });
  return { rows };
}
/** Daily job: every connected account whose adapter can read figures. */
export async function runMetricsSync(now = new Date()): Promise<{ accounts: number; rows: number }> {
  const conns = await MktConnection.find({}).select('accountId').lean();
  let rows = 0;
  for (const c of conns) rows += await syncOne(c.accountId, now);
  return { accounts: conns.length, rows };
}

// ------------------------------------------------------------------------------------------------
// Scheduling and the publish job [MKT-06]
// ------------------------------------------------------------------------------------------------
async function loadContent(req: AuthedRequest, id: string) {
  if (!OID.test(id)) throw notFound();
  const item = await MktContentItem.findOne({ _id: id, deletedAt: null });
  const p = item ? await MktProject.findOne({ _id: item.projectId, deletedAt: null }) : null;
  if (!item || !p || !(await canOnProject(req, 'marketing.content', 'view', p))) throw notFound();
  if (!(await canOnProject(req, 'marketing.content', 'approve', p))) throw forbidden('جدولة النشر من صلاحيات مدير التسويق');
  return { item, p };
}

/** «جدولة ونشر المحتوى» [MKT-06]: only approved material gets a publish time (MKT §2.7 still holds). */
export async function scheduleContent(req: AuthedRequest, id: string, input: ScheduleMktContentInput) {
  const { item, p } = await loadContent(req, id);
  if (item.state !== 'approved') throw badRequest('تُجدول المادة المعتمدة فقط');
  if (input.scheduledAt.getTime() < Date.now() + 60_000) throw badRequest('موعد النشر في المستقبل', [{ path: 'scheduledAt', message: 'اختر وقتاً لاحقاً' }]);
  let accountId: unknown = null;
  if (input.auto) {
    // Automatic publishing needs a connected account of the same platform in the same project.
    const accounts = await MktPlatformAccount.find({ projectId: p._id, platform: item.platform, deletedAt: null, 'connection.state': 'connected', ...(input.accountId ? { _id: input.accountId } : {}) }).lean();
    const usable = accounts.find((a) => !!socialAdapter(a.connection?.provider ?? '')?.publish);
    if (!usable) throw badRequest('لا يوجد حساب مربوط لهذه المنصة في المشروع؛ اختر التذكير بالنشر اليدوي أو اربط الحساب', [{ path: 'auto', message: 'لا حساب مربوط' }]);
    accountId = usable._id;
  }
  await MktContentItem.updateOne(
    { _id: item._id, state: 'approved' },
    { $set: { scheduledAt: input.scheduledAt, scheduledByUserId: req.auth.user._id, publishAuto: input.auto, publishAccountId: accountId, publishAttempts: 0, nextAttemptAt: null, lastPublishError: null, publishFailedAt: null, publishDueNotifiedAt: null } },
  );
  // The publish time is kept as a date on the row; the page shows it in Riyadh time and the reader's calendar (QA-e SUS-2).
  await logEvent(req, { recordType: 'content', recordId: item._id, projectId: p._id, type: 'content_scheduled', note: item.title, scheduledAt: input.scheduledAt });
  await recordAudit(actorFrom(req), { action: 'update', resource: 'marketing.content', resourceId: String(item._id), after: { scheduledAt: input.scheduledAt, auto: input.auto } });
  return { _id: String(item._id), scheduledAt: input.scheduledAt, auto: input.auto };
}

export async function unscheduleContent(req: AuthedRequest, id: string) {
  const { item, p } = await loadContent(req, id);
  if (item.state !== 'approved' || !item.scheduledAt) throw badRequest('المادة غير مجدولة');
  const done = await MktContentItem.updateOne({ _id: item._id, state: 'approved' }, { $set: { scheduledAt: null, publishAuto: false, publishAccountId: null, nextAttemptAt: null, publishFailedAt: null, lastPublishError: null, publishDueNotifiedAt: null } });
  if (!done.modifiedCount) throw conflict('تغيّرت حالة المادة؛ حدّث الصفحة');
  await logEvent(req, { recordType: 'content', recordId: item._id, projectId: p._id, type: 'content_unscheduled', note: item.title });
  await recordAudit(actorFrom(req), { action: 'update', resource: 'marketing.content', resourceId: String(item._id), after: { scheduledAt: null } });
}

const audience = async (item: { createdByUserId: unknown; scheduledByUserId?: unknown }) => [...new Set([String(item.createdByUserId), ...(item.scheduledByUserId ? [String(item.scheduledByUserId)] : []), ...(await marketingManagerUserIds())])];

/**
 * The publish job (every five minutes). For each approved item whose time has come:
 *  - automatic: publish through the connected account; on failure retry after 5, 15, 60 minutes up to the limit in
 *    settings, then report once and stop (the item stays «معتمد» with the error);
 *  - by hand: tell the author and the manager once that it is time to publish and record the link.
 */
export async function runPublishJob(now = new Date()): Promise<{ published: number; retried: number; failed: number; reminded: number }> {
  const out = { published: 0, retried: 0, failed: 0, reminded: 0 };
  const due = await MktContentItem.find({ deletedAt: null, state: 'approved', scheduledAt: { $lte: now }, publishFailedAt: null, $or: [{ nextAttemptAt: null }, { nextAttemptAt: { $lte: now } }] }).limit(200);
  const maxAttempts = await getSetting('marketing.publishMaxAttempts');
  for (const item of due) {
    const link = `/marketing/content?projectId=${item.projectId}&state=approved`;
    if (!item.publishAuto) {
      if (item.publishDueNotifiedAt) continue;
      // Claim first, so two overlapping runs never send the reminder twice.
      const claimed = await MktContentItem.updateOne({ _id: item._id, publishDueNotifiedAt: null }, { $set: { publishDueNotifiedAt: now } });
      if (!claimed.modifiedCount) continue;
      await notify({ userIds: await audience(item), type: 'marketing.content.publish_due', bodyAr: `${item.title} — ${item.platform}`, link });
      out.reminded++;
      continue;
    }
    const c = await contextFor(item.publishAccountId);
    try {
      if (!c?.adapter.publish) throw new Error('الحساب لم يعد مربوطاً');
      const res = await c.adapter.publish(c.ctx, { title: item.title, contentType: item.contentType });
      const done = await MktContentItem.updateOne(
        { _id: item._id, state: 'approved' },
        { $set: { state: 'published', publishedAt: now, publishedUrl: res.url, publishedVia: c.adapter.code, lastPublishError: null, nextAttemptAt: null }, $inc: { publishAttempts: 1 } },
      );
      if (!done.modifiedCount) continue;
      // A published piece that came from the content calendar marks its calendar item done (as a manual publish does).
      if (item.planId && item.planItemId)
        await MktPlan.updateOne({ _id: item.planId, items: { $elemMatch: { _id: item.planItemId, status: 'planned' } } }, { $set: { 'items.$.status': 'done', 'items.$.doneAt': now } });
      await logEvent(null, { recordType: 'content', recordId: item._id, projectId: item.projectId, type: 'published', from: 'approved', to: 'published', note: `${item.title} — ${c.adapter.nameAr}` });
      await recordAudit(SYSTEM_ACTOR, { action: 'update', resource: 'marketing.content', resourceId: String(item._id), before: { state: 'approved' }, after: { state: 'published', publishedVia: c.adapter.code } });
      await notify({ userIds: await audience(item), type: 'marketing.content.auto_published', bodyAr: `${item.title} — ${item.platform}`, link: `/marketing/content?projectId=${item.projectId}&state=published` });
      out.published++;
    } catch (err) {
      const message = (err instanceof Error ? err.message : String(err)).slice(0, 300);
      const attempts = (item.publishAttempts ?? 0) + 1;
      const giveUp = attempts >= maxAttempts;
      await MktContentItem.updateOne(
        { _id: item._id },
        { $set: { publishAttempts: attempts, lastPublishError: message, nextAttemptAt: giveUp ? null : new Date(now.getTime() + RETRY_MINUTES[Math.min(attempts - 1, RETRY_MINUTES.length - 1)] * 60_000), ...(giveUp ? { publishFailedAt: now } : {}) } },
      );
      if (giveUp) {
        await logEvent(null, { recordType: 'content', recordId: item._id, projectId: item.projectId, type: 'publish_failed', note: `${item.title} — ${message}` });
        await notify({ userIds: await audience(item), type: 'marketing.content.publish_failed', bodyAr: `${item.title} — ${message}`, link });
        out.failed++;
      } else out.retried++;
    }
  }
  return out;
}
