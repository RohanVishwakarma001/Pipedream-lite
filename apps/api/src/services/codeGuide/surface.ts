import { isIgnored, isTest } from './select';

/** What the project exposes and stores: its routes and data models, found by pattern. */
export interface Route {
  method: string;
  /** As written in the file. A prefix added where the router is mounted isn't included. */
  route: string;
  path: string;
}
export interface Model {
  name: string;
  path: string;
  /** Other models it refers to. Only known for Prisma schemas. */
  links: string[];
}

const MAX_ROUTES = 80;
const MAX_MODELS = 60;

/** `app/(shop)/orders/[id]/page.tsx` -> `/orders/[id]` */
const nextRoute = (path: string) =>
  `/${(/(?:^|\/)app\/(.*)$/.exec(path)?.[1] ?? '').split('/').slice(0, -1).filter((s) => !/^\(.*\)$|^@/.test(s)).join('/')}`;

/** Drops comment lines and Python docstrings, which often hold example routes. */
function withoutExamples(text: string, path: string): string {
  if (path.endsWith('.py')) return text.split('"""').filter((_, i) => i % 2 === 0).join('').replace(/^[ \t]{0,40}#.*$/gm, '');
  return text.replace(/^[ \t]{0,40}(?:\*|\/\/|\/\*).*$/gm, '');
}

export function findRoutes(paths: string[], contents: Map<string, string>): Route[] {
  const out = new Map<string, Route>();
  const add = (method: string, route: string, path: string) => {
    const key = `${method} ${route} ${path}`;
    if (out.size < MAX_ROUTES && !out.has(key)) out.set(key, { method, route, path });
  };

  for (const path of paths) {
    if (!isIgnored(path) && !isTest(path) && /(^|\/)app\/(.*\/)?page\.[jt]sx?$/.test(path)) add('PAGE', nextRoute(path), path);
  }
  for (const [path, source] of contents) {
    if (isTest(path)) continue;
    const text = withoutExamples(source, path);
    if (/(^|\/)app\/(.*\/)?route\.[jt]s$/.test(path)) {
      for (const m of text.matchAll(/\bexport\s{1,9}(?:async\s{1,9})?(?:function|const)\s{1,9}(GET|POST|PUT|PATCH|DELETE)\b/g)) {
        add(m[1], nextRoute(path), path);
      }
    } else if (/\.[mc]?[jt]sx?$/.test(path)) {
      // Limited to names that usually hold a router, because `cache.get('/x')` looks the same.
      for (const m of text.matchAll(
        /\b(?:app|server|fastify|api|\w{0,40}[rR]outer|\w{0,40}[rR]outes)\s{0,9}\.(get|post|put|patch|delete|all)\(\s{0,40}['"`](\/[^'"`\n]{0,200})['"`]/g
      )) {
        add(m[1] === 'all' ? 'ANY' : m[1].toUpperCase(), m[2], path);
      }
      for (const m of text.matchAll(/@(Get|Post|Put|Patch|Delete)\(\s{0,9}(?:['"`]([^'"`\n]{0,200})['"`])?/g)) {
        add(m[1].toUpperCase(), `/${(m[2] ?? '').replace(/^\//, '')}`, path);
      }
    } else if (path.endsWith('.py')) {
      for (const m of text.matchAll(/@\w{1,40}\.(get|post|put|patch|delete)\(\s{0,40}['"](\/[^'"\n]{0,200})['"]/g)) {
        add(m[1].toUpperCase(), m[2], path);
      }
      for (const m of text.matchAll(/@\w{1,40}\.route\(\s{0,40}['"](\/[^'"\n]{0,200})['"]([^)\n]{0,200})/g)) {
        const methods = [...m[2].matchAll(/['"](GET|POST|PUT|PATCH|DELETE)['"]/g)].map((x) => x[1]);
        for (const method of methods.length ? methods : ['GET']) add(method, m[1], path);
      }
      if (/(^|\/)urls\.py$/.test(path)) {
        for (const m of text.matchAll(/\bpath\(\s{0,40}['"]([^'"\n]{0,200})['"]/g)) add('ANY', `/${m[1]}`, path);
      }
    } else if (path.endsWith('.go')) {
      for (const m of text.matchAll(/\.(GET|POST|PUT|PATCH|DELETE|Get|Post|Put|Patch|Delete)\(\s{0,9}"(\/[^"\n]{0,200})"/g)) {
        add(m[1].toUpperCase(), m[2], path);
      }
      for (const m of text.matchAll(/\.HandleFunc\(\s{0,9}"(?:(GET|POST|PUT|PATCH|DELETE) )?(\/[^"\n]{0,200})"/g)) add(m[1] ?? 'ANY', m[2], path);
    } else if (/\.(java|kt)$/.test(path)) {
      for (const m of text.matchAll(/@(Get|Post|Put|Patch|Delete)Mapping\(\s{0,9}(?:(?:value|path)\s{0,9}=\s{0,9})?"([^"\n]{0,200})"/g)) {
        add(m[1].toUpperCase(), m[2], path);
      }
    }
  }
  return [...out.values()].sort((a, b) => a.path.localeCompare(b.path));
}

export function findModels(contents: Map<string, string>): Model[] {
  const out = new Map<string, Model>();
  const add = (name: string, path: string, links: string[] = []) => {
    if (out.size < MAX_MODELS && !out.has(name)) out.set(name, { name, path, links });
  };
  const each = (path: string, text: string, pattern: RegExp) => {
    for (const m of text.matchAll(pattern)) add(m[1], path);
  };

  for (const [path, text] of contents) {
    if (isTest(path)) continue;
    if (path.endsWith('.prisma')) {
      const blocks = [...text.matchAll(/^model\s{1,9}(\w{1,100})\s{0,9}\{([^}]{0,8000})/gm)];
      const names = new Set(blocks.map((b) => b[1]));
      for (const [, name, body] of blocks) {
        const types = [...body.matchAll(/^[ \t]{0,20}\w{1,100}[ \t]{1,60}(\w{1,100})/gm)].map((m) => m[1]);
        add(name, path, [...new Set(types)].filter((t) => t !== name && names.has(t)));
      }
    } else if (/\.[mc]?[jt]s$/.test(path)) {
      each(path, text, /\b(?:pg|mysql|sqlite)Table\(\s{0,40}['"`](\w{1,100})['"`]/g);
      each(path, text, /\bmongoose\.model(?:<[^>\n]{0,100}>)?\(\s{0,40}['"`](\w{1,100})['"`]/g);
      each(path, text, /@Entity\([^)\n]{0,200}\)\s{0,40}export\s{1,9}class\s{1,9}(\w{1,100})/g);
    } else if (path.endsWith('.py')) {
      each(path, text, /^class\s{1,9}(\w{1,100})\((?:[\w.]{1,60},\s{0,9}){0,4}(?:models\.Model|db\.Model|Base)\b/gm);
    } else if (path.endsWith('.sql')) {
      each(path, text, /\bCREATE\s{1,9}TABLE\s{1,9}(?:IF\s{1,9}NOT\s{1,9}EXISTS\s{1,9})?["`]?(?:\w{1,60}["`]?\.["`]?)?(\w{1,100})/gi);
    } else if (/\.(java|kt)$/.test(path)) {
      each(path, text, /@Entity\b[^{]{0,400}?\bclass\s{1,9}(\w{1,100})/g);
    } else if (path.endsWith('.rb')) {
      each(path, text, /^\s{0,20}class\s{1,9}(\w{1,100})\s{0,9}<\s{0,9}(?:ApplicationRecord|ActiveRecord::Base)/gm);
    }
  }
  return [...out.values()];
}
