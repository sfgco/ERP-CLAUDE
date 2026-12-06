import type { PrcSourceType } from '@eayni/shared';
import { salesPrcPort } from '../sales/prcPort';
import { mktPrcPort } from '../marketing/prcPort';
import type { PrcSourcePort } from './ports';
import { prcRequestPort } from './requests.port';

/** The three sources of Procurement's inbox [plan §2, §3.11; DECISIONS §31 Q1]. */
export const PORTS: Record<PrcSourceType, PrcSourcePort> = {
  prc_request: prcRequestPort,
  sales_request: salesPrcPort,
  mkt_ticket: mktPrcPort,
};
