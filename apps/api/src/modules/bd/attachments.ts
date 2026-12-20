import type { AttachmentsDesk } from '../governance/attachments.service';

/**
 * «المرفقات الإدارية المعتمدة» from Business Development's page [BD-r د; DECISIONS §35 «BD-r part 2», Q1]: the one store in
 * Governance's module, reached through the same service with BD as the desk — never a copy. BD's members upload, add
 * versions and change who reads; the BD manager archives; BD's members and the executive read every attachment.
 */
export const BD_ATTACHMENTS_DESK: AttachmentsDesk = {
  code: 'business_development',
  deskAr: 'تطوير الأعمال',
  base: '/bd',
  auditResource: 'bd.attachments',
  member: (r) => r.bd,
  manager: (r) => r.bdManager,
};
