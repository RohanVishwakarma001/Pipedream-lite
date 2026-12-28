import { PermanentError } from './errors';
import { applyFilter } from './filters';

/** Everything a template can read: {{steps.<key>.<path>}} */
export interface Scope {
  steps: Record<string, unknown>;
}

export interface TemplateOptions {
  /** 'error' (default) fails the step. 'null' is for steps that test whether a value exists. */
  missing?: 'error' | 'null';
}

// A token's body may contain quoted text, which may itself contain braces.
const BODY = String.raw`((?:"[^"]*"|[^"{}])+)`;
const TOKEN = new RegExp(String.raw`\{\{${BODY}\}\}`, 'g');
const WHOLE = new RegExp(String.raw`^\s*\{\{${BODY}\}\}\s*$`);

/**
 * Fills {{templates}} in every string of a config value.
 * Works on the parsed object rather than JSON text, so customer data can never change its structure.
 */
export function resolveTemplates(value: unknown, scope: Scope, options: TemplateOptions = {}): unknown {
  if (typeof value === 'string') {
    const whole = WHOLE.exec(value);
    if (whole) return evaluate(whole[1]!, scope, options); // keeps numbers, arrays and objects
    return value.replace(TOKEN, (_, expr: string) => toText(evaluate(expr, scope, options), expr, options));
  }
  if (Array.isArray(value)) return value.map((v) => resolveTemplates(v, scope, options));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveTemplates(v, scope, options)]));
  }
  return value;
}

const missingValue = (expr: string) => new PermanentError(`No value found for {{${expr.trim()}}}`);

// A filter's argument is quoted text, or a path to a value: money:steps.trigger.payload.currency
const ARG = String.raw`"[^"]*"|steps(?:\.[\w$-]+|\[\d+\]|\["[^"]+"\])+`;
const FILTER = new RegExp(String.raw`^(\w+)((?:\s*:\s*(?:${ARG}))*)$`);

function readPath(path: string, scope: Scope): unknown {
  let current: unknown = scope;
  for (const segment of parsePath(path)) {
    // Own properties only: "constructor" and "__proto__" are never reachable.
    current = current !== null && typeof current === 'object' && Object.hasOwn(current, segment)
      ? (current as Record<string, unknown>)[segment]
      : undefined;
  }
  return current;
}

function evaluate(expr: string, scope: Scope, { missing = 'error' }: TemplateOptions): unknown {
  const [path = '', ...filters] = splitPipes(expr);
  let current = readPath(path, scope);
  for (const filter of filters) {
    const match = FILTER.exec(filter);
    if (!match) throw new PermanentError(`Invalid filter "${filter}"`);
    const args: string[] = [];
    for (const [arg] of match[2]!.matchAll(new RegExp(ARG, 'g'))) {
      const value = arg.startsWith('"') ? arg.slice(1, -1) : readPath(arg, scope);
      if (value === undefined || value === null) {
        if (missing === 'null') return null;
        throw missingValue(arg); // never guess a currency or a time zone
      }
      args.push(String(value));
    }
    current = applyFilter(match[1]!, args, current);
  }
  if (current !== undefined) return current;
  if (missing === 'null') return null;
  throw missingValue(expr);
}

/** Inside text a null is as wrong as a missing value: nobody wants "Hi null". */
function toText(value: unknown, expr: string, { missing = 'error' }: TemplateOptions): string {
  if (value === null) {
    if (missing === 'null') return '';
    throw missingValue(expr);
  }
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function splitPipes(expr: string): string[] {
  return (expr.match(/(?:"[^"]*"|[^"|])+/g) ?? []).map((part) => part.trim());
}

/** a.b[0]["First Name"] → ['a', 'b', '0', 'First Name'] */
export function parsePath(path: string): string[] {
  const segment = /(?:^|(?<!^)\.)([\w$][\w$-]*)|\[(\d+)\]|\["([^"]+)"\]/gy;
  const segments: string[] = [];
  while (segment.lastIndex < path.length) {
    const match = segment.exec(path);
    if (!match) throw new PermanentError(`Invalid path "${path}"`);
    segments.push((match[1] ?? match[2] ?? match[3])!);
  }
  if (segments.length === 0) throw new PermanentError('Empty template');
  return segments;
}
