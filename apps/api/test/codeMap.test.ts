import { describe, expect, it } from 'vitest';
import { buildCodeMap } from '../src/services/codeGuide/codeMap';
import { findModels, findRoutes } from '../src/services/codeGuide/surface';

/** The links between single files, for projects small enough to show each file. */
const linksIn = (files: Record<string, string>) =>
  buildCodeMap(Object.keys(files), new Map(Object.entries(files)), [])?.links.map((l) => `${l.from} > ${l.to}`).sort();

describe('code map', () => {
  it('follows JavaScript and TypeScript imports', () => {
    expect(
      linksIn({
        'package.json': '{"name":"root"}',
        'packages/db/package.json': '{"name":"@acme/db"}',
        'packages/db/src/index.ts': 'export const db = 1',
        'web/src/lib/api.ts': "import { db } from '@acme/db'",
        'web/src/ui/index.tsx': '',
        'web/src/app/page.tsx': "import { api } from '@/lib/api'\nimport {\n  A,\n  B\n} from '../ui'\nimport React from 'react'",
        'web/src/app/lazy.js': "const p = import('./page.js'); require('./missing')",
      })
    ).toEqual([
      'web/src/app/lazy.js > web/src/app/page.tsx',
      'web/src/app/page.tsx > web/src/lib/api.ts',
      'web/src/app/page.tsx > web/src/ui/index.tsx',
      'web/src/lib/api.ts > packages/db/src/index.ts',
    ]);
  });

  it('follows Python, Go, Rust, Java, Ruby and C imports', () => {
    expect(
      linksIn({
        'src/shop/__init__.py': 'from .app import App',
        'src/shop/app.py': 'from . import db\nfrom shop.models import Order\nimport os',
        'src/shop/db.py': '',
        'src/shop/models.py': '',
      })
    ).toEqual(['src/shop/__init__.py > src/shop/app.py', 'src/shop/app.py > src/shop/db.py', 'src/shop/app.py > src/shop/models.py']);
    expect(
      linksIn({ 'go.mod': 'module example.com/shop\n', 'main.go': 'import (\n "fmt"\n "example.com/shop/store"\n)', 'store/store.go': '' })
    ).toEqual(['main.go > store/store.go']);
    expect(
      linksIn({ 'src/main.rs': 'mod store;\nuse crate::net::http::Client;', 'src/store.rs': '', 'src/net/http.rs': '' })
    ).toEqual(['src/main.rs > src/net/http.rs', 'src/main.rs > src/store.rs']);
    expect(
      linksIn({ 'src/main/java/com/a/App.java': 'import com.a.db.Store;\nimport java.util.List;', 'src/main/java/com/a/db/Store.java': '' })
    ).toEqual(['src/main/java/com/a/App.java > src/main/java/com/a/db/Store.java']);
    expect(linksIn({ 'app.rb': "require_relative 'lib/store'", 'lib/store.rb': '' })).toEqual(['app.rb > lib/store.rb']);
    expect(linksIn({ 'main.c': '#include "store.h"\n#include <stdio.h>', 'include/store.h': '' })).toEqual(['main.c > include/store.h']);
  });

  it('groups a large project by folder, counts imports, and leaves out tests', () => {
    const files: Record<string, string> = { 'src/index.ts': "import './api/f0'\nimport { Pool } from 'pg'" };
    for (let i = 0; i < 20; i++) {
      files[`src/api/f${i}.ts`] = `import '../core/f${i}'`;
      files[`src/core/f${i}.ts`] = "import Stripe from 'stripe'";
      files[`src/core/f${i}.test.ts`] = `import '../api/f${i}'`;
    }
    const map = buildCodeMap(Object.keys(files), new Map(Object.entries(files)), ['src/index.ts'])!;
    expect(map.groups.length).toBeLessThanOrEqual(20);
    const total = map.links.reduce((n, l) => n + l.count, 0);
    expect(total).toBe(21);
    expect(map.groups.some((g) => g.entry && g.files.includes('src/index.ts'))).toBe(true);
    expect(map.services.map((s) => s.name).sort()).toEqual(['PostgreSQL', 'Stripe']);
    expect(JSON.stringify(map)).not.toContain('.test.ts');
    const ids = new Set(map.groups.map((g) => g.id));
    for (const l of map.links) expect(ids.has(l.from) && ids.has(l.to)).toBe(true);
    for (const s of map.services) for (const id of s.usedBy) expect(ids.has(id)).toBe(true);
  });

  it('keeps a part that only uses itself', () => {
    const files: Record<string, string> = {};
    for (const app of ['web', 'api']) {
      for (let i = 0; i < 15; i++) files[`apps/${app}/f${i}.ts`] = `import './f${(i + 1) % 15}'`;
    }
    const map = buildCodeMap(Object.keys(files), new Map(Object.entries(files)), [])!;
    const shown = map.groups.flatMap((g) => g.files);
    expect(shown.some((f) => f.startsWith('apps/web/'))).toBe(true);
    expect(shown.some((f) => f.startsWith('apps/api/'))).toBe(true);
  });

  it('gives no map when nothing connects', () => {
    expect(linksIn({ 'a.ts': '', 'b.ts': "import 'react'" })).toBeUndefined();
  });

  it('stays fast on text written to slow it down', () => {
    const nasty = ['import ', 'from ', "@Entity(", 'model a {', 'class A(', 'CREATE TABLE ', 'app.get(', '@Entity class', 'use a::', '\t', '"', "from '"];
    const start = performance.now();
    for (const text of nasty) {
      for (const ext of ['ts', 'py', 'go', 'rs', 'java', 'rb', 'c', 'php', 'sql', 'prisma']) {
        const contents = new Map([[`a.${ext}`, text.repeat(Math.ceil(90_000 / text.length))]]);
        buildCodeMap([...contents.keys()], contents, []);
        findRoutes([...contents.keys()], contents);
        findModels(contents);
      }
    }
    expect(performance.now() - start).toBeLessThan(8_000);
  }, 20_000);
});

