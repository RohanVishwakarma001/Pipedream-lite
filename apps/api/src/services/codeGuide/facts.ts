import { buildCodeMap, type CodeMap } from './codeMap';
import type { RepoFile, Snapshot } from './github';
import { depthOf, DOC, ENV_EXAMPLE, isEntry, isIgnored, isTest, MANIFEST } from './select';
import { findModels, findRoutes, type Model, type Route } from './surface';

export interface Facts {
  repo: Omit<Snapshot, 'files' | 'languages' | 'incomplete'>;
  fileCount: number;
  testCount: number;
  incomplete: boolean;
  languages: Array<{ name: string; percent: number }>;
  stack: Array<{ name: string; category: string; path: string }>;
  folders: Array<{ path: string; files: number; tests: number }>;
  entryPoints: string[];
  commands: Array<{ command: string; runs: string; path: string }>;
  settings: Array<{ name: string; path: string }>;
  docs: string[];
  /** Null when no imports between files could be followed. */
  map: CodeMap | null;
  routes: Route[];
  models: Model[];
}

/** Dependency name -> what to call it and what it's for. Only things worth telling a newcomer. */
const KNOWN: Record<string, [name: string, category: string]> = {};
const know = (category: string, entries: Record<string, string>) => {
  for (const [deps, name] of Object.entries(entries)) for (const d of deps.split(' ')) KNOWN[d] = [name, category];
};
know('Framework', {
  next: 'Next.js', nuxt: 'Nuxt', react: 'React', 'react-native': 'React Native', expo: 'Expo', vue: 'Vue',
  svelte: 'Svelte', '@sveltejs/kit': 'SvelteKit', '@angular/core': 'Angular', 'solid-js': 'Solid', astro: 'Astro',
  '@remix-run/react': 'Remix', express: 'Express', fastify: 'Fastify', koa: 'Koa', hono: 'Hono', '@nestjs/core': 'NestJS',
  electron: 'Electron', django: 'Django', flask: 'Flask', fastapi: 'FastAPI', starlette: 'Starlette', rails: 'Ruby on Rails',
  sinatra: 'Sinatra', 'laravel/framework': 'Laravel', 'symfony/framework-bundle': 'Symfony', 'github.com/gin-gonic/gin': 'Gin',
  'github.com/labstack/echo': 'Echo', 'github.com/gofiber/fiber': 'Fiber', 'github.com/spf13/cobra': 'Cobra', actix: 'Actix',
  'actix-web': 'Actix Web', axum: 'Axum', rocket: 'Rocket', tokio: 'Tokio', clap: 'clap', 'spring-boot-starter-web': 'Spring Boot',
  'spring-boot-starter': 'Spring Boot', phoenix: 'Phoenix', flutter: 'Flutter', click: 'Click', werkzeug: 'Werkzeug', jinja2: 'Jinja',
});
know('Data', {
  'prisma @prisma/client': 'Prisma', 'drizzle-orm': 'Drizzle ORM', typeorm: 'TypeORM', sequelize: 'Sequelize',
  'mongoose mongodb pymongo': 'MongoDB', 'pg postgres psycopg2 psycopg2-binary psycopg asyncpg github.com/lib/pq github.com/jackc/pgx': 'PostgreSQL',
  'mysql2 mysqlclient pymysql': 'MySQL', 'better-sqlite3 sqlite3': 'SQLite', 'redis ioredis github.com/redis/go-redis': 'Redis',
  'bullmq bull': 'BullMQ', celery: 'Celery', sidekiq: 'Sidekiq', kafkajs: 'Kafka', sqlalchemy: 'SQLAlchemy', 'gorm.io/gorm': 'GORM',
  diesel: 'Diesel', sqlx: 'SQLx', '@supabase/supabase-js': 'Supabase', 'firebase firebase-admin': 'Firebase',
  '@apollo/server graphql': 'GraphQL', '@trpc/server': 'tRPC', 'swr': 'SWR', '@tanstack/react-query': 'TanStack Query',
  'pandas': 'pandas', 'numpy': 'NumPy', 'elasticsearch @elastic/elasticsearch': 'Elasticsearch',
});
know('Interface', {
  tailwindcss: 'Tailwind CSS', '@mui/material': 'Material UI', 'framer-motion motion': 'Framer Motion', three: 'Three.js',
  reactflow: 'React Flow', 'redux @reduxjs/toolkit': 'Redux', zustand: 'Zustand', 'socket.io socket.io-client': 'Socket.IO',
  'styled-components': 'styled-components', d3: 'D3',
});
know('Services', {
  'stripe': 'Stripe', razorpay: 'Razorpay', 'openai': 'OpenAI API', '@anthropic-ai/sdk anthropic': 'Claude API', langchain: 'LangChain',
  'better-auth': 'Better Auth', 'next-auth': 'NextAuth', passport: 'Passport', 'aws-sdk @aws-sdk/client-s3 boto3': 'AWS SDK',
  '@sentry/node @sentry/nextjs sentry-sdk': 'Sentry', torch: 'PyTorch', tensorflow: 'TensorFlow',
});
know('Tooling', {
  typescript: 'TypeScript', vite: 'Vite', webpack: 'webpack', esbuild: 'esbuild', rollup: 'Rollup', turbo: 'Turborepo', nx: 'Nx', lerna: 'Lerna',
  jest: 'Jest', vitest: 'Vitest', mocha: 'Mocha', '@playwright/test playwright': 'Playwright', cypress: 'Cypress', pytest: 'pytest', rspec: 'RSpec',
  eslint: 'ESLint', '@biomejs/biome': 'Biome', prettier: 'Prettier', ruff: 'Ruff', mypy: 'mypy', zod: 'Zod', pydantic: 'Pydantic',
});
/** Libraries that do their work inside the program, so they aren't something it talks to. */
const IN_PROCESS = new Set(['SWR', 'TanStack Query', 'pandas', 'NumPy', 'PyTorch', 'TensorFlow', 'Passport', 'Better Auth', 'NextAuth', 'LangChain', 'GraphQL', 'tRPC']);

