import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startTestDatabase } from './support';

// These tests are about who may do what, so runs are queued into nothing.
const queued = vi.hoisted(() => [] as unknown[]);
vi.mock('bullmq', () => ({
  Queue: class {
    on() {}
    async add(_name: string, job: unknown) {
      queued.push(job);
    }
  },
  Worker: class {},
}));
vi.mock('ioredis', async () => ({ default: (await import('./fakeRedis')).default }));

const ORIGIN = 'http://localhost:3000';
let base: string;
let server: http.Server;
let stopDatabase: () => Promise<void>;
let prisma: typeof import('../src/lib/prisma').prisma;
let socketModule: typeof import('../src/lib/socket');

beforeAll(async () => {
  stopDatabase = await startTestDatabase();
  ({ prisma } = await import('../src/lib/prisma'));
  socketModule = await import('../src/lib/socket');
  const { createApp } = await import('../src/app');
  server = http.createServer(createApp());
  socketModule.initSocket(server, ORIGIN);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 60_000);

afterAll(async () => {
  socketModule?.getIO().close();
  await prisma?.$disconnect();
  await stopDatabase?.();
}, 30_000);

function call(path: string, init: { method?: string; body?: unknown; cookie?: string; origin?: string } = {}) {
  return fetch(base + path, {
    method: init.method ?? (init.body ? 'POST' : 'GET'),
    headers: {
      origin: init.origin ?? ORIGIN,
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.cookie ? { cookie: init.cookie } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
}

const cookieOf = (res: Response) =>
  res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');

const PASSWORD = 'correct horse battery';

async function signUp(email: string) {
  const res = await call('/api/auth/sign-up/email', { body: { name: 'Test', email, password: PASSWORD } });
  expect(res.status).toBe(200);
  return cookieOf(res);
}

const graph = {
  nodes: [{ id: 'n1', type: 'webhook_trigger', name: 'Hook', config: {}, position: { x: 0, y: 0 } }],
  edges: [],
};

async function createPipeline(cookie: string, name = 'Orders') {
  const res = await call('/api/pipelines', { body: { name, ...graph }, cookie });
  expect(res.status).toBe(201);
  return res.json() as Promise<{ id: string; webhookKey: string; versions: Array<{ id: string }> }>;
}

describe('accounts', () => {
  it('signs up, recognises the session, logs out, and logs back in', async () => {
    const cookie = await signUp('Asha@Example.com');
    const me = await (await call('/api/auth/get-session', { cookie })).json();
    expect(me.user.email).toBe('asha@example.com');

    expect((await call('/api/auth/sign-out', { method: 'POST', cookie, body: {} })).status).toBe(200);
    expect((await call('/api/pipelines', { cookie })).status).toBe(401);

    const login = await call('/api/auth/sign-in/email', { body: { email: 'asha@example.com', password: PASSWORD } });
    expect(login.status).toBe(200);
    expect((await call('/api/pipelines', { cookie: cookieOf(login) })).status).toBe(200);
  });

  it('keeps the session cookie away from scripts and other sites', async () => {
    const res = await call('/api/auth/sign-in/email', { body: { email: 'asha@example.com', password: PASSWORD } });
    const session = res.headers.getSetCookie().find((c) => c.includes('session_token'));
    expect(session).toMatch(/HttpOnly/i);
    expect(session).toMatch(/SameSite=Lax/i);
  });

  it('stores a hash, never the password', async () => {
    const account = await prisma.account.findFirstOrThrow({ where: { user: { email: 'asha@example.com' } } });
    expect(account.password).toBeTruthy();
    expect(account.password).not.toContain(PASSWORD);
    expect(account.password).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  });

  it('accepts a password hashed before Argon2id, and upgrades it at login', async () => {
    await signUp('old@example.com');
    const where = { user: { email: 'old@example.com' } };
    const { hashPassword: scrypt } = await import('better-auth/crypto');
    await prisma.account.updateMany({ where, data: { password: await scrypt(PASSWORD) } });
    const login = (password: string) =>
      call('/api/auth/sign-in/email', { body: { email: 'old@example.com', password } }).then((r) => r.status);
    const stored = async () => (await prisma.account.findFirstOrThrow({ where })).password;

    expect(await login('not the password')).toBe(401);
    expect(await stored()).not.toContain('argon2id');
    expect(await login(PASSWORD)).toBe(200);
    expect(await stored()).toContain('$argon2id$');
    expect(await login(PASSWORD)).toBe(200);
    expect(await login('not the password')).toBe(401);
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const wrong = await call('/api/auth/sign-in/email', { body: { email: 'asha@example.com', password: 'not the password' } });
    const unknown = await call('/api/auth/sign-in/email', { body: { email: 'nobody@example.com', password: PASSWORD } });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(await unknown.json()).toEqual(await wrong.json());
  });

  it('locks one account after ten wrong passwords, and no other', async () => {
    await signUp('target@example.com');
    const attempt = (email: string, password: string) =>
      call('/api/auth/sign-in/email', { body: { email, password } }).then((r) => r.status);

    // A successful login clears the count.
    for (let i = 0; i < 9; i++) expect(await attempt('target@example.com', 'wrong password')).toBe(401);
    expect(await attempt('target@example.com', PASSWORD)).toBe(200);

    for (let i = 0; i < 10; i++) expect(await attempt('Target@example.com', 'wrong password')).toBe(401);
    expect(await attempt('target@example.com', PASSWORD)).toBe(429);
    expect(await attempt('asha@example.com', PASSWORD)).toBe(200);
    // About 20 deliberately slow password checks: over 5 seconds on a busy CI machine.
  }, 30_000);

  it('works out the visitor from the proxy chain, ignoring a header they sent themselves', async () => {
    const { setClientIp } = await import('../src/lib/loginLimits');
    const ip = (headers: Record<string, string>) => {
      const req = { headers, socket: { remoteAddress: '10.0.0.9' } } as any;
      setClientIp(req, {} as any, () => {});
      return req.headers['x-client-ip'];
    };
    expect(ip({ 'x-forwarded-for': '203.0.113.7, 76.76.21.9, 10.1.2.3' })).toBe('203.0.113.7');
    expect(ip({ 'x-forwarded-for': 'nonsense', 'x-client-ip': '1.1.1.1' })).toBe('10.0.0.9');
  });

  it('refuses a short password, a taken email, and another website', async () => {
    const body = { name: 'Test', email: 'new@example.com', password: PASSWORD };
    expect((await call('/api/auth/sign-up/email', { body: { ...body, password: 'short' } })).status).toBe(400);
    expect((await call('/api/auth/sign-up/email', { body: { ...body, email: 'asha@example.com' } })).status).toBe(422);
    const cookie = await signUp('origin@example.com');
    const foreign = await call('/api/auth/sign-out', { body: {}, cookie, origin: 'https://evil.example' });
    expect(foreign.status).toBe(403);
  });
});

describe('ownership', () => {
  let asha: string;
  let bilal: string;
  let pipeline: Awaited<ReturnType<typeof createPipeline>>;
  let runId: string;

  beforeAll(async () => {
    asha = await signUp('owner@example.com');
    bilal = await signUp('other@example.com');
    pipeline = await createPipeline(asha);
    runId = (await (await call(`/api/pipelines/${pipeline.id}/test`, { body: { payload: {} }, cookie: asha })).json()).runId;
  });

  // Every route under /api/pipelines/:id. Add new ones here.
  const routes = (): Array<[string, string, unknown?]> => [
    ['GET', ''],
    ['PUT', '', { name: 'Taken over', ...graph }],
    ['POST', '/deploy'],
    ['POST', `/rollback/${pipeline.versions[0].id}`],
    ['GET', '/versions'],
    ['GET', '/runs'],
    ['GET', `/runs/${runId}`],
    ['POST', '/test', { payload: {} }],
    ['POST', '/export'],
    ['GET', '/stats'],
    ['DELETE', ''],
  ];

  it('turns away visitors on every route', async () => {
    expect((await call('/api/pipelines')).status).toBe(401);
    expect((await call('/api/pipelines', { body: { name: 'x', ...graph } })).status).toBe(401);
    expect((await call('/api/socket-ticket')).status).toBe(401);
    for (const [method, path, body] of routes()) {
      const res = await call(`/api/pipelines/${pipeline.id}${path}`, { method, body });
      expect(res.status, `${method} ${path}`).toBe(401);
    }
  });

  it("hides one user's pipeline from another on every route", async () => {
    const before = queued.length;
    for (const [method, path, body] of routes()) {
      const res = await call(`/api/pipelines/${pipeline.id}${path}`, { method, body, cookie: bilal });
      expect(res.status, `${method} ${path}`).toBe(404);
    }
    expect(await (await call('/api/pipelines', { cookie: bilal })).json()).toEqual([]);
    expect(queued.length).toBe(before);
    const row = await prisma.pipeline.findUniqueOrThrow({ where: { id: pipeline.id } });
    expect(row).toMatchObject({ name: 'Orders', isDeployed: false });
  });

  it('lets the owner use every route', async () => {
    for (const [method, path, body] of routes().slice(0, -1)) {
      const res = await call(`/api/pipelines/${pipeline.id}${path}`, { method, body, cookie: asha });
      expect(res.status, `${method} ${path}`).toBe(200);
    }
  });

  it('saves back a pipeline that has no description', async () => {
    const { id } = await createPipeline(asha, 'No description');
    const loaded = await (await call(`/api/pipelines/${id}`, { cookie: asha })).json();
    expect(loaded.description).toBeNull();
    const body = { name: loaded.name, description: loaded.description, ...graph };
    expect((await call(`/api/pipelines/${id}`, { method: 'PUT', body, cookie: asha })).status).toBe(200);
  });

  it('shows pipelines from before accounts existed to nobody, but keeps their webhooks working', async () => {
    const old = await prisma.pipeline.create({
      data: { name: 'Legacy', isDeployed: true, versions: { create: { version: 1, isActive: true, ...graph } } },
    });
    expect((await call(`/api/pipelines/${old.id}`, { cookie: asha })).status).toBe(404);
    expect((await call(`/webhook/${old.webhookKey}`, { body: { order: 1 } })).status).toBe(200);
  });

  describe('live updates', () => {
    const open: Socket[] = [];
    afterAll(() => open.forEach((s) => s.disconnect()));

    const socket = (ticket?: string) =>
      new Promise<Socket>((resolve, reject) => {
        const s = connect(base, { auth: { ticket }, transports: ['websocket'], reconnection: false, forceNew: true });
        open.push(s);
        s.on('connect', () => resolve(s));
        s.on('connect_error', reject);
      });
    const ticketFor = async (cookie: string) =>
      (await (await call('/api/socket-ticket', { cookie })).json()).ticket as string;

    it('refuses a missing, forged or expired ticket', async () => {
      const { issueTicket, readTicket } = await import('../src/lib/ticket');
      const good = issueTicket('someone');
      expect(readTicket(good)).toBe('someone');
      expect(readTicket(good, Date.now() + 61_000)).toBeNull();
      const [, expires, signature] = good.split('.');
      const forged = `${Buffer.from('victim').toString('base64url')}.${expires}.${signature}`;
      expect(readTicket(forged)).toBeNull();
      await expect(socket()).rejects.toThrow('unauthorized');
      await expect(socket(forged)).rejects.toThrow('unauthorized');
    });

    it('sends run events to the owner only', async () => {
      const [mine, theirs] = await Promise.all([socket(await ticketFor(asha)), socket(await ticketFor(bilal))]);
      const seen: string[] = [];
      for (const [who, s] of [['owner', mine], ['other', theirs]] as const) {
        s.on('node:status', () => seen.push(`${who} node`));
        s.on('run:status', () => seen.push(`${who} run`));
        s.emit('subscribe:pipeline', pipeline.id);
        s.emit('subscribe:run', runId);
      }
      await vi.waitFor(() => {
        const rooms = socketModule.getIO().sockets.adapter.rooms;
        expect(rooms.has(`run:${runId}`) && rooms.has(`pipeline:${pipeline.id}`)).toBe(true);
      });
      await new Promise((r) => setTimeout(r, 200)); // time for the other user's lookups to finish too
      socketModule.emitNodeStatus(runId, 'n1', 'RUNNING');
      socketModule.emitRunStatus(pipeline.id, runId, 'SUCCESS');
      await vi.waitFor(() => expect(seen).toHaveLength(2));
      expect(seen.sort()).toEqual(['owner node', 'owner run']);
    });
  });
});
