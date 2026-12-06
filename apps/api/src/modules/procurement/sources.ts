import type { PrcSourceType } from '@eayni/shared';
import { salesPrcPort } from '../sales/prcPort';
import { mktPrcPort } from '../marketing/prcPort';
import type { PrcSourcePort } from './ports';
import { prcRequestPort } from './requests.port';

/**
 * The three sources of Procurement's inbox [plan §2, §3.11; DECISIONS §31 Q1]. Resolved at call time (the Finance
 * method), so the order in which the modules load never matters — Sales and Marketing also read Procurement's store.
 */
export function portOf(type: PrcSourceType): PrcSourcePort {
  switch (type) {
    case 'prc_request':
      return prcRequestPort;
    case 'sales_request':
      return salesPrcPort;
    case 'mkt_ticket':
      return mktPrcPort;
  }
}
