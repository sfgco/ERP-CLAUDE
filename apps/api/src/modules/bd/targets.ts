import type { TargetChange, TargetInput, TargetListQuery } from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { changeGovTarget, createGovTarget, getGovTarget, listGovTargets, requireTargetEditor, requireTargetsReader, targetsMeta, type TargetsDesk } from '../governance/targets.service';
import { bdReach, requireMember } from './access';

/**
 * «المستهدفات — المالية والتشغيلية» [BD §3, §1.3; answers a, e; DECISIONS §35 Q9–Q12; port P1]. One target store for the
 * whole association: BD creates and edits the same records Governance and the modules do, through the same core service,
 * never a second copy. Every save is a version with the reason, the editor (role «تطوير الأعمال») and the time; Governance
 * and BD are told of a change made by someone else. «المنطقة» is an operating or collection site (answer e); «المحقق» is
 * read from the owning module's approved figures, never typed; achievement and gap are computed on read.
 */
export const BD_TARGETS_DESK: TargetsDesk = {
  reach: bdReach,
  requireMember,
  source: 'business_development',
  role: 'business_development',
  link: (id) => `/bd/targets/${id}`,
  auditResource: 'bd.targets',
  readersAr: 'لقسم تطوير الأعمال والإدارة التنفيذية',
};

export const bdTargetsMeta = (req: AuthedRequest) => targetsMeta(req, BD_TARGETS_DESK);
export const listBdTargets = (req: AuthedRequest, q: TargetListQuery) => listGovTargets(req, q, BD_TARGETS_DESK);
export const getBdTarget = (req: AuthedRequest, id: string) => getGovTarget(req, id, BD_TARGETS_DESK);
export const createBdTarget = (req: AuthedRequest, input: TargetInput) => createGovTarget(req, input, BD_TARGETS_DESK);
export const changeBdTarget = (req: AuthedRequest, id: string, input: TargetChange) => changeGovTarget(req, id, input, BD_TARGETS_DESK);
export const requireBdTargetEditor = (req: AuthedRequest, id: string) => requireTargetEditor(req, id, BD_TARGETS_DESK);
export const requireBdTargetsReader = (req: AuthedRequest) => requireTargetsReader(req, BD_TARGETS_DESK);