/** The database or outside service a package connects to, if it is a well-known one. */
export function externalService(pkg: string): { name: string; category: string } | null {
  const known = Object.prototype.hasOwnProperty.call(KNOWN, pkg) ? KNOWN[pkg] : undefined;
  if (!known || !['Data', 'Services'].includes(known[1]) || IN_PROCESS.has(known[0])) return null;
  return { name: known[0], category: known[1] };
}

const CATEGORIES = ['Framework', 'Data', 'Interface', 'Services', 'Infrastructure', 'Tooling'];

/** Names of the packages a manifest depends on. Deliberately loose: it only has to match KNOWN. */
export function dependencyNames(path: string, text: string): string[] {
  const file = path.slice(path.lastIndexOf('/') + 1);
  if (file === 'package.json' || file === 'composer.json') {
    const json = parseJson(text);
    return ['dependencies', 'devDependencies', 'peerDependencies', 'require', 'require-dev'].flatMap((k) =>
      Object.keys(json?.[k] ?? {})
    );
  }
  if (file === 'go.mod') {
    return [...text.matchAll(/^\s*(?:require\s+)?([\w.-]+\.[a-z]+\/\S+|gorm\.io\/gorm)\s+v\d/gm)].map((m) => m[1].replace(/\/v\d+$/, ''));
  }
  if (file === 'pom.xml' || file.startsWith('build.gradle')) {
    return [
      ...[...text.matchAll(/<artifactId>\s*([^<\s]+)/g)].map((m) => m[1]),
      ...[...text.matchAll(/["'][\w.-]+:([\w.-]+)(?::[^"']*)?["']/g)].map((m) => m[1]),
    ];
  }
  if (file === 'Gemfile') return [...text.matchAll(/^\s*gem\s+["']([\w-]+)/gm)].map((m) => m[1]);
  if (file === 'Cargo.toml' || file === 'Pipfile' || file === 'pubspec.yaml') {
    return [...text.matchAll(/^\s*["']?([\w-]+)["']?\s*[=:]/gm)].map((m) => m[1].toLowerCase());
  }
  if (file === 'mix.exs') return [...text.matchAll(/\{:(\w+),/g)].map((m) => m[1]);
  if (/\.txt$/.test(file)) return [...text.matchAll(/^\s*([A-Za-z][\w.-]*)/gm)].map((m) => m[1].toLowerCase());
  // pyproject.toml and setup.py: quoted requirements, plus Poetry's `name = "version"` lines.
  return [
    ...[...text.matchAll(/["']([A-Za-z][\w.-]*)\s*(?:\[[^\]]*\])?\s*(?:[<>=!~;][^"']*)?["']/g)].map((m) => m[1].toLowerCase()),
    ...[...text.matchAll(/^([A-Za-z][\w-]*)\s*=\s*["'{^]/gm)].map((m) => m[1].toLowerCase()),
  ];
}

function parseJson(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function findStack(files: RepoFile[], contents: Map<string, string>): Facts['stack'] {
  const found = new Map<string, Facts['stack'][number]>();
  const add = (name: string, category: string, path: string) => {
    if (!found.has(name)) found.set(name, { name, category, path });
  };
  for (const [path, text] of contents) {
    if (!MANIFEST.test(path) || isTest(path)) continue;
    for (const dep of dependencyNames(path, text)) {
      if (Object.prototype.hasOwnProperty.call(KNOWN, dep)) add(...KNOWN[dep], path);
    }
  }
  for (const { path } of files) {
    if (isIgnored(path) || isTest(path)) continue;
    if (/(^|\/)Dockerfile$/.test(path)) add('Docker', 'Infrastructure', path);
    else if (/(^|\/)(docker-)?compose[^/]*\.ya?ml$/.test(path)) add('Docker Compose', 'Infrastructure', path);
    else if (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(path)) add('GitHub Actions', 'Infrastructure', path);
    else if (/\.tf$/.test(path)) add('Terraform', 'Infrastructure', path);
    else if (/(^|\/)vercel\.json$/.test(path)) add('Vercel', 'Infrastructure', path);
    else if (/(^|\/)(Chart\.yaml|kustomization\.ya?ml)$/.test(path)) add('Kubernetes', 'Infrastructure', path);
  }
  return [...found.values()].sort((a, b) => CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category));
}

/** Top-level folders, opened one level further where that's how a monorepo is laid out. */
function findFolders(files: RepoFile[]): Facts['folders'] {
  const folders = new Map<string, { files: number; tests: number }>();
  for (const { path } of files) {
    const parts = path.split('/');
    if (parts.length < 2 || isIgnored(path)) continue;
    const nested = /^(apps|packages|services|libs|crates|cmd|modules|plugins|src)$/.test(parts[0]) && parts.length > 2;
    const key = nested ? `${parts[0]}/${parts[1]}` : parts[0];
    const entry = folders.get(key) ?? { files: 0, tests: 0 };
    entry.files += 1;
    if (isTest(path)) entry.tests += 1;
    folders.set(key, entry);
  }
  return [...folders]
    .map(([path, n]) => ({ path, ...n }))
    .sort((a, b) => b.files - a.files)
    .slice(0, 24)
    .sort((a, b) => a.path.localeCompare(b.path));
}

function findCommands(files: RepoFile[], contents: Map<string, string>): Facts['commands'] {
  const has = (name: string) => files.some((f) => f.path === name);
  const out: Facts['commands'] = [];

  const pkg = parseJson(contents.get('package.json') ?? '');
  if (pkg) {
    const pm = has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : has('bun.lockb') || has('bun.lock') ? 'bun' : 'npm';
    out.push({ command: `${pm} install`, runs: 'Installs dependencies', path: 'package.json' });
    for (const [name, script] of Object.entries(pkg.scripts ?? {}).slice(0, 14)) {
      if (typeof script !== 'string' || /^(pre|post)(install|publish|pack)|^prepare$/.test(name)) continue;
      out.push({ command: `${pm} run ${name}`, runs: script.slice(0, 160), path: 'package.json' });
    }
  }
  const make = contents.get('Makefile');
  if (make) {
    for (const m of [...make.matchAll(/^([a-z][\w-]*)\s*:(?!=)/gim)].slice(0, 12)) {
      out.push({ command: `make ${m[1]}`, runs: 'Make target', path: 'Makefile' });
    }
  }
  const compose = files.find((f) => /^(docker-)?compose\.ya?ml$/.test(f.path));
  if (compose) out.push({ command: 'docker compose up', runs: 'Starts the Compose services', path: compose.path });
  if (has('go.mod')) out.push({ command: 'go test ./...', runs: 'Runs the tests', path: 'go.mod' });
  if (has('Cargo.toml')) out.push({ command: 'cargo test', runs: 'Builds and runs the tests', path: 'Cargo.toml' });
  if (has('requirements.txt')) out.push({ command: 'pip install -r requirements.txt', runs: 'Installs dependencies', path: 'requirements.txt' });
  else if (has('pyproject.toml')) out.push({ command: 'pip install -e .', runs: 'Installs the project for development', path: 'pyproject.toml' });
  if (has('manage.py')) out.push({ command: 'python manage.py runserver', runs: 'Starts the Django server', path: 'manage.py' });
  return out;
}

export function collectFacts(snap: Snapshot, contents: Map<string, string>): Facts {
  const { files, languages, incomplete, ...repo } = snap;
  const bytes = Object.values(languages).reduce((a, b) => a + b, 0) || 1;
  const kept = files.filter((f) => !isIgnored(f.path));

  const settings = new Map<string, string>();
  for (const [path, text] of contents) {
    if (!ENV_EXAMPLE.test(path)) continue;
    // Names only. Example files sometimes contain real values.
    for (const m of text.matchAll(/^\s*(?:export\s+)?([A-Z][A-Z\d_]+)\s*=/gm)) if (!settings.has(m[1])) settings.set(m[1], path);
  }

  const paths = files.map((f) => f.path);
  const entryPoints = kept
    .filter((f) => isEntry(f.path) && /(^|\/)(index|main|app|server|cli|manage|program|lib|__main__)\.[a-z]+$/i.test(f.path) && depthOf(f.path) <= 4)
    .sort((a, b) => depthOf(a.path) - depthOf(b.path) || a.path.localeCompare(b.path))
    .slice(0, 10)
    .map((f) => f.path);

  return {
    repo,
    fileCount: files.length,
    testCount: kept.filter((f) => isTest(f.path)).length,
    incomplete,
    languages: Object.entries(languages)
      .map(([name, n]) => ({ name, percent: Math.round((n / bytes) * 1000) / 10 }))
      .filter((l) => l.percent >= 0.5)
      .sort((a, b) => b.percent - a.percent)
      .slice(0, 8),
    stack: findStack(files, contents),
    folders: findFolders(files),
    entryPoints,
    commands: findCommands(files, contents),
    settings: [...settings].slice(0, 40).map(([name, path]) => ({ name, path })),
    docs: kept.filter((f) => DOC.test(f.path) && depthOf(f.path) <= 2).slice(0, 12).map((f) => f.path),
    map: buildCodeMap(paths, contents, entryPoints),
    routes: findRoutes(paths, contents),
    models: findModels(contents),
  };
}

