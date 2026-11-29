import { AsyncLocalStorage } from 'node:async_hooks';

export interface TurnControl {
  signal: AbortSignal;
  deadline: number;
  modelDeadline: number;
  isRetry: boolean;
  sawRateLimit: boolean;
  usedTools: boolean;
  markOutboundInFlight(inFlight: boolean): void;
  pendingMessageIds(): string[];
  beginDelivery(): void;
}

export const turnControl = new AsyncLocalStorage<TurnControl>();

export type TurnResult =
  | { status: 'SENT' }
  | { status: 'CANCELLED' | 'RETRYABLE' | 'FAILED' | 'ESCALATED'; reason: string };
