import { describe, expect, it } from 'vitest';
import { MAX_ATTEMPTS, retryDelayMs } from '../src/index';

describe('retryDelayMs', () => {
  it('backs off over roughly two hours', () => {
    const seconds = Array.from({ length: MAX_ATTEMPTS - 1 }, (_, i) => retryDelayMs(i + 1, undefined, () => 0.5) / 1000);
    expect(seconds).toEqual([10, 50, 250, 1250, 6250]);
  });
  it('stays within ±20 % and the 2 h cap', () => {
    expect(retryDelayMs(1, undefined, () => 0)).toBe(8_000);
    expect(retryDelayMs(1, undefined, () => 1)).toBe(12_000);
    expect(retryDelayMs(50, undefined, () => 0.5)).toBe(7_200_000);
  });
  it('obeys Retry-After, within a day', () => {
    expect(retryDelayMs(1, 90_000)).toBe(90_000);
    expect(retryDelayMs(1, 1e12)).toBe(86_400_000);
  });
});
