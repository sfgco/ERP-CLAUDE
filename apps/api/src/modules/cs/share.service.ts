import {
  CS_SHARE_KINDS,
  CS_SHARE_KIND_AR,
  CS_CHANNEL_AR,
  CS_FILE_TRANSFER_AR,
  COMMUNICATION_METHOD_AR,
  MKT_SEGMENTS,
  MKT_SEGMENT_AR,
  type CsChannel,
  type CsEmailInput,
  type CsShareKind,
  type CsShareLevel,
  type CsSharePolicy,
  type CsShareSendInput,
  type ListCsCustomersQuery,
  type ListCsShareLogQuery,
} from '@eayni/shared';
import { badRequest, forbidden, notFound } from '../../core/http/errors';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { composeAndSend, markSentExternally } from '../../core/email/service';
import { Attachment } from '../../core/files/model';
import { storage } from '../../core/files/storage';
import { getSetting, setSetting } from '../../core/settings/service';
import { withTransaction, type Id } from '../../db';
import { csAddContact, csCustomerBase, csListCustomers, csSalesLogMeta, setCustomerSegment } from '../crm/service';
import { certificatesForShare as salesCertificates, contractFileForShare, contractsForShare, requestsForShare } from '../sales/share';
import { invoiceFileForShare, lastInvoiceForShare } from '../finance/share';
import { certificatesForShare as susCertificates, weightsForShare, weightsTotalForShare } from '../sustainability/share';
import { transferVisitsForShare, transferWeightsForShare } from '../ops/share';
import { OID, dayEnd, dayStart, logEvent, perm, wide } from './access';
import { listConversations, reach } from './conversations.service';
import { CsConversation, CsMessage, CsShareLog, CsTransfer } from './model';

/**
 * «قاعدة بيانات العميل وإتاحة المعلومات لخدمة العملاء» [CS §6.6; DECISIONS §27 Q3]. Customer Service reads the data of
 * Sales, Finance and Sustainability through the functions those modules export for it; the policy `cs.sharePolicy`
 * decides, per kind, whether an agent or only the manager may see it and send it. What the policy does not allow is
 * **absent from the response**, not hidden in the screen. Views of contracts and invoices, every download and every
 * send are written to the append-only share log and the audit log.
 */
type Level = 'agent' | 'manager';
async function levelOf(req: AuthedRequest): Promise<Level | 'executive' | null> {
  const r = await reach(req);
  if (r.manager) return 'manager';
  if (r.agent) return 'agent';
  return r.view ? 'executive' : null;
}
const allows = (granted: CsShareLevel, level: Level | 'executive' | null) =>
  // The executive reads what the manager reads; nobody sends on his behalf.
  granted === 'agent' ? !!level : granted === 'manager' ? level === 'manager' || level === 'executive' : false;
export async function sharePolicy(): Promise<CsSharePolicy> {
  return (await getSetting('cs.sharePolicy')) as CsSharePolicy;
}
const recipientMask = (r: string) => (r.includes('@') ? r.replace(/^(.).*(@.*)$/, '$1***$2') : r.replace(/\d(?=\d{3})/g, '•'));

async function log(req: AuthedRequest, e: { customerId: Id; action: 'view' | 'download' | 'send'; dataKind: CsShareKind; recordType?: string; recordId?: Id; recordNumber?: string; attachmentId?: Id; channel?: string; recipient?: string; conversationId?: Id; note?: string; emailMessageId?: Id }) {
  await CsShareLog.create({ ...e, byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr });
  await recordAudit(actorFrom(req), { action: e.action === 'view' ? 'view' : e.action === 'download' ? 'download' : 'send', resource: 'cs.share', resourceId: String(e.recordId ?? e.customerId), sensitive: true, meta: { customerId: String(e.customerId), dataKind: e.dataKind, channel: e.channel } });
}

/**
 * «طلبات الجمع السابقة والحالية»، «آخر زيارة ميدانية ونتيجتها»، «حالة الطلب أو الخدمة» [CS §6.6]: the customer's Sales
 * requests, and — QA owner FLW-15 [DECISIONS §50] — the field visits Operations made on his Customer Service transfers
 * to it, read from Operations' own read function (`ops/share.ts`) for this customer's transfers only. One row per visit,
 * in the Sales rows' shape: «تحويل من خدمة العملاء» and the transfer's topic and number, the visit's state as its result
 * with the reason of a visit that did not take place as planned (OPS §2.4), its date, its execution date when it took
 * place, and the kilograms recorded on it. The latest first.
 */
