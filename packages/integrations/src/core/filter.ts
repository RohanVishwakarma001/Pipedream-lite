import { PermanentError } from '@app/core';
import { z } from 'zod';
import { defineAction } from '../types';

const NUMERIC = ['gt', 'gte', 'lt', 'lte'] as const;
const operators = [
  'eq', 'neq', 'contains', 'not_contains', 'starts_with', 'ends_with', ...NUMERIC, 'is_empty', 'is_not_empty',
] as const;

const rule = z.object({ field: z.unknown(), operator: z.enum(operators), value: z.unknown().optional() });
type Rule = z.output<typeof rule>;

/** Rules rather than JavaScript: easier to build in the UI, and nothing to sandbox. */
export const filter = defineAction()({
  kind: 'action',
  type: 'core.filter',
  name: 'Filter',
  icon: 'filter',
  description: 'Continues down the "true" or "false" path',
  retrySafety: 'safe',
  billable: false,
  missingValues: 'null', // so "is empty" can be asked about a missing field
  input: z.object({ match: z.enum(['all', 'any']).default('all'), rules: z.array(rule).min(1) }),
  sampleOutput: { passed: true },

  async run({ input }) {
    const results = input.rules.map(test); // every rule is checked, so a mistake never hides behind another
    const passed = input.match === 'all' ? results.every(Boolean) : results.some(Boolean);
    return { output: { passed }, branch: String(passed) };
  },
});

function test({ field, operator, value }: Rule): boolean {
  switch (operator) {
    case 'is_empty': return isEmpty(field);
    case 'is_not_empty': return !isEmpty(field);
    case 'eq': return equals(field, value);
    case 'neq': return !equals(field, value);
    case 'contains': return contains(field, value);
    case 'not_contains': return !contains(field, value);
    case 'starts_with': return field !== null && toText(field).startsWith(toText(value));
    case 'ends_with': return field !== null && toText(field).endsWith(toText(value));
    default: {
      if (isEmpty(field)) return false;
      const [a, b] = [toNumber(field), toNumber(value)];
      return operator === 'gt' ? a > b : operator === 'gte' ? a >= b : operator === 'lt' ? a < b : a <= b;
    }
  }
}

function isEmpty(v: unknown): boolean {
  if (v === null || v === undefined || v === '') return true;
  return typeof v === 'object' && Object.keys(v).length === 0;
}

/** Config values are typed as text, so 500 and "500.00" match when one side is a number. */
function equals(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' || typeof b === 'number') {
    const [x, y] = [asNumber(a), asNumber(b)];
    if (x !== undefined && y !== undefined) return x === y;
  }
  return toText(a) === toText(b);
}

function contains(field: unknown, value: unknown): boolean {
  if (Array.isArray(field)) return field.some((item) => equals(item, value));
  return field !== null && toText(field).includes(toText(value));
}

function toText(v: unknown): string {
  if (v === null || v === undefined) return '';
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

function asNumber(v: unknown): number | undefined {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
}

function toNumber(v: unknown): number {
  const n = asNumber(v);
  if (n === undefined) throw new PermanentError(`"${toText(v).slice(0, 50)}" is not a number`);
  return n;
}
