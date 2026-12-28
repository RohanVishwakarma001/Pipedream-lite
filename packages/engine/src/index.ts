import { advance } from './advance';
import { resolveDeps, type EngineOptions } from './deps';
import { processStep } from './step';
import { startSweeper, sweep } from './sweep';

export function createEngine(options: EngineOptions) {
  const deps = resolveDeps(options);
  return {
    advance: (runId: string) => advance(deps, runId),
    processStep: (stepId: string) => processStep(deps, stepId),
    sweep: () => sweep(deps),
    startSweeper: (everyMs: number) => startSweeper(deps, everyMs),
  };
}

export type Engine = ReturnType<typeof createEngine>;

export { createBullQueue, migrateBullQueue, startBullWorker } from './bull';
export type { BullQueue } from './bull';
export { DEFAULT_TIMINGS } from './deps';
export type { EngineOptions, EngineQueue, Logger, Timings } from './deps';
export { ingestEvent } from './ingest';
export type { IngestTarget } from './ingest';
export type { SweepResult } from './sweep';
