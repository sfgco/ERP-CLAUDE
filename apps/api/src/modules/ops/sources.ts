import type { OpsSourceType } from '@eayni/shared';
import { salesOpsPort } from '../sales/opsPort';
import { susDestructionOpsPort, susInitiativeOpsPort } from '../sustainability/opsPort';
import { csTransferOpsPort } from '../cs/opsPort';
import type { OpsSourcePort } from './ports';

/** The source modules whose records reach Operations [OPS §2.1, §4]. Procurement joins when its module exists (Q9). */
export const PORTS: Record<OpsSourceType, OpsSourcePort> = {
  sales_request: salesOpsPort,
  sus_initiative: susInitiativeOpsPort,
  sus_destruction: susDestructionOpsPort,
  cs_transfer: csTransferOpsPort,
};
