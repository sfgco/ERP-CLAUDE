import type { GovNoticeInput, GovNoticeListQuery } from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { getNotice, listMyNotices, listNotices, openMyNotice, sendNotice, type NoticeDesk } from '../governance/notices.service';
import { requireMember, requireReader } from './access';

/**
 * «الإشعارات — التواصل مع الإدارات» [BD §1.4, §1.7; plan §8.2; DECISIONS §35 Q19; port P5]. Governance's notice machinery
 * with Business Development as the sender: one notice store, BD's own numbers (`BDN-`) and register; to one or more
 * employees, one or more departments or everyone; «تنبيه – تعميم – تذكير – ملاحظة»; read state and time from each
 * recipient's notification; never edited after sending; a «تعميم» to a department or everyone is published in News under
 * «تطوير الأعمال».
 */
export const BD_NOTICE_DESK: NoticeDesk = {
  sender: 'business_development',
  senderAr: 'تطوير الأعمال',
  requireMember,
  requireReader,
  numberKey: 'bdNotice',
  notificationType: 'bd.notice',
  myLink: (id) => `/bd/my-notices/${id}`,
  auditResource: 'bd.notices',
};

export const sendBdNotice = (req: AuthedRequest, input: GovNoticeInput) => sendNotice(req, input, BD_NOTICE_DESK);
export const listBdNotices = (req: AuthedRequest, q: GovNoticeListQuery) => listNotices(req, q, BD_NOTICE_DESK);
export const getBdNotice = (req: AuthedRequest, id: string) => getNotice(req, id, BD_NOTICE_DESK);
export const listMyBdNotices = (req: AuthedRequest) => listMyNotices(req, BD_NOTICE_DESK);
export const openMyBdNotice = (req: AuthedRequest, id: string) => openMyNotice(req, id, BD_NOTICE_DESK);
