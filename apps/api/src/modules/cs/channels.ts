import { CS_CHANNELS, CS_CHANNEL_AR, type CsChannel } from '@eayni/shared';
import type { InboundMessage } from './conversations.service';

/**
 * Channel adapters [CS §6.4 «ربط قنوات التواصل», §6.12 «عبر التكاملات الرسمية»; DECISIONS §27 Q1]. Manual entry works
 * first; an adapter later fills the same conversation record through `ingest`. **Nothing is registered here**: each
 * channel needs its provider, an official account and its secrets in the secrets store. Inbound traffic will enter
 * through the webhooks function (signature check, raw payload kept, idempotent on the provider's message id).
 */
export interface ChannelAdapter {
  name: string;
  channel: CsChannel;
  labelAr: string;
  /** A non-production test adapter: never counted as a connected channel. */
  sandbox?: boolean;
  /** Verify the provider's signature over the raw body. */
  verify(headers: Record<string, string | undefined>, rawBody: string): boolean;
  /** Turn a provider payload into messages; an empty list for payloads that carry none (delivery receipts…). */
  parseInbound(payload: unknown): Omit<InboundMessage, 'adapter'>[];
  /** Send a reply through the channel; resolves with the provider's message id. */
  send(to: { threadId: string }, body: string): Promise<{ messageId: string }>;
}

const adapters = new Map<string, ChannelAdapter>();
export function registerChannelAdapter(a: ChannelAdapter): void {
  adapters.set(a.name, a);
}
export function unregisterChannelAdapter(name: string): void {
  adapters.delete(name);
}
export const channelAdapter = (name: string): ChannelAdapter | undefined => adapters.get(name);
export const sandboxAvailable = (): boolean => !!adapters.get('sandbox')?.sandbox;

/** Per channel: connected through an adapter, or entered by hand. */
export function channelStatus() {
  return CS_CHANNELS.map((channel) => {
    const connected = [...adapters.values()].filter((a) => a.channel === channel && !a.sandbox);
    return { channel, labelAr: CS_CHANNEL_AR[channel], connected: connected.length > 0, adapters: connected.map((a) => a.labelAr) };
  });
}