/** The customer's own transfers to «التشغيل» — whose visits and weights Operations gives the file. */
const opsTransfersOf = (customerId: string) => CsTransfer.find({ customerId, toDepartmentCode: 'ops', deletedAt: null }).select('number topic').lean();
async function requestsOf(transfers: Awaited<ReturnType<typeof opsTransfersOf>>, fromSales: Awaited<ReturnType<typeof requestsForShare>>) {
  const visits = await transferVisitsForShare(transfers.map((t) => t._id));
  const topics = new Map(transfers.map((t) => [String(t._id), t]));
  const fromTransfers = visits.map((v) => ({
    _id: v._id,
    number: topics.get(v.transferId)?.number ?? v.transferNumber,
    type: 'cs_transfer',
    typeAr: CS_FILE_TRANSFER_AR,
    title: topics.get(v.transferId)?.topic ?? '',
    createdAt: v.createdAt,
    stateAr: v.stateAr,
    closed: !v.open,
    visitAt: v.scheduledStart,
    completedAt: v.finishedAt,
    weightKg: v.weightKg,
    closingOutcome: null,
    visitNumber: v.number,
    visitTypeAr: v.typeAr,
    visitReason: v.reason,
  }));
  // Both lists are the newest first; merged by the same date, the Sales rows keep their order.
  const time = (d: unknown) => (d ? new Date(d as Date).getTime() : 0);
  return [...fromSales, ...fromTransfers].sort((a, b) => time(b.createdAt) - time(a.createdAt));
}

// ------------------------------------------------------------------------------------------------
// The customer file with the data the caller may see [CS §6.6 steps 1–4]
// ------------------------------------------------------------------------------------------------
/**
 * The one reading of the policy for one customer file: the customer (in full only when `basic` is allowed), his
 * conversations, and one entry per kind of data the caller may see — `undefined` for a kind he may not, so it is absent
 * from the page's JSON and from the print. Writes nothing: the page (`getCustomerFile`) logs its views, the print
 * (`print.ts`, «تنزيل PDF» — DECISIONS §52 ط) its downloads (`logCustomerFileDownload`).
 */
