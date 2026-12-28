import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { connectionAad, createSecretBox, parseKeyRing } from '../src/index';

const k1 = `k1:${randomBytes(32).toString('base64')}`;
const k2 = `k2:${randomBytes(32).toString('base64')}`;
const box = createSecretBox(parseKeyRing(k1, 'k1'));
const aad = connectionAad('ws-a', 'conn-1');

describe('secret box', () => {
  it.each(['', 'token', 'नमस्ते ₹1,23,456', 'x'.repeat(100_000)])('round-trips', (plain) => {
    expect(box.decrypt(box.encrypt(plain, aad), aad)).toBe(plain);
  });

  it('never produces the same ciphertext twice', () => {
    expect(box.encrypt('token', aad)).not.toBe(box.encrypt('token', aad));
  });

  it('rejects a token moved to another workspace or connection', () => {
    const token = box.encrypt('token', aad);
    expect(() => box.decrypt(token, connectionAad('ws-b', 'conn-1'))).toThrow();
    expect(() => box.decrypt(token, connectionAad('ws-a', 'conn-2'))).toThrow();
  });

  it.each([1, 2, 3])('rejects tampering with part %i', (index) => {
    const parts = box.encrypt('a longer secret', aad).split('.');
    const bytes = Buffer.from(parts[index]!, 'base64url');
    bytes[0]! ^= 1;
    parts[index] = bytes.toString('base64url');
    expect(() => box.decrypt(parts.join('.'), aad)).toThrow();
  });

  it('rejects a truncated auth tag', () => {
    const parts = box.encrypt('token', aad).split('.');
    parts[2] = Buffer.from(parts[2]!, 'base64url').subarray(0, 4).toString('base64url');
    expect(() => box.decrypt(parts.join('.'), aad)).toThrow();
  });

  it('rejects unknown keys and malformed tokens', () => {
    const token = box.encrypt('token', aad);
    expect(() => box.decrypt(token.replace(/^k1/, 'k9'), aad)).toThrow('Unknown encryption key');
    expect(() => box.decrypt('nonsense', aad)).toThrow('Malformed');
  });

  it('reads old tokens after rotation and flags them', () => {
    const old = box.encrypt('token', aad);
    const rotated = createSecretBox(parseKeyRing(`${k1},${k2}`, 'k2'));
    expect(rotated.decrypt(old, aad)).toBe('token');
    expect(rotated.needsRotation(old)).toBe(true);
    expect(rotated.needsRotation(rotated.encrypt('token', aad))).toBe(false);
  });
});

describe('parseKeyRing', () => {
  it.each([
    ['', 'k1'],
    ['k1:short', 'k1'],
    [`k1:${randomBytes(16).toString('base64')}`, 'k1'],
    [`${k1},${k1}`, 'k1'],
    [k1, 'k2'],
  ])('rejects a bad key ring', (spec, current) => {
    expect(() => parseKeyRing(spec, current)).toThrow();
  });
});
