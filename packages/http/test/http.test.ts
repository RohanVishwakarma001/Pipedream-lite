import { createServer, type IncomingMessage, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { AmbiguousError, PermanentError, RetryableError } from '@app/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createSafeFetch, isPublicAddress } from '../src/index';

let seen: { method: string; url: string; headers: IncomingMessage['headers']; body: string }[] = [];
const routes: Record<string, RequestListener> = {
  '/ok': (_q, r) => r.setHeader('content-type', 'application/json').end('{"ok":true}'),
  '/empty': (_q, r) => r.writeHead(204).end(),
  '/to-ok': (_q, r) => r.writeHead(302, { location: '/ok' }).end(),
  '/keep': (_q, r) => r.writeHead(307, { location: '/ok' }).end(),
  '/away': (_q, r) => r.writeHead(307, { location: `http://other.test:${port}/ok` }).end(),
  '/to-metadata': (_q, r) => r.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data' }).end(),
  '/to-internal': (_q, r) => r.writeHead(302, { location: `http://internal.test:${port}/ok` }).end(),
  '/to-dead': (_q, r) => r.writeHead(307, { location: `http://dead.test:${closedPort}/` }).end(),
  '/loop': (_q, r) => r.writeHead(302, { location: '/loop' }).end(),
  '/bomb': (_q, r) => r.writeHead(200, { 'content-encoding': 'gzip' }).end(gzipSync(Buffer.alloc(3_000_000))),
  '/drop': (q) => { q.socket.destroy(); },
  '/hang': () => {},
};
const server: Server = createServer(async (q, r) => {
  let body = '';
  for await (const c of q) body += c;
  seen.push({ method: q.method!, url: q.url!, headers: q.headers, body });
  routes[q.url!]!(q, r);
});
let port: number;
let closedPort: number;
beforeAll(async () => {
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  ({ port } = server.address() as AddressInfo);
  const temporary = createServer();
  await new Promise<void>((done) => temporary.listen(0, '127.0.0.1', done));
  closedPort = (temporary.address() as AddressInfo).port;
  await new Promise((done) => temporary.close(done));
});
afterAll(() => { server.closeAllConnections(); server.close(); });
beforeEach(() => { seen = []; });

// Hosts resolve to 127.0.0.1, which the test treats as public. internal.test resolves to a private address.
const testFetch = createSafeFetch({
  isAllowed: (a) => a === '127.0.0.1',
  resolve: (host, done) => (host === 'gone.test'
    ? done(Object.assign(new Error('x'), { code: 'ENOTFOUND' }), [])
    : done(null, [{ address: host === 'internal.test' ? '10.0.0.5' : '127.0.0.1', family: 4 }])),
  maxResponseBytes: 1024 * 1024,
});
const get = (path: string, init?: RequestInit) => testFetch(`http://site.test:${port}${path}`, init);
const error = (promise: Promise<unknown>) => promise.then(() => { throw new Error('should have failed'); }, (e: unknown) => e);

describe('isPublicAddress', () => {
  it.each(['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111'])('allows %s', (a) => expect(isPublicAddress(a)).toBe(true));
  it.each([
    '127.0.0.1', '127.9.9.9', '0.0.0.0', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1',
    '224.0.0.1', '255.255.255.255', '192.0.2.1', '::', '::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', 'fe80::1', 'fc00::1',
    'fd00:ec2::254', 'ff02::1', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', 'not-an-ip',
  ])('blocks %s', (a) => expect(isPublicAddress(a)).toBe(false));
});

describe('blocking internal targets', () => {
  const real = createSafeFetch();
  it.each([
    'http://127.0.0.1/', 'http://localhost/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://169.254.169.254/latest/',
    'http://2130706433/', 'http://0x7f.1/', 'http://0177.0.0.1/', 'http://127.1/', 'http://0/', 'http://10.0.0.1/',
  ])('refuses %s', async (url) => {
    expect(await error(real(url))).toEqual(expect.objectContaining({ kind: 'permanent', message: expect.stringContaining('internal') }));
  });

  it.each(['file:///etc/passwd', 'ftp://a.test/', 'nonsense', 'http://user:pass@site.test/'])('refuses %s', async (url) => {
    expect(await error(testFetch(url))).toBeInstanceOf(PermanentError);
  });

  it('refuses a public name that resolves to a private address, directly or by redirect', async () => {
    expect(await error(testFetch(`http://internal.test:${port}/ok`))).toBeInstanceOf(PermanentError);
    expect(await error(get('/to-internal'))).toBeInstanceOf(PermanentError);
    expect(await error(get('/to-metadata'))).toBeInstanceOf(PermanentError);
    expect(seen.map((s) => s.url)).toEqual(['/to-internal', '/to-metadata']);
  });

  it('refuses a name if any of its addresses is private', async () => {
    const mixed = createSafeFetch({ resolve: (_h, done) => done(null, [{ address: '8.8.8.8', family: 4 }, { address: '127.0.0.1', family: 4 }]) });
    expect(await error(mixed('http://mixed.test/'))).toBeInstanceOf(PermanentError);
  });
});

describe('requests', () => {
  it('returns normal and empty responses', async () => {
    const ok = await get('/ok');
    expect([ok.status, await ok.json()]).toEqual([200, { ok: true }]);
    expect((await get('/empty')).status).toBe(204);
  });

  it('follows redirects the way browsers do', async () => {
    const init = { method: 'POST', body: 'hi', headers: { authorization: 'secret', 'content-type': 'text/plain' } };
    await get('/to-ok', init);
    await get('/keep', init);
    expect(seen.map((s) => [s.method, s.url, s.body, s.headers.authorization])).toEqual([
      ['POST', '/to-ok', 'hi', 'secret'], ['GET', '/ok', '', 'secret'],
      ['POST', '/keep', 'hi', 'secret'], ['POST', '/ok', 'hi', 'secret'],
    ]);
  });

  it('never carries secrets to another site', async () => {
    await get('/away', { headers: { authorization: 'a', 'x-api-key': 'b', cookie: 'c', accept: 'text/plain' } });
    expect(seen[1]!.headers).toMatchObject({ host: `other.test:${port}`, accept: 'text/plain' });
    expect(seen[1]!.headers).not.toHaveProperty('authorization');
    expect(seen[1]!.headers).not.toHaveProperty('x-api-key');
    expect(seen[1]!.headers).not.toHaveProperty('cookie');
  });

  it('limits redirects and decompressed size', async () => {
    expect(await error(get('/loop'))).toBeInstanceOf(PermanentError);
    expect(seen).toHaveLength(4);
    expect(await error(get('/bomb'))).toEqual(expect.objectContaining({ kind: 'permanent', message: expect.stringContaining('1 MB') }));
  });

  it('says whether the request could have been received', async () => {
    expect(await error(testFetch(`http://dead.test:${closedPort}/`))).toBeInstanceOf(RetryableError);
    expect(await error(testFetch('http://site.test:25/'))).toBeInstanceOf(PermanentError); // refused by the client
    expect(await error(testFetch('http://gone.test/'))).toBeInstanceOf(RetryableError);
    expect(await error(get('/drop'))).toBeInstanceOf(AmbiguousError);
    expect(await error(get('/to-dead'))).toBeInstanceOf(AmbiguousError); // the first server saw it
    expect(await error(get('/hang', { signal: AbortSignal.timeout(100) }))).toBeInstanceOf(AmbiguousError);
  });
});