export async function readCustomerFile(req: AuthedRequest, id: string) {
  if (!(await wide(req, 'cs.customers', 'view')) || !OID.test(id)) throw notFound();
  const customer = await csCustomerBase(id);
  if (!customer) throw notFound();
  const level = await levelOf(req);
  const policy = await sharePolicy();
  const can = (k: CsShareKind, what: 'view' | 'send' = 'view') => allows(policy[k][what], what === 'send' && level === 'executive' ? null : level);
  const viewConversations = !!(await perm(req, 'cs.conversations', 'view'));
  const conversations = viewConversations ? await listConversations(req, { customerId: id, page: 1, limit: 100 }) : { items: [], total: 0 };
  const contracts = can('contract') ? (await contractsForShare(id)).map((c) => ({ ...c, canDownload: can('contract_file') && c.hasSignedFile, canSend: can('contract_file', 'send') && c.hasSignedFile })) : undefined;
  const invoice = can('invoice') ? await lastInvoiceForShare(id) : undefined;
  const lastInvoice = invoice ? { ...invoice, canDownload: can('invoice_file') && invoice.hasFile, canSend: can('invoice_file', 'send') && invoice.hasFile } : invoice;
  const [salesRequests, transfers] = can('requests') || can('weights') ? await Promise.all([requestsForShare(id), opsTransfersOf(id)]) : [[], []];
  const requests = can('requests') ? await requestsOf(transfers, salesRequests) : undefined;
  const weightsOf = async () => {
    // The Sales requests' own weights; the transfers' come from the weights store below (never counted twice).
    const fromSales = salesRequests.filter((r) => r.weightKg).map((r) => ({ _id: r._id, number: r.number, receivedOn: r.completedAt, sourceLabel: r.typeAr, totalKg: r.weightKg as number, lines: [] as { materialName: string; weightKg: number }[] }));
    // QA-f FLW-14: and what Operations collected on the requests Customer Service transferred for this customer. The rows
    // are the latest first; the total is of every row of the weights store, not only of those listed.
    const [fromSus, susKg, fromTransfers] = await Promise.all([weightsForShare(customer.partyId), weightsTotalForShare(customer.partyId), transferWeightsForShare(id, transfers.map((t) => t._id))]);
    const day = (d: unknown) => (typeof d === 'string' ? d : d ? new Date(new Date(d as Date).getTime() + 3 * 3600_000).toISOString().slice(0, 10) : '');
    const rows = [...fromTransfers.rows, ...fromSus, ...fromSales].sort((a, b) => day(b.receivedOn).localeCompare(day(a.receivedOn)));
    return { rows, totalKg: fromTransfers.totalKg + susKg + fromSales.reduce((s, r) => s + (r.totalKg ?? 0), 0) };
  };
  const weights = can('weights') ? await weightsOf() : undefined;
  const certificates = can('certificates') ? [...(await salesCertificates(id)), ...(await susCertificates(customer.partyId))].map((c) => ({ ...c, canDownload: true, canSend: can('certificates', 'send') })) : undefined;
  const complaints = can('complaints') ? conversations.items.filter((c) => c.type === 'complaint').map((c) => ({ _id: c._id, number: c.number, subject: c.subject, stateAr: c.stateAr, receivedAt: c.receivedAt, repeatedComplaint: c.repeatedComplaint })) : undefined;
  const salesLog = can('sales_log') ? (await csSalesLogMeta(id)).map((l) => ({ ...l, methodAr: COMMUNICATION_METHOD_AR[l.method as keyof typeof COMMUNICATION_METHOD_AR] ?? l.method })) : undefined;
  return {
    // `basic` tells which of the two the customer is: in full, or only what names the file.
    ...(can('basic') ? { basic: true as const, customer } : { basic: false as const, customer: { _id: customer._id, number: customer.number, kind: customer.kind, nameAr: customer.nameAr, segment: customer.segment, contacts: [] } }),
    level,
    conversations,
    data: { contracts, lastInvoice, requests, weights, certificates, complaints, salesLog },
    // The kinds the caller is not allowed to see, so the screen (and the print) can say why a section is missing.
    hidden: CS_SHARE_KINDS.filter((k) => !can(k)),
  };
}
export type CsCustomerFileRead = Awaited<ReturnType<typeof readCustomerFile>>;

export async function getCustomerFile(req: AuthedRequest, id: string) {
  const f = await readCustomerFile(req, id);
  // «تسجيل عمليات الاطلاع» [CS §6.6]: each contract and the last invoice shown is a view row (DECISIONS §27 C3).
  for (const c of f.data.contracts ?? []) await log(req, { customerId: id, action: 'view', dataKind: 'contract', recordType: 'sales_contract', recordId: c._id, recordNumber: c.code ?? c.number });
  const invoice = f.data.lastInvoice;
  if (invoice) await log(req, { customerId: id, action: 'view', dataKind: 'invoice', recordType: 'invoice', recordId: invoice._id, recordNumber: invoice.number });
  return {
    customer: f.customer,
    conversations: f.conversations.items,
    counts: {
      conversations: f.conversations.total,
      open: f.conversations.items.filter((c) => c.open).length,
      complaints: f.conversations.items.filter((c) => c.type === 'complaint').length,
    },
    // A kind the caller may not see is `undefined` here, so it is absent from the JSON answer.
    data: f.data,
    hidden: f.hidden.map((k) => ({ kind: k, labelAr: CS_SHARE_KIND_AR[k] })),
    can: { setSegment: !!f.level && f.level !== 'executive' },
    segments: MKT_SEGMENTS.map((s) => ({ code: s, labelAr: MKT_SEGMENT_AR[s] })),
  };
}

/**
 * «تنزيل PDF» of the customer file is a download of the customer's data [CS §6.6 «تسجيل عمليات الاطلاع والتنزيل
 * والإرسال»; DECISIONS §52 ط]: one «download» row in the share log per kind of data the print holds — one per contract
 * and one for the last invoice with its number, as the page's view rows — and no view row. Each row carries the note
 * `CS_FILE_PRINT_NOTE_AR`, so the log and its export tell a print from a file's download. The files themselves
 * (`contract_file`, `invoice_file`) are never in the print.
 */
