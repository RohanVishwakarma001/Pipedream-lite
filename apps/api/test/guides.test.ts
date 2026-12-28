import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { dependencyNames } from '../src/services/codeGuide/facts';
import { selectFiles } from '../src/services/codeGuide/select';
import { startTestDatabase } from './support';

// Guides are built as soon as they are queued, unless a test holds them back.
const queue = vi.hoisted(() => ({ hold: false, loseAnswer: false, states: {} as Record<string, string> }));
vi.mock('bullmq', () => ({
  Queue: class {
    on() {}
    async add(_name: string, job: any) {
      if (queue.hold) return;
      const { runGuideJob } = await import('../src/workers/guideWorker');
      const running = runGuideJob({ data: job });
      if (queue.loseAnswer) {
        await running;
        throw new Error('Command timed out');
      }
    }
    async getJobState(id: string) {
      return queue.states[id] ?? 'unknown';
    }
  },
  Worker: class {},
}));
// Counting fails, as it does when Redis is down, so these tests also cover the in-process fallback.
vi.mock('../src/lib/redis', async () => {
  const { default: FakeRedis } = await import('./fakeRedis');
  const failFastRedis = new FakeRedis();
  failFastRedis.multi = () => {
    throw new Error('down');
  };
  return { redis: {}, failFastRedis };
});

const ORIGIN = 'http://localhost:3000';
const SHA = 'a'.repeat(40);
let base: string;
let server: http.Server;
let ai: http.Server;
let stopDatabase: () => Promise<void>;
let prisma: typeof import('../src/lib/prisma').prisma;
let parseRepoUrl: typeof import('../src/services/codeGuide/github').parseRepoUrl;

/* ------------------------------------------------------------------ Fake GitHub */

const FILES: Record<string, string> = {
  'README.md': '# Shop\nTakes orders.',
  'package.json': JSON.stringify({ scripts: { dev: 'node src/index.js' }, dependencies: { express: '4', stripe: '1' } }),
  'pnpm-lock.yaml': 'x',
  'src/index.js': "require('./orders')",
  'src/orders.js': 'module.exports = () => {}',
  '.env': 'DATABASE_URL=postgres://real:secret@db/prod',
  '.env.example': 'DATABASE_URL=\nSTRIPE_KEY=sk_test_123',
  'deploy/server.pem': '-----BEGIN PRIVATE KEY-----',
};
let isPrivate = false;
const fetched: string[] = [];
const json = (body: unknown, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });

const realFetch = globalThis.fetch;
const fakeFetch: typeof fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname === '127.0.0.1') return realFetch(input, init);
  if (url.hostname === 'raw.githubusercontent.com') {
    const path = decodeURIComponent(url.pathname.split('/').slice(4).join('/'));
    fetched.push(path);
    return path in FILES ? new Response(FILES[path]) : new Response('', { status: 404 });
  }
  if (url.hostname !== 'api.github.com') throw new Error(`Unexpected request to ${url.hostname}`);
  if (url.pathname.startsWith('/repos/busy/')) {
    return json({}, 403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Date.now() / 1000 + 600) });
  }
  if (!url.pathname.startsWith('/repos/acme/shop')) return json({}, 404);
  const rest = url.pathname.slice('/repos/acme/shop'.length);
  if (rest === '') return json({ private: isPrivate, owner: { login: 'acme' }, name: 'shop', default_branch: 'main', stargazers_count: 42, topics: ['shop'] });
  // The guide has to survive without the extras, so this one always fails.
  if (rest === '/releases/latest') return json({}, 404);
  if (rest.startsWith('/contributors')) return json([{ login: 'asha', contributions: 7 }]);
  if (rest.startsWith('/commits?') || rest === '/commits') {
    return json([{ sha: SHA, author: null, commit: { message: 'Add orders\n\nDetails', author: { name: 'Asha', email: 'asha@private.example' } } }]);
  }
  if (rest.startsWith('/commits/')) return json({ sha: SHA, commit: { committer: { date: '2026-12-01T00:00:00Z' } } });
  if (rest === '/languages') return json({ JavaScript: 90, Shell: 10 });
  return json({ truncated: false, tree: Object.entries(FILES).map(([path, t]) => ({ path, type: 'blob', mode: '100644', size: t.length })) });
};

/* ---------------------------------------------------------------------- Fake AI */

