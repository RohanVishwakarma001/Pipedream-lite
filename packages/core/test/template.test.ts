import { describe, expect, it } from 'vitest';
import { parsePath, resolveTemplates, toJsonbValue } from '../src/index';

const scope = {
  steps: {
    trigger: {
      payload: {
        email: 'asha@example.com', name: 'Asha "AJ" Rao\\', amount: 12345600, nothing: null, empty: '',
        items: [{ sku: 'A1' }, { sku: 'B2' }], 'First Name': 'Asha', phone: '+91 98765-43210', at: 1767225600,
      },
    },
  },
};
const t = (template: unknown) => resolveTemplates(template, scope);
const p = 'steps.trigger.payload';

describe('resolveTemplates', () => {
  it('fills text and walks nested config', () => {
    expect(t({ to: `{{${p}.email}}`, list: [`Hi {{ ${p}["First Name"] }}!`], n: 5, b: true }))
      .toEqual({ to: 'asha@example.com', list: ['Hi Asha!'], n: 5, b: true });
  });

  it('keeps the type when the template is the whole value', () => {
    expect(t(`{{${p}.amount}}`)).toBe(12345600);
    expect(t(`{{${p}.items}}`)).toEqual([{ sku: 'A1' }, { sku: 'B2' }]);
    expect(t(`{{${p}.items[1].sku}}`)).toBe('B2');
    expect(t(`{{${p}.nothing}}`)).toBeNull();
  });

  it('cannot be broken or re-templated by customer data', () => {
    expect(t({ body: `Name: {{${p}.name}}`, keep: 1 })).toEqual({ body: 'Name: Asha "AJ" Rao\\', keep: 1 });
    const evil = { steps: { trigger: { a: '{{steps.trigger.secret}}', secret: 's3cret' } } };
    expect(resolveTemplates('{{steps.trigger.a}} x', evil)).toBe('{{steps.trigger.secret}} x');
    expect(resolveTemplates('v: {{steps.trigger.a}}', { steps: { trigger: { a: "$& $' $1" } } })).toBe("v: $& $' $1");
  });

  it('fails loudly on missing values, and on null inside text', () => {
    expect(() => t(`Hi {{${p}.nope}}`)).toThrow(`No value found for {{${p}.nope}}`);
    expect(() => t(`{{${p}.nope.deeper}}`)).toThrow('No value found');
    expect(() => t(`Hi {{${p}.nothing}}`)).toThrow('No value found');
  });

  it('can treat missing values as null when a step asks for it', () => {
    expect(resolveTemplates(`{{${p}.nope}}`, scope, { missing: 'null' })).toBeNull();
    expect(resolveTemplates(`[{{${p}.nope}}]`, scope, { missing: 'null' })).toBe('[]');
  });

  it.each(['constructor', '__proto__', 'payload.toString', 'payload.items.map'])('does not expose inherited %s', (path) => {
    expect(() => t(`{{steps.trigger.${path}}}`)).toThrow('No value found');
  });

  it.each(['a..b', 'a.', 'a[', 'a[x]', 'a b', '1+1', 'a()', '.a'])('rejects the invalid path %s', (path) => {
    expect(() => parsePath(path)).toThrow('Invalid path');
  });
});