export const CS_FILE_PRINT_NOTE_AR = 'ملف العميل PDF';
export async function logCustomerFileDownload(req: AuthedRequest, id: string, f: CsCustomerFileRead) {
  const d = f.data;
  const row = (dataKind: CsShareKind, record?: { recordType: string; recordId: Id; recordNumber: string }) => log(req, { customerId: id, action: 'download', dataKind, note: CS_FILE_PRINT_NOTE_AR, ...record });
  if (f.basic) await row('basic');
  if (d.contracts) {
    if (!d.contracts.length) await row('contract');
    for (const c of d.contracts) await row('contract', { recordType: 'sales_contract', recordId: c._id, recordNumber: c.code ?? c.number });
  }
  if (d.lastInvoice !== undefined) await row('invoice', d.lastInvoice ? { recordType: 'invoice', recordId: d.lastInvoice._id, recordNumber: d.lastInvoice.number } : undefined);
  if (d.requests) await row('requests');
  if (d.weights) await row('weights');
  if (d.certificates) await row('certificates');
  if (d.complaints) await row('complaints');
  if (d.salesLog) await row('sales_log');
}

// ------------------------------------------------------------------------------------------------
// Downloading and sending an allowed file [CS §6.6 steps 5–6]
// ------------------------------------------------------------------------------------------------
type FileKind = 'contract_file' | 'invoice_file' | 'certificates';
/**
 * Is this attachment really the file of that record of that customer? Answers the number the customer knows: a Sales
 * document's official code when it has one (POL-ADM-001; DECISIONS §47 NUM2), else the record's number.
 */
async function fileOf(customerId: string, kind: FileKind, recordId: string, attachmentId: string): Promise<{ number: string; recordType: string } | null> {
  if (kind === 'contract_file') {
    const f = await contractFileForShare(customerId, recordId);
    return f?.attachmentIds.includes(attachmentId) ? { number: f.code ?? f.number, recordType: 'sales_contract' } : null;
  }
  if (kind === 'invoice_file') {
    const f = await invoiceFileForShare(customerId, recordId);
    return f?.attachmentIds.includes(attachmentId) ? { number: f.number, recordType: 'invoice' } : null;
  }
  const customer = await csCustomerBase(customerId);
  const all = [...(await salesCertificates(customerId)), ...(await susCertificates(customer?.partyId))];
  const c = all.find((x) => x._id === recordId && x.attachmentId === attachmentId);
  return c ? { number: (c as { code?: string | null }).code ?? c.number, recordType: c.kindAr } : null;
}
async function assertFile(req: AuthedRequest, customerId: string, input: { kind: FileKind; recordId: string; attachmentId: string }, what: 'view' | 'send') {
  if (!OID.test(customerId) || !(await csCustomerBase(customerId))) throw notFound();
  const level = await levelOf(req);
  const policy = await sharePolicy();
  if (!allows(policy[input.kind][what], what === 'send' && level === 'executive' ? null : level))
    throw forbidden(what === 'send' ? 'ليست لديك صلاحية إرسال هذا المستند للعميل' : 'ليست لديك صلاحية الاطلاع على هذا المستند');
  const f = await fileOf(customerId, input.kind, input.recordId, input.attachmentId);
  if (!f) throw notFound();
  return f;
}
/** The files of one contract or invoice the caller may see, with their names, for the send dialog. */
export async function recordFiles(req: AuthedRequest, customerId: string, kind: FileKind, recordId: string) {
  if (!OID.test(customerId) || !OID.test(recordId) || !(await csCustomerBase(customerId))) throw notFound();
  const level = await levelOf(req);
  if (!allows((await sharePolicy())[kind].view, level)) throw forbidden('ليست لديك صلاحية الاطلاع على هذا المستند');
  const f = kind === 'contract_file' ? await contractFileForShare(customerId, recordId) : kind === 'invoice_file' ? await invoiceFileForShare(customerId, recordId) : null;
  if (!f) throw notFound();
  const rows = await Attachment.find({ _id: { $in: f.attachmentIds }, deletedAt: null, status: 'uploaded' }).select('originalName').lean();
  return { items: rows.map((a) => ({ attachmentId: String(a._id), fileName: a.originalName })) };
}
export async function downloadShared(req: AuthedRequest, customerId: string, input: { kind: FileKind; recordId: string; attachmentId: string }) {
  const f = await assertFile(req, customerId, input, 'view');
  const att = await Attachment.findOne({ _id: input.attachmentId, deletedAt: null, status: 'uploaded' }).lean();
  if (!att) throw notFound();
  await log(req, { customerId, action: 'download', dataKind: input.kind, recordType: f.recordType, recordId: input.recordId, recordNumber: f.number, attachmentId: input.attachmentId });
  return storage().createDownloadUrl(att.key, att.originalName, att.mimeType);
}
/**
 * «إرسال المرفق للعميل عبر القناة المناسبة»: by email it is composed through the mailbox adapter (still disabled — a
 * draft with a `mailto:` link the agent sends from his own client, DECISIONS §20 S3); on any other channel it is sent
 * from that channel's tool and recorded here. Either way the send is in the share log and, when a conversation is
 * named, in its thread.
 */
