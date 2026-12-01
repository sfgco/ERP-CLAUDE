import { CS_CHANNELS, CS_CHANNEL_AR, CS_CONVERSATION_TYPES, CS_CONVERSATION_TYPE_AR, CS_MANAGER_SETTINGS, CS_OPEN_CONVERSATION_STATES, SETTING_DEFINITIONS, type CreateCsCustomerInput, type SettingKey } from '@eayni/shared';
import { badRequest, forbidden, notFound } from '../../core/http/errors';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { getSetting, getSettingMeta, setSetting } from '../../core/settings/service';
import { createCustomerByCs, csCustomerBase, csSearchCustomers } from '../crm/service';
import { OID, csAgents, perm, wide } from './access';
import { channelStatus } from './channels';
import { conversationFilter, listConversations, reach } from './conversations.service';
import { CsConversation } from './model';

/** Customer Service home, meta, department settings and the department's view of the customer file [CS §6.4, §6.6, §6.13]. */

export async function csMeta(req: AuthedRequest) {
  const r = await reach(req);
  const [customersView, customersCreate, lists] = await Promise.all([wide(req, 'cs.customers', 'view'), wide(req, 'cs.customers', 'create'), wide(req, 'cs.lists', 'edit')]);
  return {
    member: r.agent,
    manager: r.manager,
    platforms: r.view ? ((await getSetting('cs.platforms')) as string[]) : [],
    agents: r.view ? await csAgents() : [],
    // «ربط قنوات التواصل المتاحة عبر التكاملات الرسمية» [CS §6.12]: which channels are connected — none yet (Q1).
    channels: r.view ? channelStatus() : [],
    // «نوع الجهة» of a lead [CS §6.8]
    leadEntityTypes: r.agent ? ((await getSetting('crm.leadEntityTypes')) as string[]) : [],
    can: { viewConversations: r.view, createConversation: r.agent, assign: r.manager, viewCustomers: customersView, createCustomer: customersCreate, editLists: lists },
  };
}

/** الصفحة الرئيسية لخدمة العملاء: what waits for me and for the department. Each count opens its list. */
export async function csHome(req: AuthedRequest) {
  if (!(await reach(req)).view) throw forbidden('الصفحة لقسم خدمة العملاء');
  const me = String(req.auth.user._id);
  const count = (q: Parameters<typeof conversationFilter>[0]) => CsConversation.countDocuments(conversationFilter(q, me));
  const [myOpen, unassigned, fresh, awaiting, transferred, overdue, completed, mine] = await Promise.all([
    count({ open: 'true', assignee: 'me' }),
    count({ open: 'true', assignee: 'none' }),
    count({ state: 'new' }),
    count({ state: 'awaiting_reply' }),
    count({ state: 'transferred' }),
    count({ overdue: 'any' }),
    count({ state: 'completed' }),
    listConversations(req, { open: 'true', assignee: 'me', page: 1, limit: 10 }),
  ]);
  return {
    counts: { myOpen, unassigned, new: fresh, awaitingReply: awaiting, transferred, overdue, completed },
    mine: mine.items,
    byChannel: await byField('channel', CS_CHANNELS, CS_CHANNEL_AR),
    byType: await byField('type', CS_CONVERSATION_TYPES, CS_CONVERSATION_TYPE_AR),
  };
}
async function byField<T extends string>(field: 'channel' | 'type', keys: readonly T[], labels: Record<T, string>) {
  const rows = await CsConversation.aggregate<{ _id: T; n: number }>([{ $match: { deletedAt: null, state: { $in: CS_OPEN_CONVERSATION_STATES } } }, { $group: { _id: `$${field}`, n: { $sum: 1 } } }]);
  const n = new Map(rows.map((r) => [r._id, r.n]));
  return keys.map((k) => ({ key: k, labelAr: labels[k], open: n.get(k) ?? 0 }));
}

// ---- Department settings the manager edits [CS §6.5, §6.10; DECISIONS §27 Q6, Q7, Q14] -------------
const MANAGER_KEYS = CS_MANAGER_SETTINGS as readonly string[];
export async function listCsSettings(req: AuthedRequest) {
  if (!(await wide(req, 'cs.lists', 'view'))) throw forbidden('إعدادات القسم لمدير خدمة العملاء');
  return {
    items: await Promise.all(
      MANAGER_KEYS.map(async (key) => {
        const d = SETTING_DEFINITIONS[key as SettingKey];
        const meta = await getSettingMeta(key as SettingKey);
        return { key, labelAr: d.labelAr, descriptionAr: d.descriptionAr ?? '', value: meta.value, provisional: !!meta.provisional };
      }),
    ),
  };
}
export async function setCsSetting(req: AuthedRequest, key: string, value: unknown) {
  if (!(await wide(req, 'cs.lists', 'edit'))) throw forbidden('إعدادات القسم لمدير خدمة العملاء');
  if (!MANAGER_KEYS.includes(key)) throw notFound();
  const parsed = SETTING_DEFINITIONS[key as SettingKey].schema.safeParse(value);
  if (!parsed.success) throw badRequest('القيمة غير صحيحة', parsed.error.issues.map((i) => ({ path: ['value', ...i.path].join('.'), message: i.message })));
  await setSetting(key as SettingKey, parsed.data as never, actorFrom(req));
  return listCsSettings(req);
}

// ---- The customer file as Customer Service sees it [CS §6.4, §6.6, §6.13.3] --------------------------
export async function searchCustomers(req: AuthedRequest, q: { q: string; kind?: string }) {
  if (!(await wide(req, 'cs.customers', 'view'))) throw forbidden('البحث عن العملاء لقسم خدمة العملاء');
  return { items: await csSearchCustomers(q.q, q.kind) };
}
export async function createCustomer(req: AuthedRequest, input: CreateCsCustomerInput) {
  if (!(await wide(req, 'cs.customers', 'create'))) throw forbidden('إنشاء ملف عميل لموظفي خدمة العملاء');
  return createCustomerByCs(req, input);
}
export async function canReadCustomer(req: AuthedRequest): Promise<boolean> {
  return wide(req, 'cs.customers', 'view');
}
/** Basic data, contact persons and the customer's conversations; the shared data of other departments comes in C3. */
export async function getCustomerFile(req: AuthedRequest, id: string) {
  if (!(await canReadCustomer(req)) || !OID.test(id)) throw notFound();
  const customer = await csCustomerBase(id);
  if (!customer) throw notFound();
  const view = await perm(req, 'cs.conversations', 'view');
  const conversations = view ? await listConversations(req, { customerId: id, page: 1, limit: 100 }) : { items: [], total: 0 };
  return {
    customer,
    conversations: conversations.items,
    counts: {
      conversations: conversations.total,
      open: conversations.items.filter((c) => c.open).length,
      complaints: conversations.items.filter((c) => c.type === 'complaint').length,
    },
  };
}
