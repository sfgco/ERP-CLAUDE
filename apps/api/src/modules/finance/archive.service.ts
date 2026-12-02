import { FIN_ARCHIVE_KIND_AR, FIN_ATTACHMENT_KIND_AR, FIN_STATEMENT_PERIOD_AR, arabicSearchRegex, type FinArchiveKind, type FinArchiveQuery, type FinAttachmentKind, type FinStatementPeriod } from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { forbidden } from '../../core/http/errors';
import { riyadhDate } from '../../core/dates/businessDays';
import { DocumentRecord } from '../../core/documents/model';
import { Attachment } from '../../core/files/model';
import { Party } from '../../core/parties/model';
import { getSetting } from '../../core/settings/service';
import { departmentNames, finReach } from './access';
import { FinCase } from './cases.model';
import { syncCases } from './cases.service';
import { FinPayment } from './payments.model';
import { FinRequest, FinStatement } from './requests.model';

/**
 * «أرشيف إلكتروني للمستندات» [FIN §1 «أرشفة المستندات المالية حسب القسم والأسبوع والشهر», §13, §14.9; DECISIONS §29 Q16]
 * — a view, never a copy: the files of every closed request, the proofs of its payments, the statements that are
 * complete and the party documents, each still owned by its record and opened through that record's own access rule.
 * A closed request's files are locked (nothing is deleted or replaced); nothing is ever purged in phase 1 — the
 * retention period is a setting the owner fills later.
 *
 * Who reads what: the Finance roles everything; the executive everything except the sensitive party documents (the
 * IBAN letter); a department manager or delegate their own department's request files and statements — never a payment
 * proof (FIN §13 «الحسابات البنكية»).
 */
const CAP = 2000;
interface Entry {
  attachmentId: string;
  kind: FinArchiveKind;
  /** What the document is: «الفاتورة», «إثبات دفع», the statement's period, the party document's title. */
  docAr: string;
  number: string;
  departmentCode: string;
  payeeName: string;
  supplierInvoiceNumber: string;
  /** The day the document is filed under — a Riyadh day. */
  day: string;
  link: string;
  closedAt: Date | null;
}

