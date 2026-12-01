import type { ChannelAdapter } from './channels';

/**
 * Sandbox channel [CS §6.4; DECISIONS §27 Q1]: registered outside production only, so the whole inbound path (a message
 * arriving, being matched to a customer by phone, opening an unassigned conversation, a second message joining it) can be
 * walked without a provider. It talks to nothing outside the process and never makes a channel read as «مربوطة».
 */
export const SANDBOX_ADAPTER: ChannelAdapter = {
  name: 'sandbox',
  channel: 'whatsapp',
  labelAr: 'قناة تجريبية',
  sandbox: true,
  verify: () => true,
  parseInbound: () => [],
  send: async () => ({ messageId: `sandbox-${Date.now()}` }),
};
