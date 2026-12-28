import { retryDelayMs } from '@app/core';
import type { SecretBox } from '@app/crypto';
import type { Db } from '@app/db';
import type { Registry } from '@app/integrations';

/** Delivery only. Postgres holds the truth, so losing or repeating a message is harmless. */
export interface EngineQueue {
  advance(runId: string): Promise<void>;
  /** `attempt` is the step's current attempt count; it makes the message unique per attempt. */
  step(stepId: string, attempt: number, delayMs?: number): Promise<void>;
}

export interface Logger {
  info(data: object, message: string): void;
  warn(data: object, message: string): void;
  error(data: object, message: string): void;
}

export interface Timings {
  /** How long a worker owns a step. Must outlast the slowest action. */
  leaseMs: number;
  maxActionMs: number;
  /** How overdue queued work must be before the sweeper delivers it again. */
  overdueMs: number;
  /** How long a run may sit with nothing scheduled before the sweeper advances it. */
  stuckRunMs: number;
}

export const DEFAULT_TIMINGS: Timings = {
  leaseMs: 90_000,
  maxActionMs: 60_000,
  overdueMs: 30_000,
  stuckRunMs: 60_000,
};

export interface EngineOptions {
  db: Db;
  queue: EngineQueue;
  registry: Registry;
  secrets: SecretBox;
  /** Handed to every action. */
  fetch: typeof globalThis.fetch;
  log: Logger;
  timings?: Partial<Timings>;
  retryDelay?: typeof retryDelayMs;
}

export interface EngineDeps extends Omit<EngineOptions, 'timings' | 'retryDelay'> {
  timings: Timings;
  retryDelay: typeof retryDelayMs;
}

export function resolveDeps(options: EngineOptions): EngineDeps {
  const timings = { ...DEFAULT_TIMINGS, ...options.timings };
  if (timings.leaseMs <= timings.maxActionMs) throw new Error('leaseMs must be longer than maxActionMs');
  return { ...options, timings, retryDelay: options.retryDelay ?? retryDelayMs };
}