export async function sendShared(req: AuthedRequest, customerId: string, input: CsShareSendInput) {
  const f = await assertFile(req, customerId, input, 'send');
  let conversation = null;
  if (input.conversationId) {
    conversation = await CsConversation.findOne({ _id: input.conversationId, customerId, deletedAt: null });
    if (!conversation) throw badRequest('المحادثة ليست لهذا العميل', [{ path: 'conversationId', message: 'اختر محادثة العميل' }]);
    if (conversation.state === 'closed') throw badRequest('المحادثة مغلقة');
  }
  if (input.channel === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(input.recipient)) throw badRequest('البريد الإلكتروني غير صالح', [{ path: 'recipient', message: 'أدخل بريد العميل' }]);
  const label = `${CS_SHARE_KIND_AR[input.kind]} — ${f.number}`;
  const result = await withTransaction(async (session) => {
    const mail =
      input.channel === 'email'
        ? await composeAndSend(
            { recordType: 'cs_share', recordId: customerId, customerId },
            { from: { userId: String(req.auth.user._id), email: req.auth.user.email, name: req.auth.user.displayNameAr, mailbox: 'department' }, to: [input.recipient], cc: [], subject: label, bodyText: input.note ?? label, attachmentIds: [input.attachmentId] },
            session,
          )
        : null;
    await CsShareLog.create([{ customerId, conversationId: conversation?._id, action: 'send', dataKind: input.kind, recordType: f.recordType, recordId: input.recordId, recordNumber: f.number, attachmentId: input.attachmentId, channel: input.channel, recipient: input.recipient, note: input.note, emailMessageId: mail?._id, byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr }], { session });
    if (conversation) {
      await CsMessage.create([{ conversationId: conversation._id, kind: 'outbound', channel: input.channel, body: `${label}${input.note ? `\n${input.note}` : ''}`, attachmentIds: [input.attachmentId], authorUserId: req.auth.user._id, authorName: req.auth.user.displayNameAr, occurredAt: new Date(), source: 'manual', delivery: { state: 'recorded', emailMessageId: mail?._id } }], { session });
      await logEvent(req, { recordType: 'conversation', recordId: conversation._id, type: 'document_sent', note: label }, session);
    }
    await recordAudit(actorFrom(req), { action: 'send', resource: 'cs.share', resourceId: input.recordId, sensitive: true, meta: { customerId, dataKind: input.kind, channel: input.channel, attachmentId: input.attachmentId } }, session);
    return mail;
  });
  return { sent: true, channelAr: CS_CHANNEL_AR[input.channel as CsChannel], mailto: result?.mailto ?? null, emailMessageId: result ? String(result._id) : null, state: result?.state ?? 'recorded' };
}

