import { describe, expect, it } from 'vitest';
import { envFields, parseEnv } from '../src/index';

const shape = { DATABASE_URL: envFields.DATABASE_URL, PORT: envFields.PORT };

describe('parseEnv', () => {
  it('applies defaults and coerces numbers', () => {
    const url = 'postgresql://u:p@localhost:5432/app';
    expect(parseEnv(shape, { DATABASE_URL: url })).toEqual({ DATABASE_URL: url, PORT: 4000 });
    expect(parseEnv(shape, { DATABASE_URL: url, PORT: '8080' }).PORT).toBe(8080);
  });

  it('names every bad variable without leaking its value', () => {
    const run = () => parseEnv(shape, { DATABASE_URL: 'mysql://u:hunter2@host/db', PORT: 'abc' });
    expect(run).toThrow('DATABASE_URL, PORT');
    expect(run).not.toThrow(/hunter2/);
  });
});
