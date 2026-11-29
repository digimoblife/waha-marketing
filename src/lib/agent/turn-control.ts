import { AsyncLocalStorage } from 'node:async_hooks';

export interface DeliveryJournal {
  begin(): Promise<string | null>;
  finish(token: string, status: 'SENT' | 'FAILED' | 'UNKNOWN', wahaId?: string): Promise<unknown>;
}

export interface TurnControl {
  signal: AbortSignal;
  deadline: number;
  modelDeadline: number;
  isRetry: boolean;
  sawRateLimit: boolean;
  usedTools: boolean;
  markOutboundInFlight(inFlight: boolean): void;
  pendingMessageIds(): string[] | Promise<string[]>;
  beginDelivery(): void | Promise<void>;
  reserveQuota?(maxDailyTurns: number): Promise<boolean>;
  beforeTool?(): Promise<void>;
  journal?: DeliveryJournal;
}

export const turnControl = new AsyncLocalStorage<TurnControl>();

export type TurnResult =
  | { status: 'SENT' }
  | { status: 'CANCELLED' | 'RETRYABLE' | 'FAILED' | 'ESCALATED'; reason: string };
