/**
 * Makes a value safe to store as Postgres jsonb, which rejects NUL characters and broken surrogate pairs.
 * Both can arrive in real payloads and would otherwise make an event impossible to save.
 */
export function toJsonbValue(value: unknown): unknown {
  const json = JSON.stringify(value);
  return json === undefined ? null : clean(JSON.parse(json));
}

const cleanText = (s: string) => s.replaceAll('\0', '').toWellFormed();

function clean(value: unknown): unknown {
  if (typeof value === 'string') return cleanText(value);
  if (Array.isArray(value)) return value.map(clean);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [cleanText(k), clean(v)]));
  }
  return value;
}
