import type { FinSourceType } from '@eayni/shared';
import { hrAdvanceFinancePort, hrPayrollFinancePort, hrSettlementFinancePort } from '../hr/financeStagePort';
import { mktExpenseFinancePort, mktTicketFinancePort } from '../marketing/financePort';
import { salesFinancePort } from '../sales/financePort';
import { prcRequestFinancePort } from '../procurement/financePort';
import type { FinSourcePort } from './ports';
import { finRequestPort } from './requests.port';
import { customerRefundPort } from './refunds.port';

/**
 * The source modules whose records reach Finance [FIN §11]. Procurement joins when its module exists (DECISIONS §29
 * Q20). Resolved at call time, so the order in which the modules load never matters.
 */
export function portOf(type: FinSourceType): FinSourcePort {
  switch (type) {
    case 'fin_request':
      return finRequestPort;
    case 'mkt_expense':
      return mktExpenseFinancePort;
    case 'mkt_ticket':
      return mktTicketFinancePort;
    case 'sales_request':
      return salesFinancePort;
    case 'hr_payroll_run':
      return hrPayrollFinancePort;
    case 'hr_settlement':
      return hrSettlementFinancePort;
    case 'hr_advance':
      return hrAdvanceFinancePort;
    case 'customer_refund':
      return customerRefundPort;
    // Procurement P2 [PRC §4; DECISIONS §31 Q7]: the purchase request, approval only, under its own number.
    case 'prc_request':
      return prcRequestFinancePort;
  }
}
