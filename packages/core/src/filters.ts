import { parsePhoneNumberFromString, isSupportedCountry } from 'libphonenumber-js/max';
import { PermanentError } from './errors';

type Filter = (value: unknown, ...args: string[]) => unknown;

const isMissing = (v: unknown) => v === undefined || v === null;

/** Wraps a filter so a missing value passes through, letting a later `default` handle it. */
const skipMissing = (fn: Filter): Filter => (value, ...args) => (isMissing(value) ? value : fn(value, ...args));

function toNumber(value: unknown, filter: string): number {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) throw new PermanentError(`${filter}: "${String(value)}" is not a number`);
  return n;
}

// ── Money ──────────────────────────────────────────────────────────
const CURRENCIES = new Set(Intl.supportedValuesOf('currency'));

/** Payment services write codes in either case: Stripe sends "usd", Razorpay "INR". */
function toCurrency(code: string | undefined, filter: string): string {
  const currency = code?.trim().toUpperCase() ?? '';
  if (!CURRENCIES.has(currency)) {
    throw new PermanentError(`${filter}: "${code ?? ''}" is not a currency code. Use one such as "USD" or "EUR"`);
  }
  return currency;
}

/** Intl quietly falls back to the server's own language for one it doesn't know, so check first. */
function toLocale(locale: string, filter: string): string {
  try {
    if (Intl.NumberFormat.supportedLocalesOf(locale).length > 0) return locale;
  } catch { /* badly formed: report it below */ }
  throw new PermanentError(`${filter}: "${locale}" is not a known language. Use one such as "en" or "pt-BR"`);
}

const formatMoney = (value: unknown, currency: string, locale: string, filter: string) =>
  new Intl.NumberFormat(locale, { style: 'currency', currency }).format(toNumber(value, filter));

/** 1999 → 19.99 for USD, 1999 for JPY, 1.999 for KWD. */
function fromMinor(value: unknown, unit: string | undefined): number {
  const decimals = /^[0-4]$/.test(unit ?? '')
    ? Number(unit)
    : new Intl.NumberFormat('en', { style: 'currency', currency: toCurrency(unit, 'from_minor') })
      .resolvedOptions().maximumFractionDigits ?? 2;
  return toNumber(value, 'from_minor') / 10 ** decimals;
}

// ── Phone numbers ──────────────────────────────────────────────────
function toPhone(value: unknown, country: string | undefined): string {
  const code = country?.trim().toUpperCase();
  if (code !== undefined && !isSupportedCountry(code)) {
    throw new PermanentError(`phone: "${country}" is not a country code. Use one such as "US" or "GB"`);
  }
  const text = String(value).trim().replace(/^00/, '+');
  const phone = parsePhoneNumberFromString(text, code);
  if (!phone?.isValid()) {
    throw new PermanentError(code || text.startsWith('+')
      ? 'phone: not a valid phone number'
      : 'phone: the number has no country code. Add the country, for example phone:"US"');
  }
  return phone.number.slice(1); // without the "+"
}

// ── Dates ──────────────────────────────────────────────────────────
/** A time zone's offset from UTC at one moment, daylight saving included. */
function offsetMs(ms: number, timeZone: string, filter: string): number {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
    }).formatToParts(ms);
  } catch {
    throw new PermanentError(`${filter}: "${timeZone}" is not a time zone. Use one such as "Europe/London"`);
  }
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const local = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return local - Math.floor(ms / 1000) * 1000;
}

function toMs(value: unknown, timeZone: string, filter: string): number {
  let ms = NaN;
  if (typeof value === 'number' || (typeof value === 'string' && /^\d{10,13}$/.test(value))) {
    const n = Number(value);
    ms = n < 1e11 ? n * 1000 : n; // Stripe and Razorpay send seconds, others milliseconds
  } else if (typeof value === 'string') {
    // Without an offset JavaScript would use the server's time zone. WooCommerce sends such dates; read them in the given zone.
    const local = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?))?$/.exec(value.trim());
    ms = new Date(local ? `${local[1]}T${local[2] ?? '00:00'}Z` : value).getTime();
    if (local && !Number.isNaN(ms)) {
      // The offset depends on the answer, so guess once and correct it. This matters only near a clock change.
      const guess = ms - offsetMs(ms, timeZone, filter);
      ms -= offsetMs(guess, timeZone, filter);
    }
  }
  if (Number.isNaN(new Date(ms).getTime())) throw new PermanentError(`${filter}: "${String(value)}" is not a date`);
  return ms;
}

