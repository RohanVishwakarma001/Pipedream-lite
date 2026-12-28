import { PermanentError } from './errors';

type Filter = (value: unknown, arg: string | undefined) => unknown;

const IST_OFFSET_MS = 5.5 * 60 * 60_000; // no daylight saving
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const INR = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 });

const isMissing = (v: unknown) => v === undefined || v === null;

/** Wraps a filter so a missing value passes through, letting a later `default` handle it. */
const skipMissing = (fn: Filter): Filter => (value, arg) => (isMissing(value) ? value : fn(value, arg));

function toNumber(value: unknown, filter: string): number {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) throw new PermanentError(`${filter}: "${String(value)}" is not a number`);
  return n;
}

function toDate(value: unknown): Date {
  let date: Date | undefined;
  if (typeof value === 'number' || (typeof value === 'string' && /^\d{10,13}$/.test(value))) {
    const n = Number(value);
    date = new Date(n < 1e11 ? n * 1000 : n); // Razorpay sends seconds, others milliseconds
  } else if (typeof value === 'string') {
    // Without an offset JavaScript would use the server's time zone. WooCommerce sends such dates; read them as IST.
    const local = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?))?$/.exec(value.trim());
    date = new Date(local ? `${local[1]}T${local[2] ?? '00:00'}+05:30` : value);
  }
  if (!date || Number.isNaN(date.getTime())) throw new PermanentError(`date_ist: "${String(value)}" is not a date`);
  return date;
}

function formatIst(date: Date, format: string): string {
  const d = new Date(date.getTime() + IST_OFFSET_MS); // read with UTC getters
  const pad = (n: number) => String(n).padStart(2, '0');
  const month = MONTHS[d.getUTCMonth()]!;
  const day = DAYS[d.getUTCDay()]!;
  const parts: Record<string, string> = {
    yyyy: String(d.getUTCFullYear()), yy: pad(d.getUTCFullYear() % 100),
    MMMM: month, MMM: month.slice(0, 3), MM: pad(d.getUTCMonth() + 1),
    EEEE: day, EEE: day.slice(0, 3),
    dd: pad(d.getUTCDate()), d: String(d.getUTCDate()),
    HH: pad(d.getUTCHours()), hh: pad(d.getUTCHours() % 12 || 12), h: String(d.getUTCHours() % 12 || 12),
    mm: pad(d.getUTCMinutes()), ss: pad(d.getUTCSeconds()), a: d.getUTCHours() < 12 ? 'AM' : 'PM',
  };
  // Whole letter runs only, so words such as "at" are left alone.
  return format.replace(/[A-Za-z]+/g, (word) => (Object.hasOwn(parts, word) ? parts[word]! : word));
}

const FILTERS: Record<string, Filter> = {
  default: (value, arg = '') => (isMissing(value) || value === '' ? arg : value),

  /** Any common way of writing an Indian mobile number → 919876543210 */
  phone_in: skipMissing((value) => {
    const match = /^(?:\+91|0091|91|0)?([6-9]\d{9})$/.exec(String(value).replace(/[\s().-]/g, ''));
    if (!match) throw new PermanentError('phone_in: not a valid Indian mobile number');
    return `91${match[1]}`;
  }),

  paise_to_rupees: skipMissing((value) => toNumber(value, 'paise_to_rupees') / 100),

  /** Rupees → ₹1,23,456.00 */
  inr: skipMissing((value) => INR.format(toNumber(value, 'inr'))),

  date_ist: skipMissing((value, arg = 'dd MMM yyyy') => formatIst(toDate(value), arg)),
};

export const filterNames: readonly string[] = Object.keys(FILTERS);

export function applyFilter(name: string, arg: string | undefined, value: unknown): unknown {
  if (!Object.hasOwn(FILTERS, name)) throw new PermanentError(`Unknown filter "${name}"`);
  return FILTERS[name]!(value, arg);
}
