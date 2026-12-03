import type { FinApproverRole, FinAuthorityRow, FinSod, FinSourceType } from '@eayni/shared';
import { FIN_APPROVER_ROLE_AR } from '@eayni/shared';
import type { UserDoc } from '../../core/auth/model';
import { badRequest, forbidden } from '../../core/http/errors';
import { getSetting } from '../../core/settings/service';
import { hasRole } from './access';
import { FinCase } from './cases.model';

/**
 * The financial authority matrix and the segregation of duties, in one place [FIN §12; DECISIONS §29 Q3, Q4]. Every
 * Finance step on every source — the department request and each thin stage of Sales, Marketing and HR — passes through
 * `assertFinanceStep`, whichever page it was taken from. This file imports no source module, so each of them may call it.
 */
export interface AuthorityAnswer {
  /** The role the matrix names; null while the matrix is empty (the standing rule of each source continues). */
  role: FinApproverRole | null;
  /** «حدود الاعتماد غير محددة». */
  unset: boolean;
  /** The matrix has rows but there is no amount to read it with yet. */
  amountMissing: boolean;
}

/** Payroll runs and final settlements stay with the Finance manager whatever the matrix says (Q3). */
const FIXED: Partial<Record<FinSourceType, FinApproverRole>> = { hr_payroll_run: 'finance_manager', hr_settlement: 'finance_manager' };

/** Rows are read in order; the first whose kinds match and whose ceiling covers the total with VAT names the role. */
export function matchAuthority(matrix: FinAuthorityRow[], sourceType: FinSourceType, totalHalalas: number | null | undefined, ownFinance = false): AuthorityAnswer {
  // Segregation rule 4: a request of the Finance department itself is decided by the executive.
  if (ownFinance) return { role: 'executive', unset: false, amountMissing: false };
  const fixed = FIXED[sourceType];
  if (fixed) return { role: fixed, unset: false, amountMissing: false };
  const rows = matrix.filter((r) => !r.kinds.length || r.kinds.includes(sourceType));
  if (!rows.length) return { role: null, unset: true, amountMissing: false };
  if (typeof totalHalalas !== 'number') return { role: null, unset: false, amountMissing: true };
  for (const row of rows) if (row.ceilingHalalas === null || totalHalalas <= row.ceilingHalalas) return { role: row.role, unset: false, amountMissing: false };
  // Above every ceiling: «الإدارة التنفيذية تعتمد ما يتجاوز الصلاحيات».
  return { role: 'executive', unset: false, amountMissing: false };
}

export async function requiredApproval(sourceType: FinSourceType, totalHalalas: number | null | undefined, ownFinance = false): Promise<AuthorityAnswer> {
  return matchAuthority((await getSetting('finance.authorityMatrix')) as FinAuthorityRow[], sourceType, totalHalalas, ownFinance);
}

export type FinStep = 'review' | 'approve' | 'reject' | 'pay';
export interface FinStepFacts {
  sourceType: FinSourceType;
  sourceId: string;
  step: FinStep;
  /** The amount being decided, when the source carries one; otherwise Finance's own figures on its file are read. */
  amountHalalas?: number | null;
  /** Requester, preparer, sender, owner of the source record. */
  creatorUserIds: unknown[];
  /** Who approved it, for the payment step (the source's own record of it). */
  approverUserId?: unknown;
  /** The source belongs to the Finance department itself. */
  ownFinance?: boolean;
}
export interface FinStepAnswer {
  /** Relations the source's workflow should add for this caller (the executive deciding where the matrix names them). */
  grant: string[];
  authority: AuthorityAnswer;
}

const same = (a: unknown, b: unknown) => !!a && !!b && String(a) === String(b);

/**
 * May this user take this Finance step on this record? Throws 403 with the rule's own sentence, or answers with what
 * the matrix said. The rules hold whatever a workflow configuration allows (golden rule 7).
 */
export async function assertFinanceStep(user: Pick<UserDoc, '_id' | 'roles'>, f: FinStepFacts): Promise<FinStepAnswer> {
  const me = String(user._id);
  // Rule 1: nobody takes a Finance step on what they raised, prepared or sent.
  if (f.creatorUserIds.some((c) => same(c, me))) throw forbidden('لا يجوز لمن رفع الطلب أو أعدّه أو أرسله أن يراجعه أو يعتمده أو يسدده (فصل المهام)');
  const file = await FinCase.findOne({ sourceType: f.sourceType, sourceId: f.sourceId }).select('kind figures figuresFrom sourceAmountHalalas reviewerUserId approvedByUserId').lean();
  // F7 [DECISIONS §30 Q8]: scrap the cooperative buys carries no amount from Sales — Finance types it before approving.
  if (f.step === 'approve' && f.sourceType === 'sales_request' && file?.kind === 'payable' && typeof file.figures?.totalHalalas !== 'number')
    throw badRequest('أدخل مبلغ المالية للسكراب أولاً — لا يُعتمد ولا يُسدَّد مبلغ لم تكتبه المالية', [{ path: 'figures', message: 'المبلغ مطلوب' }]);
  // The amount the matrix reads: what the caller is approving, else Finance's own total, else the amount the source asked for.
  const amount = typeof f.amountHalalas === 'number' ? f.amountHalalas : typeof file?.figures?.totalHalalas === 'number' ? file.figures.totalHalalas : (file?.sourceAmountHalalas ?? null);
  const authority = await requiredApproval(f.sourceType, amount, f.ownFinance);
  const grant: string[] = [];

  if (f.step === 'approve' || f.step === 'reject') {
    // Rule 2: the one who entered the Finance figures does not approve them.
    if (f.step === 'approve' && file?.figuresFrom === 'entered' && same(file.figures?.enteredByUserId, me)) throw forbidden('من أدخل أرقام المالية لا يعتمدها (فصل المهام)');
    if (authority.amountMissing && f.step === 'approve') throw badRequest('أدخل أرقام المالية أولاً ليتحدد صاحب صلاحية الاعتماد');
    // While the matrix is empty the standing rule continues: the Finance manager decides a department request (Q3).
    if (authority.unset && f.sourceType === 'fin_request' && !hasRole(user, 'finance_manager')) throw forbidden('حدود الاعتماد غير محددة؛ يعتمد مدير المالية حتى تحددها الإدارة التنفيذية');
    if (authority.role) {
      const holds = hasRole(user, authority.role);
      // A rejection may also come from the Finance manager who would otherwise only recommend.
      const mayReject = f.step === 'reject' && hasRole(user, 'finance_manager') && !f.ownFinance;
      if (!holds && !mayReject) throw forbidden(`اعتماد هذا الطلب من صلاحية ${FIN_APPROVER_ROLE_AR[authority.role]} حسب مصفوفة الصلاحيات المالية`);
      // The source's own workflow names the Finance manager; the executive decides in that seat when the matrix says so.
      if (holds && authority.role === 'executive') grant.push('finance_manager', 'executive');
    }
  }
  if (f.step === 'pay') {
    // Rule 3: the approver never records the payment.
    if (same(f.approverUserId, me) || same(file?.approvedByUserId, me)) throw forbidden('من اعتمد الطلب لا يسجل سداده (فصل المهام)');
    const sod = (await getSetting('finance.sod')) as FinSod;
    if (!sod.reviewerMayPay && (same(file?.reviewerUserId, me) || same(file?.figures?.enteredByUserId, me))) throw forbidden('من راجع الطلب لا يسجل سداده (فصل المهام)');
  }
  return { grant, authority };
}