/** The share log: an agent sees what he did, the manager and the executive everything [CS §6.6]. */
export async function listShareLog(req: AuthedRequest, q: ListCsShareLogQuery) {
  const level = await levelOf(req);
  if (!level) throw forbidden('سجل المشاركة لقسم خدمة العملاء');
  const f: Record<string, unknown> = {};
  if (level === 'agent' || q.mine) f.byUserId = req.auth.user._id;
  if (q.customerId) f.customerId = q.customerId;
  if (q.action) f.action = q.action;
  if (q.from || q.to) f.at = { ...(q.from ? { $gte: dayStart(q.from) } : {}), ...(q.to ? { $lt: dayEnd(q.to) } : {}) };
  const [rows, total] = await Promise.all([CsShareLog.find(f).sort({ at: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(), CsShareLog.countDocuments(f)]);
  const customers = new Map((await Promise.all([...new Set(rows.map((r) => String(r.customerId)))].map(async (cid) => [cid, await csCustomerBase(cid)] as const))).map(([k, v]) => [k, v]));
  return {
    items: rows.map((r) => ({
      _id: String(r._id),
      at: r.at,
      action: r.action,
      dataKind: r.dataKind,
      dataKindAr: CS_SHARE_KIND_AR[r.dataKind as CsShareKind] ?? r.dataKind,
      recordNumber: r.recordNumber ?? '',
      channelAr: r.channel ? (CS_CHANNEL_AR[r.channel as CsChannel] ?? r.channel) : '',
      recipient: r.recipient ? recipientMask(r.recipient) : '',
      customerId: String(r.customerId),
      customerName: customers.get(String(r.customerId))?.nameAr ?? '',
      customerNumber: customers.get(String(r.customerId))?.number ?? '',
      byName: r.byName ?? '',
      // A send's accompanying message, or the marker of a print of the file (`CS_FILE_PRINT_NOTE_AR`).
      note: r.note ?? '',
    })),
    total,
    page: q.page,
    limit: q.limit,
  };
}

// ------------------------------------------------------------------------------------------------
// The policy itself — changed by the executive or the system admin, never by the Customer Service manager (Q3)
// ------------------------------------------------------------------------------------------------
const policyEditor = (req: AuthedRequest) => req.auth.roleCodes.includes('executive') || req.auth.roleCodes.includes('system_admin');
export async function getSharePolicy(req: AuthedRequest) {
  if (!(await levelOf(req)) && !policyEditor(req)) throw forbidden();
  const policy = await sharePolicy();
  return { items: CS_SHARE_KINDS.map((k) => ({ kind: k, labelAr: CS_SHARE_KIND_AR[k], ...policy[k], sendable: ['contract_file', 'invoice_file', 'certificates'].includes(k) })), canEdit: policyEditor(req) };
}
/** Who edits the policy; also run by the route before the body is read (403 before 400 — QA API-2). */
export function requirePolicyEditor(req: AuthedRequest): void {
  if (!policyEditor(req)) throw forbidden('تعديل سياسة إتاحة البيانات للإدارة التنفيذية أو مدير النظام');
}
export async function setSharePolicy(req: AuthedRequest, value: CsSharePolicy) {
  requirePolicyEditor(req);
  // Only files can be sent to a customer; a line that is not a file keeps «لا أحد» for sending.
  for (const k of CS_SHARE_KINDS) if (!['contract_file', 'invoice_file', 'certificates'].includes(k) && value[k]?.send !== 'none') throw badRequest('الإرسال للعميل للمستندات فقط', [{ path: `value.${k}.send`, message: 'اختر «لا أحد»' }]);
  await setSetting('cs.sharePolicy', value, actorFrom(req));
  return getSharePolicy(req);
}

// ------------------------------------------------------------------------------------------------
// Individuals and organizations [CS §6.2, §6.3, §6.13.1–2]
// ------------------------------------------------------------------------------------------------
export async function listCustomers(req: AuthedRequest, q: ListCsCustomersQuery) {
  if (!(await wide(req, 'cs.customers', 'view'))) throw forbidden('صفحات العملاء لقسم خدمة العملاء');
  if (q.segment && !(MKT_SEGMENTS as readonly string[]).includes(q.segment)) throw badRequest('الشريحة ليست من القائمة');
  const out = await csListCustomers(q);
  return { ...out, items: out.items.map((c) => ({ ...c, segmentAr: c.segment ? (MKT_SEGMENT_AR[c.segment as keyof typeof MKT_SEGMENT_AR] ?? c.segment) : null })) };
}
export async function setSegment(req: AuthedRequest, id: string, segment: string | null) {
  const level = await levelOf(req);
  if (!level || level === 'executive') throw forbidden('تصنيف العملاء لموظفي خدمة العملاء');
  if (segment && !(MKT_SEGMENTS as readonly string[]).includes(segment)) throw badRequest('الشريحة ليست من القائمة', [{ path: 'segment', message: 'اختر من القائمة' }]);
  await setCustomerSegment(req, id, segment);
  return getCustomerFile(req, id);
}

// ------------------------------------------------------------------------------------------------
// Email from a conversation [CS §6.4 «الرد وإرسال البريد الإلكتروني من داخل النظام», §6.9]
// ------------------------------------------------------------------------------------------------
export async function emailFromConversation(req: AuthedRequest, id: string, input: CsEmailInput) {
  const r = await reach(req);
  if (!r.agent) throw forbidden('المراسلات لموظفي خدمة العملاء');
  const c = OID.test(id) ? await CsConversation.findOne({ _id: id, deletedAt: null }) : null;
  if (!c) throw notFound();
  if (c.state === 'closed') throw badRequest('المحادثة مغلقة');
  // Only files that already belong to the conversation: a contract, invoice or certificate goes through its policy.
  const own = new Set([...(c.attachmentIds ?? []).map(String), ...(await CsMessage.find({ conversationId: c._id }).select('attachmentIds').lean()).flatMap((m) => (m.attachmentIds ?? []).map(String))]);
  const foreign = input.attachmentIds.filter((a) => !own.has(a));
  if (foreign.length) throw badRequest('أرفق من ملفات المحادثة فقط؛ العقود والفواتير والشهادات تُرسل من ملف العميل', [{ path: 'attachmentIds', message: 'ملف ليس من المحادثة' }]);
  const mail = await withTransaction(async (session) => {
    const m = await composeAndSend(
      { recordType: 'cs_conversation', recordId: String(c._id), customerId: c.customerId },
      { from: { userId: String(req.auth.user._id), email: req.auth.user.email, name: req.auth.user.displayNameAr, mailbox: 'department' }, to: input.to, cc: input.cc, subject: input.subject, bodyText: input.body, attachmentIds: input.attachmentIds },
      session,
    );
    await CsMessage.create([{ conversationId: c._id, kind: 'outbound', channel: 'email', body: `${input.subject}\n\n${input.body}`, attachmentIds: input.attachmentIds, authorUserId: req.auth.user._id, authorName: req.auth.user.displayNameAr, occurredAt: new Date(), source: 'manual', delivery: { state: m.state === 'sent' ? 'sent' : m.state === 'failed' ? 'failed' : 'recorded', emailMessageId: m._id } }], { session });
    const set: Record<string, unknown> = c.firstResponseAt ? {} : { firstResponseAt: new Date() };
    if (!c.assigneeUserId) set.assigneeUserId = req.auth.user._id;
    if (Object.keys(set).length) await CsConversation.updateOne({ _id: c._id }, { $set: set }, { session });
    await logEvent(req, { recordType: 'conversation', recordId: c._id, type: 'email_composed', note: input.subject }, session);
    await recordAudit(actorFrom(req), { action: 'send', resource: 'cs.conversations', resourceId: id, meta: { emailMessageId: String(m._id), to: input.to.length } }, session);
    return m;
  });
  return { emailMessageId: String(mail._id), state: mail.state, mailto: mail.mailto };
}
/** «أُرسلت خارج النظام»: the agent sent the draft from his own mail client. */
export async function markEmailSent(req: AuthedRequest, emailId: string) {
  if (!OID.test(emailId) || !(await markSentExternally(emailId, String(req.auth.user._id)))) throw notFound();
  await CsMessage.updateOne({ 'delivery.emailMessageId': emailId }, { $set: { 'delivery.state': 'sent' } });
  return { state: 'sent_externally' };
}

/** «تسجيل بيانات التواصل والمسؤولين المعنيين» [CS §6.3]. */
export async function addContact(req: AuthedRequest, id: string, input: Parameters<typeof csAddContact>[2]) {
  const level = await levelOf(req);
  if (!level || level === 'executive') throw forbidden('تسجيل المسؤولين لموظفي خدمة العملاء');
  await csAddContact(req, id, input);
  return getCustomerFile(req, id);
}