const EXPLANATION = {
  summary: 'A shop.',
  architecture: 'One Express process.',
  flow: [{ title: 'Starts', detail: 'Runs.', files: ['src/index.js', 'src/made-up.js'] }],
  flowchart: {
    nodes: [
      { id: 'a', label: 'Request', kind: 'start', files: ['src/index.js', 'src/made-up.js'] },
      { id: 'b', label: 'Save order', kind: 'data', files: [] },
      { id: 'alone', label: 'Not connected', kind: 'step', files: [] },
    ],
    edges: [{ from: 'a', to: 'b', label: '' }, { from: 'a', to: 'ghost', label: '' }, { from: 'b', to: 'b', label: '' }],
  },
  components: [{ name: 'Orders', role: 'Takes orders.', uses: ['Orders', 'Ghost'], files: ['src/orders.js'] }],
  readingOrder: [{ path: 'src/index.js', why: 'Start here.' }, { path: 'nope.js', why: 'Made up.' }],
  terms: [],
  watchOuts: [],
};
let stopReason = 'end_turn';
let aiStatus = 200;
/** The fake AI answers only once this resolves. */
let aiHold: Promise<void> = Promise.resolve();
const prompts: any[] = [];

function startFakeAi() {
  ai = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', async () => {
      await aiHold;
      prompts.push(JSON.parse(body));
      if (aiStatus !== 200) {
        res.writeHead(aiStatus, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'bad key' } }));
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const send = (data: { type: string } & Record<string, unknown>) =>
        res.write(`event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`);
      send({ type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-6', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
      send({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
      send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: JSON.stringify(EXPLANATION) } });
      send({ type: 'content_block_stop', index: 0 });
      send({ type: 'message_delta', delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 9 } });
      send({ type: 'message_stop' });
      res.end();
    });
  });
  return new Promise<string>((r) => ai.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${(ai.address() as AddressInfo).port}`)));
}

/* ----------------------------------------------------------------------- Set-up */

beforeAll(async () => {
  stopDatabase = await startTestDatabase();
  process.env.ANTHROPIC_API_KEY = 'test-key';
  process.env.ANTHROPIC_BASE_URL = await startFakeAi();
  process.env.GUIDES_PER_DAY = '3';
  vi.stubGlobal('fetch', fakeFetch);
  ({ prisma } = await import('../src/lib/prisma'));
  ({ parseRepoUrl } = await import('../src/services/codeGuide/github'));
  const { createApp } = await import('../src/app');
  server = http.createServer(createApp());
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 60_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  server?.close();
  ai?.close();
  await prisma?.$disconnect();
  await stopDatabase?.();
}, 30_000);

beforeEach(() => {
  isPrivate = false;
  stopReason = 'end_turn';
  aiStatus = 200;
  aiHold = Promise.resolve();
  fetched.length = 0;
  prompts.length = 0;
});

function call(path: string, cookie = '', init: { method?: string; body?: unknown } = {}) {
  return realFetch(base + path, {
    method: init.method ?? (init.body ? 'POST' : 'GET'),
    headers: { origin: ORIGIN, cookie, ...(init.body ? { 'content-type': 'application/json' } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
}

let users = 0;
async function newUser() {
  const res = await call('/api/auth/sign-up/email', '', {
    body: { name: 'T', email: `guide${++users}@example.com`, password: 'correct horse battery' },
  });
  expect(res.status).toBe(200);
  return res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
}

async function make(cookie: string, url = 'https://github.com/acme/shop') {
  const res = await call('/api/guides', cookie, { body: { url } });
  expect(res.status).toBe(201);
  const { id } = await res.json();
  return vi.waitFor(async () => {
    const guide = await (await call(`/api/guides/${id}`, cookie)).json();
    expect(['READY', 'FAILED']).toContain(guide.status);
    return guide;
  }, 10_000);
}

/* ------------------------------------------------------------------------ Tests */

describe('reading links', () => {
  it('accepts the usual ways of naming a repository', () => {
    const flask = { owner: 'pallets', repo: 'flask' };
    for (const link of [
      'https://github.com/pallets/flask', 'http://www.github.com/pallets/flask/', 'github.com/pallets/flask.git',
      'https://github.com/pallets/flask/tree/main/src?x=1#readme', 'git@github.com:pallets/flask.git', ' pallets/flask ',
    ]) expect(parseRepoUrl(link), link).toEqual(flask);
  });

  it('refuses other sites and anything that could change the request', () => {
    for (const link of [
      '', 'flask', 'https://gitlab.com/a/b', 'https://github.com.evil.example/a/b', 'https://evil.example/github.com/a/b',
      'https://github.com/pallets', 'a/..', '../b', 'a/b%2f..', 'https://github.com/a@b/c', 'http://localhost/a/b',
    ]) expect(parseRepoUrl(link), link).toBeNull();
  });
});

describe('picking files and reading manifests', () => {
  it('leaves room for every folder, then fills up with the best of the rest', () => {
    const files = [
      ...Array.from({ length: 30 }, (_, i) => ({ path: `a${String(i).padStart(2, '0')}.go`, size: 100 })),
      { path: 'gin.go', size: 20_000 },
      { path: 'render/json.go', size: 100 },
    ];
    const picked = selectFiles(files, 'gin');
    expect(picked[0]).toBe('gin.go');
    expect(picked).toHaveLength(32);
  });

  it('never picks secrets, dependencies or lockfiles', () => {
    const paths = ['.env', '.env.local', 'app/.env.production', 'id_rsa', 'x.pem', 'node_modules/a/index.js', 'package-lock.json'];
    expect(selectFiles(paths.map((path) => ({ path, size: 10 })), 'x')).toEqual([]);
  });

  it('finds dependencies in different languages', () => {
    expect(dependencyNames('requirements.txt', 'Flask>=2\n# note\nredis==5')).toEqual(['flask', 'redis']);
    expect(dependencyNames('pyproject.toml', 'dependencies = [\n "fastapi>=0.1",\n "sqlalchemy[asyncio]",\n]')).toEqual(
      expect.arrayContaining(['fastapi', 'sqlalchemy'])
    );
    expect(dependencyNames('go.mod', 'require (\n\tgithub.com/jackc/pgx/v5 v5.1.0\n)')).toEqual(['github.com/jackc/pgx']);
    expect(dependencyNames('Cargo.toml', '[dependencies]\naxum = "0.7"')).toContain('axum');
    expect(dependencyNames('package.json', 'not json')).toEqual([]);
  });
});

describe('guides', () => {
  it('needs a login on every route', async () => {
    expect((await call('/api/guides')).status).toBe(401);
    expect((await call('/api/guides', '', { body: { url: 'acme/shop' } })).status).toBe(401);
    expect((await call('/api/guides/x')).status).toBe(401);
    expect((await call('/api/guides/x', '', { method: 'DELETE' })).status).toBe(401);
  });

  it('collects the facts and keeps only real files in the explanation', async () => {
    const guide = await make(await newUser());
    expect(guide).toMatchObject({ status: 'READY', note: null, owner: 'acme', repo: 'shop' });
    expect(guide.facts.stack.map((s: any) => s.name)).toEqual(['Express', 'Stripe']);
    expect(guide.facts.commands.map((c: any) => c.command)).toEqual(['pnpm install', 'pnpm run dev']);
    expect(guide.facts.settings.map((s: any) => s.name)).toEqual(['DATABASE_URL', 'STRIPE_KEY']);
    expect(guide.facts.entryPoints).toEqual(['src/index.js']);
    expect(guide.facts.repo).toMatchObject({
      stars: 42, topics: ['shop'], release: null, contributors: [{ login: 'asha', commits: 7 }],
      commits: [{ title: 'Add orders', author: 'Asha' }],
    });
    expect(JSON.stringify(guide)).not.toContain('asha@private.example');
    expect(guide.facts.map.links).toEqual([{ from: 'src/index.js', to: 'src/orders.js', count: 1 }]);
    expect(guide.explanation.flowchart).toEqual({
      nodes: [
        { id: 'a', label: 'Request', kind: 'start', files: ['src/index.js'] },
        { id: 'b', label: 'Save order', kind: 'data', files: [] },
      ],
      edges: [{ from: 'a', to: 'b', label: '' }],
    });
    expect(guide.explanation.flow[0].files).toEqual(['src/index.js']);
    expect(guide.explanation.components[0].uses).toEqual([]);
    expect(guide.explanation.readingOrder.map((r: any) => r.path)).toEqual(['src/index.js']);
  });

  it('never fetches files that may hold secrets, or sends them to the AI', async () => {
    const guide = await make(await newUser());
    expect(fetched).toContain('src/index.js');
    expect(fetched).not.toContain('.env');
    expect(fetched).not.toContain('deploy/server.pem');
    expect(JSON.stringify(prompts)).not.toContain('real:secret');
    // Values from the example file stay out of the saved facts too.
    expect(JSON.stringify(guide)).not.toContain('sk_test_123');
  });

  it('draws the map from more files than the AI is given', async () => {
    const many = Array.from({ length: 140 }, (_, i) => `src/part${i}/thing.js`);
    for (const path of many) FILES[path] = "require('../orders')";
    try {
      const guide = await make(await newUser());
      expect(guide.facts.map.filesRead).toBe(142);
      expect(guide.filesRead.length).toBeLessThanOrEqual(120);
      expect(JSON.stringify(prompts).split('<file path=').length - 1).toBe(guide.filesRead.length);
    } finally {
      for (const path of many) delete FILES[path];
    }
  });

  it('treats a private repository as missing, even if the server could read it', async () => {
    isPrivate = true;
    const guide = await make(await newUser());
    expect(guide.status).toBe('FAILED');
    expect(guide.note).toMatch(/No public repository/);
    expect(guide.facts).toBeNull();
    expect(fetched).toEqual([]);
  });

  it('explains a missing repository and a used-up GitHub limit', async () => {
    const cookie = await newUser();
    expect((await make(cookie, 'nobody/nothing')).note).toMatch(/No public repository/);
    expect((await make(cookie, 'busy/repo')).note).toMatch(/Try again in 10 min/);
    expect((await call('/api/guides', cookie, { body: { url: 'https://gitlab.com/a/b' } })).status).toBe(400);
  });

  it('keeps the facts when the AI fails, declines or is cut off', async () => {
    const cookie = await newUser();
    aiStatus = 401;
    expect(await make(cookie)).toMatchObject({ status: 'READY', explanation: null, note: expect.stringMatching(/AI key/) });
    aiStatus = 200;
    stopReason = 'refusal';
    expect(await make(cookie)).toMatchObject({ status: 'READY', explanation: null, note: expect.stringMatching(/declined/) });
    stopReason = 'max_tokens';
    const cut = await make(cookie);
    expect(cut).toMatchObject({ status: 'READY', explanation: null, note: expect.stringMatching(/didn’t finish/) });
    expect(cut.facts.fileCount).toBe(Object.keys(FILES).length);
  });

  it('hides guides from other users', async () => {
    const [owner, other] = [await newUser(), await newUser()];
    const { id } = await make(owner);
    expect((await call(`/api/guides/${id}`, other)).status).toBe(404);
    expect((await call(`/api/guides/${id}`, other, { method: 'DELETE' })).status).toBe(404);
    expect(await (await call('/api/guides', other)).json()).toEqual([]);
    expect((await call(`/api/guides/${id}`, owner)).status).toBe(200);
  });

  it('holds the daily limit through parallel requests and deletions', async () => {
    const cookie = await newUser();
    let release = () => {};
    aiHold = new Promise((r) => (release = r));
    const burst = await Promise.all(Array.from({ length: 5 }, () => call('/api/guides', cookie, { body: { url: 'acme/shop' } })));
    expect(burst.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409]);
    release();
    await vi.waitFor(async () => {
      const [first] = await (await call('/api/guides', cookie)).json();
      expect(first.status).toBe('READY');
    }, 10_000);
    await make(cookie);
    const { id } = await make(cookie);
    expect((await call(`/api/guides/${id}`, cookie, { method: 'DELETE' })).status).toBe(200);
    expect((await call(`/api/guides/${id}`, cookie)).status).toBe(404);
    expect((await prisma.codeGuide.findUniqueOrThrow({ where: { id } })).facts).toBeNull();
    expect((await call('/api/guides', cookie, { body: { url: 'acme/shop' } })).status).toBe(429);
  });

  it('keeps a guide pending while its job waits, however long that takes', async () => {
    const cookie = await newUser();
    queue.hold = true;
    const { id } = await (await call('/api/guides', cookie, { body: { url: 'acme/shop' } })).json();
    queue.hold = false;
    await prisma.$executeRaw`UPDATE "CodeGuide" SET "updatedAt" = now() - interval '1 day' WHERE id = ${id}`;
    queue.states[id] = 'waiting';
    expect((await (await call(`/api/guides/${id}`, cookie)).json()).status).toBe('READING');
    expect((await call('/api/guides', cookie, { body: { url: 'acme/shop' } })).status).toBe(409);
    queue.states[id] = 'failed';
    expect((await (await call(`/api/guides/${id}`, cookie)).json()).status).toBe('FAILED');
  });

  it('keeps a guide that was queued although Redis never answered', async () => {
    const cookie = await newUser();
    queue.loseAnswer = true;
    const res = await call('/api/guides', cookie, { body: { url: 'acme/shop' } });
    queue.loseAnswer = false;
    expect(res.status).toBe(201);
    expect((await (await call(`/api/guides/${(await res.json()).id}`, cookie)).json()).status).toBe('READY');
  });

  it('makes no guide when it can’t take the lock', async () => {
    const cookie = await newUser();
    const { failFastRedis } = await import('../src/lib/redis');
    const set = vi.spyOn(failFastRedis, 'set').mockRejectedValueOnce(new Error('down'));
    expect((await call('/api/guides', cookie, { body: { url: 'acme/shop' } })).status).toBe(503);
    set.mockRestore();
    expect(await (await call('/api/guides', cookie)).json()).toEqual([]);
  });

  it('reports a guide cut off by a restart as failed, and lets the user go on', async () => {
    const cookie = await newUser();
    const { id } = await make(cookie);
    await prisma.$executeRaw`UPDATE "CodeGuide" SET status = 'EXPLAINING', "updatedAt" = now() - interval '1 day' WHERE id = ${id}`;
    expect(await (await call(`/api/guides/${id}`, cookie)).json()).toMatchObject({ status: 'FAILED', note: expect.stringMatching(/restarted/) });
    expect((await call('/api/guides', cookie, { body: { url: 'acme/shop' } })).status).toBe(201);
  });
});