function formatDate(value: unknown, format: string, timeZone: string, locale: string, filter: string): string {
  const ms = toMs(value, timeZone, filter);
  const d = new Date(ms + offsetMs(ms, timeZone, filter)); // read with UTC getters
  const pad = (n: number) => String(n).padStart(2, '0');
  const words: string[] = format.match(/[A-Za-z]+/g) ?? [];
  // Some languages spell a month differently next to a day, such as Polish "grudnia" and "grudzień".
  const day = words.includes('d') || words.includes('dd') ? { day: 'numeric' as const } : {};
  const name = (type: 'month' | 'weekday', width: 'long' | 'short') =>
    new Intl.DateTimeFormat(locale, { timeZone: 'UTC', ...(type === 'month' ? day : {}), [type]: width })
      .formatToParts(d).find((p) => p.type === type)?.value ?? '';
  const parts: Record<string, () => string> = {
    yyyy: () => String(d.getUTCFullYear()), yy: () => pad(d.getUTCFullYear() % 100),
    MMMM: () => name('month', 'long'), MMM: () => name('month', 'short'), MM: () => pad(d.getUTCMonth() + 1),
    EEEE: () => name('weekday', 'long'), EEE: () => name('weekday', 'short'),
    dd: () => pad(d.getUTCDate()), d: () => String(d.getUTCDate()),
    HH: () => pad(d.getUTCHours()), hh: () => pad(d.getUTCHours() % 12 || 12), h: () => String(d.getUTCHours() % 12 || 12),
    mm: () => pad(d.getUTCMinutes()), ss: () => pad(d.getUTCSeconds()), a: () => (d.getUTCHours() < 12 ? 'AM' : 'PM'),
  };
  // Whole letter runs only, so words such as "at" are left alone.
  return format.replace(/[A-Za-z]+/g, (word) => (Object.hasOwn(parts, word) ? parts[word]!() : word));
}

const FILTERS: Record<string, Filter> = {
  default: (value, fallback = '') => (isMissing(value) || value === '' ? fallback : value),

  /** Any phone number → digits with the country code. The country is needed only for numbers written without one. */
  phone: skipMissing((value, country) => toPhone(value, country)),

  /** Payment services count in the smallest unit. Takes a currency, or a number of decimals for the odd exception. */
  from_minor: skipMissing((value, unit) => fromMinor(value, unit)),

  /** 1234.5 with "USD" → $1,234.50. A second argument sets the language: "EUR":"de" → 1.234,50 € */
  money: skipMissing((value, currency, locale = 'en') =>
    formatMoney(value, toCurrency(currency, 'money'), toLocale(locale, 'money'), 'money')),

  /** date:"d MMM yyyy, HH:mm":"America/New_York":"es". The zone is UTC and the language English unless given. */
  date: skipMissing((value, format = 'd MMM yyyy', timeZone = 'UTC', locale = 'en') =>
    formatDate(value, format, timeZone, toLocale(locale, 'date'), 'date')),

  // Shortcuts for India, from before the general filters above. Workflows may use them, so they stay.
  phone_in: skipMissing((value) => {
    const match = /^(?:\+91|0091|91|0)?([6-9]\d{9})$/.exec(String(value).replace(/[\s().-]/g, ''));
    if (!match) throw new PermanentError('phone_in: not a valid Indian mobile number');
    return `91${match[1]}`;
  }),
  paise_to_rupees: skipMissing((value) => toNumber(value, 'paise_to_rupees') / 100),
  inr: skipMissing((value) => formatMoney(value, 'INR', 'en-IN', 'inr')),
  date_ist: skipMissing((value, format = 'dd MMM yyyy') => formatDate(value, format, 'Asia/Kolkata', 'en', 'date_ist')),
};

export const filterNames: readonly string[] = Object.keys(FILTERS);

export function applyFilter(name: string, args: string[], value: unknown): unknown {
  if (!Object.hasOwn(FILTERS, name)) throw new PermanentError(`Unknown filter "${name}"`);
  return FILTERS[name]!(value, ...args);
}
