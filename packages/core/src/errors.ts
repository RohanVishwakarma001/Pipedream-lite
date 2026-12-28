/** What an adapter throws tells the engine what to do next. See docs/BLUEPRINT.md, "Retries". */
export abstract class StepError extends Error {
  abstract readonly kind: 'retryable' | 'permanent' | 'auth' | 'ambiguous';
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
  }
}

/** The vendor definitely did not act: rate limited, or the request never left. */
export class RetryableError extends StepError {
  readonly kind = 'retryable';
  readonly retryAfterMs: number | undefined;
  constructor(message: string, options: ErrorOptions & { retryAfterMs?: number | undefined } = {}) {
    super(message, options);
    this.retryAfterMs = options.retryAfterMs;
  }
}

/** Trying again cannot help: bad input, rejected request. */
export class PermanentError extends StepError {
  readonly kind = 'permanent';
}

/** Credentials no longer work. The connection is marked broken. */
export class AuthError extends StepError {
  readonly kind = 'auth';
}

/** The vendor may or may not have acted. Retried only when the action is safe to repeat. */
export class AmbiguousError extends StepError {
  readonly kind = 'ambiguous';
}

export const MAX_ATTEMPTS = 6;
const BASE_DELAY_MS = 10_000;
const MAX_DELAY_MS = 2 * 60 * 60_000;
const MAX_RETRY_AFTER_MS = 24 * 60 * 60_000;

/** Delay before the attempt after `attempt`: 10 s × 5^(attempt−1), at most 2 h, ±20 %. The vendor's own wait wins. */
export function retryDelayMs(attempt: number, retryAfterMs?: number, random: () => number = Math.random): number {
  if (retryAfterMs !== undefined && retryAfterMs >= 0) return Math.min(retryAfterMs, MAX_RETRY_AFTER_MS);
  const base = Math.min(BASE_DELAY_MS * 5 ** (attempt - 1), MAX_DELAY_MS);
  return Math.round(base * (0.8 + random() * 0.4));
}
