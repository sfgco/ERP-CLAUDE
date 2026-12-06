import type { ItSourceType } from '@eayni/shared';
import { ticketItPort } from '../tickets/itPort';
import { csTransferItPort } from '../cs/itPort';
import { offboardingItPort } from '../hr/itPort';
import type { ItSourcePort } from './ports';

/** The three sources of the IT inbox [plan §2.2]. Resolved at call time, so module load order never matters. */
export function portOf(type: ItSourceType): ItSourcePort {
  switch (type) {
    case 'ticket':
      return ticketItPort;
    case 'cs_transfer':
      return csTransferItPort;
    case 'offboarding':
      return offboardingItPort;
  }
}