describe('routes and models', () => {
  it('finds routes in common frameworks', () => {
    const contents = new Map([
      ['api/orders.ts', "router.get('/orders/:id', x)\ncache.get('/not-a-route')\n// app.get('/in-a-comment')\napp.post(\n  '/orders', y)"],
      ['web/app/api/pay/route.ts', 'export async function POST() {}'],
      ['main.py', '"""\n@app.get("/in-a-docstring")\n"""\n@app.get("/items")\n@bp.route("/login", methods=["GET", "POST"])'],
      ['main.go', 'r.GET("/ping", ping)\nhttp.HandleFunc("POST /x", x)'],
      ['test/a.test.ts', "app.get('/only-in-tests')"],
    ]);
    const routes = findRoutes([...contents.keys(), 'web/app/(shop)/orders/[id]/page.tsx'], contents).map((r) => `${r.method} ${r.route}`);
    expect(routes.sort()).toEqual([
      'GET /items', 'GET /login', 'GET /orders/:id', 'GET /ping', 'PAGE /orders/[id]', 'POST /api/pay', 'POST /login', 'POST /orders', 'POST /x',
    ]);
  });

  it('finds data models, and how Prisma ones are linked', () => {
    const models = findModels(
      new Map([
        ['schema.prisma', 'model User {\n  id String @id\n  orders Order[]\n}\nmodel Order {\n  id String\n  user User @relation(fields: [id])\n}\nenum X { A }'],
        ['schema.ts', "export const events = pgTable('events', {})"],
        ['models.py', 'class Item(models.Model):\n  pass\nclass Helper(object): pass'],
        ['0.sql', 'CREATE TABLE IF NOT EXISTS "public"."logs" (id int);'],
      ])
    );
    expect(models.map((m) => [m.name, m.links])).toEqual([['User', ['Order']], ['Order', ['User']], ['events', []], ['Item', []], ['logs', []]]);
  });
});