describe('filters', () => {
  const one = (value: unknown, filter: string) => resolveTemplates(`{{steps.v | ${filter}}}`, { steps: { v: value } });

  it('default covers missing, null and empty, but keeps 0 and false', () => {
    expect(t(`Hi {{${p}.nope | default:"Customer"}}`)).toBe('Hi Customer');
    expect(t(`{{${p}.empty | default:"a | {b}"}}`)).toBe('a | {b}');
    expect(one(null, 'default:"x"')).toBe('x');
    expect(one(0, 'default:"x"')).toBe(0);
    expect(one(false, 'default:"x"')).toBe(false);
  });

  it.each(['9876543210', '+91 98765 43210', '09876543210', '919876543210', '0091-9876543210', '(+91) 98765-43210', 9876543210])(
    'phone_in normalises %s', (v) => expect(one(v, 'phone_in')).toBe('919876543210'));

  it.each(['12345', '1234567890', '+1 415 555 0100', '98765432101', ''])('phone_in rejects "%s"', (v) => {
    expect(() => one(v, 'phone_in')).toThrow('not a valid Indian mobile');
  });

  it.each([
    ['+1 (415) 555-2671', 'phone', '14155552671'],
    ['0044 20 7946 0958', 'phone', '442079460958'],
    ['(415) 555-2671', 'phone:"US"', '14155552671'],
    ['020 7946 0958', 'phone:"gb"', '442079460958'],
    ['06 698 12345', 'phone:"IT"', '390669812345'], // Italy keeps its leading 0
    ['+91 98765 43210', 'phone:"US"', '919876543210'], // its own country code wins
  ])('phone normalises %s with %s', (v, f, want) => expect(one(v, f)).toBe(want));

  it('phone rejects what it cannot place', () => {
    expect(() => one('020 7946 0958', 'phone')).toThrow('has no country code');
    expect(() => one('12345', 'phone:"US"')).toThrow('not a valid phone number');
    expect(() => one('020 7946 0958', 'phone:"UK"')).toThrow('not a country code');
  });

  it('turns the smallest unit into money, whatever the currency', () => {
    expect(one(1999, 'from_minor:"USD"')).toBe(19.99);
    expect(one(1999, 'from_minor:"jpy"')).toBe(1999); // no decimals
    expect(one(1999, 'from_minor:"KWD"')).toBe(1.999); // three
    expect(one(50000, 'from_minor:"2"')).toBe(500);
    expect(one(123450, 'from_minor:"USD" | money:"USD"')).toBe('$1,234.50');
    expect(one(1235, 'money:"JPY"')).toBe('¥1,235');
    expect(one(1234.5, 'money:"EUR":"de"')).toBe('1.234,50\u00a0€');
    expect(() => one(1, 'money')).toThrow('not a currency code');
    expect(() => one(1, 'money:"XYZ"')).toThrow('not a currency code');
    expect(() => one(1, 'money:"USD":"xx"')).toThrow('not a known language');
    expect(() => one('abc', 'money:"USD"')).toThrow('not a number');
  });

  it('reads a filter argument from the data, so one workflow can take several currencies', () => {
    const order = { steps: { trigger: { total: 5000, currency: 'gbp', 'Time Zone': 'Asia/Tokyo' } } };
    const f = 'steps.trigger.currency';
    expect(resolveTemplates(`{{steps.trigger.total | from_minor:${f} | money:${f}}}`, order)).toBe('£50.00');
    expect(resolveTemplates('{{steps.trigger.total | date:"HH:mm":steps.trigger["Time Zone"]}}', order)).toBe('10:23');
    expect(() => resolveTemplates('{{steps.trigger.total | money:steps.trigger.nope}}', order))
      .toThrow('No value found for {{steps.trigger.nope}}');
    expect(resolveTemplates('{{steps.trigger.total | money:steps.trigger.nope}}', order, { missing: 'null' })).toBeNull();
  });

  it('formats dates in any time zone, with daylight saving', () => {
    const f = 'date:"d MMM yyyy, HH:mm"';
    expect(one(1767225600, f)).toBe('1 Jan 2026, 00:00'); // UTC unless told otherwise
    expect(one(1767225600, `${f}:"America/New_York"`)).toBe('31 Dec 2025, 19:00');
    expect(one('2026-07-01T12:00:00Z', `${f}:"America/New_York"`)).toBe('1 Jul 2026, 08:00');
    // No offset: the text is already local time. Both sides of the US clock change on 8 March 2026.
    expect(one('2026-03-08T01:30:00', `${f}:"America/New_York"`)).toBe('8 Mar 2026, 01:30');
    expect(one('2026-03-08T03:30:00', `${f}:"America/New_York"`)).toBe('8 Mar 2026, 03:30');
    expect(() => one(1767225600, `${f}:"Mars/Base"`)).toThrow('not a time zone');
  });

  it('writes month and day names in the asked language', () => {
    expect(one('2026-12-29', 'date:"EEEE, d MMMM yyyy":"Europe/Madrid":"es"')).toBe('martes, 29 diciembre 2026');
    expect(one('2026-12-29', 'date:"d MMMM":"Europe/Warsaw":"pl"')).toBe('29 grudnia');
    expect(one('2026-12-29', 'date:"MMMM":"Europe/Warsaw":"pl"')).toBe('grudzień');
  });

  it('keeps the older Indian money filters working', () => {
    expect(t(`{{${p}.amount | paise_to_rupees | inr}}`)).toBe('₹1,23,456.00');
    expect(one(49950, 'paise_to_rupees')).toBe(499.5);
    expect(() => one('abc', 'inr')).toThrow('not a number');
  });

  it('formats dates in IST whatever the server time zone', () => {
    const f = 'date_ist:"dd MMM yyyy, hh:mm a"';
    expect(one(1767225600, f)).toBe('01 Jan 2026, 05:30 AM');        // seconds
    expect(one(1767225600000, f)).toBe('01 Jan 2026, 05:30 AM');     // milliseconds
    expect(one('2025-12-31T20:00:00Z', f)).toBe('01 Jan 2026, 01:30 AM');
    expect(one('2026-01-01T00:15:00', f)).toBe('01 Jan 2026, 12:15 AM'); // no offset: IST
    expect(one('2026-01-01', 'date_ist')).toBe('01 Jan 2026');
    expect(one('2026-01-01', 'date_ist:"d MMMM at HH:mm"')).toBe('1 January at 00:00');
    expect(() => one('soon', f)).toThrow('not a date');
  });

  it('lets default follow another filter, and rejects unknown filters', () => {
    expect(t(`{{${p}.nope | phone_in | default:"none"}}`)).toBe('none');
    expect(() => one(1, 'shell')).toThrow('Unknown filter');
    expect(() => one(1, 'constructor')).toThrow('Unknown filter');
    expect(() => one(1, 'default:x')).toThrow('Invalid filter');
  });
});

describe('toJsonbValue', () => {
  it('removes what Postgres rejects and nothing else', () => {
    expect(toJsonbValue({ 'a\0': ['x\0y', '\ud800', 'नमस्ते 🎉', '\\u0000'], u: undefined, n: 1 }))
      .toEqual({ a: ['xy', '\ufffd', 'नमस्ते 🎉', '\\u0000'], n: 1 });
    expect(toJsonbValue(undefined)).toBeNull();
  });
});