export async function listArchive(req: AuthedRequest, q: FinArchiveQuery) {
  const r = await finReach(req);
  if (!r.reader && !r.raise.length) throw forbidden('الأرشيف للمالية والإدارة التنفيذية ومديري الأقسام');
  await syncCases();
  const depts = await departmentNames();
  const codeOf = (id: unknown) => depts.get(String(id))?.code ?? '';
  const own = r.reader ? {} : { departmentId: { $in: r.raise } };
  const want = (k: FinArchiveKind) => !q.kind || q.kind === k;
  const entries: Entry[] = [];
  let truncated = false;

  // ---- Closed requests: their own files and — for the readers — the proofs of their payments.
  const closed = want('request_file') || want('payment_proof') ? await FinCase.find({ sourceType: 'fin_request', closedAt: { $ne: null }, ...own }).select('sourceId number departmentCode payee supplierInvoiceNumber closedAt').sort({ closedAt: -1 }).limit(CAP).lean() : [];
  truncated ||= closed.length === CAP;
  const fileOf = new Map(closed.map((c) => [c.sourceId, c]));
  if (want('request_file') && closed.length) {
    const requests = await FinRequest.find({ _id: { $in: closed.map((c) => c.sourceId) } }).select('attachments invoiceDate sentAt').lean();
    for (const d of requests) {
      const c = fileOf.get(String(d._id));
      if (!c) continue;
      const day = d.invoiceDate ?? (d.sentAt ? riyadhDate(d.sentAt) : riyadhDate(c.closedAt as Date));
      for (const a of d.attachments ?? [])
        entries.push({ attachmentId: String(a.attachmentId), kind: 'request_file', docAr: FIN_ATTACHMENT_KIND_AR[a.kind as FinAttachmentKind] ?? a.kind, number: c.number, departmentCode: c.departmentCode ?? '', payeeName: c.payee?.name ?? '', supplierInvoiceNumber: c.supplierInvoiceNumber ?? '', day, link: `/financial-requests/${String(d._id)}`, closedAt: c.closedAt ?? null });
    }
  }
  if (want('payment_proof') && r.reader && closed.length) {
    const proofs = await FinPayment.find({ sourceType: 'fin_request', sourceId: { $in: closed.map((c) => c.sourceId) }, proofAttachmentId: { $ne: null } }).select('sourceId number paidAt proofAttachmentId').lean();
    for (const p of proofs) {
      const c = fileOf.get(p.sourceId);
      if (!c) continue;
      entries.push({ attachmentId: String(p.proofAttachmentId), kind: 'payment_proof', docAr: `${FIN_ARCHIVE_KIND_AR.payment_proof} ${p.number}`, number: c.number, departmentCode: c.departmentCode ?? '', payeeName: c.payee?.name ?? '', supplierInvoiceNumber: c.supplierInvoiceNumber ?? '', day: p.paidAt, link: `/finance/review/fin_request/${c.sourceId}`, closedAt: c.closedAt ?? null });
    }
  }

  // ---- Statements that are complete: the file the department sent with them.
  if (want('statement')) {
    const statements = await FinStatement.find({ deletedAt: null, state: 'completed', fileAttachmentId: { $ne: null }, ...own }).select('number departmentId periodType from to fileAttachmentId completedAt').sort({ from: -1 }).limit(CAP).lean();
    truncated ||= statements.length === CAP;
    for (const s of statements)
      entries.push({ attachmentId: String(s.fileAttachmentId), kind: 'statement', docAr: `${FIN_ARCHIVE_KIND_AR.statement} — ${FIN_STATEMENT_PERIOD_AR[s.periodType as FinStatementPeriod]} ${s.from} – ${s.to}`, number: s.number, departmentCode: codeOf(s.departmentId), payeeName: '', supplierInvoiceNumber: '', day: s.from, link: `/financial-requests/statements/${String(s._id)}`, closedAt: s.completedAt ?? null });
  }

  // ---- Party documents [FIN §8 «المستندات»]: for the readers; the sensitive ones for the Finance roles only.
  if (want('party_document') && r.reader && !q.department) {
    const docs = await DocumentRecord.find({ ownerType: 'party', deletedAt: null, ...(r.finance ? {} : { sensitive: { $ne: true } }) }).select('ownerId titleAr attachmentId issueDate createdAt').sort({ createdAt: -1 }).limit(CAP).lean();
    truncated ||= docs.length === CAP;
    const parties = new Map((await Party.find({ _id: { $in: [...new Set(docs.map((d) => d.ownerId))] } }).select('legalNameAr').lean()).map((p) => [String(p._id), p.legalNameAr]));
    for (const d of docs)
      entries.push({ attachmentId: String(d.attachmentId), kind: 'party_document', docAr: d.titleAr, number: '', departmentCode: '', payeeName: parties.get(d.ownerId) ?? '', supplierInvoiceNumber: '', day: riyadhDate(d.issueDate ?? (d as unknown as { createdAt: Date }).createdAt), link: `/finance/parties/${d.ownerId}`, closedAt: null });
  }

  // ---- «حسب القسم والأسبوع والشهر»: department and period; search by number, supplier, invoice number or file name.
  const names = new Map((await Attachment.find({ _id: { $in: entries.map((e) => e.attachmentId) }, deletedAt: null, status: 'uploaded' }).select('originalName mimeType size').lean()).map((a) => [String(a._id), a]));
  const rx = q.q?.trim() ? arabicSearchRegex(q.q.trim()) : null;
  const kept = entries
    .filter((e) => names.has(e.attachmentId))
    .filter((e) => !q.department || e.departmentCode === q.department)
    .filter((e) => (!q.from || e.day >= q.from) && (!q.to || e.day <= q.to))
    .filter((e) => !rx || [e.number, e.payeeName, e.supplierInvoiceNumber, e.docAr, names.get(e.attachmentId)?.originalName ?? ''].some((v) => rx.test(v)))
    .sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : a.number < b.number ? 1 : -1));
  const deptAr = new Map([...depts].map(([, d]) => [d.code, d.nameAr]));
  const years = [...new Set(entries.map((e) => e.day.slice(0, 4)))].sort().reverse();
  return {
    items: kept.slice((q.page - 1) * q.limit, q.page * q.limit).map((e) => ({
      ...e,
      kindAr: FIN_ARCHIVE_KIND_AR[e.kind],
      departmentAr: deptAr.get(e.departmentCode) ?? '',
      fileName: names.get(e.attachmentId)?.originalName ?? '',
      mimeType: names.get(e.attachmentId)?.mimeType ?? '',
      size: names.get(e.attachmentId)?.size ?? 0,
    })),
    total: kept.length,
    page: q.page,
    limit: q.limit,
    years,
    kinds: (Object.keys(FIN_ARCHIVE_KIND_AR) as FinArchiveKind[]).filter((k) => r.reader || k === 'request_file' || k === 'statement').map((k) => ({ code: k, labelAr: FIN_ARCHIVE_KIND_AR[k] })),
    departments: (r.reader ? [...depts].map(([, d]) => d) : r.raise.map((id) => depts.get(id)).filter(Boolean)).map((d) => ({ code: d!.code, nameAr: d!.nameAr })),
    /** «لم تُحدد القاعدة» (Q16): the retention period is recorded for a later decision; nothing is purged. */
    retentionYears: ((await getSetting('finance.archiveRetentionYears')) as number | null) ?? null,
    /** More than the archive reads at once of one kind: narrow the period — nothing is hidden silently. */
    truncated,
  };
}
