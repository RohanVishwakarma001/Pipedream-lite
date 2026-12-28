import { externalService } from './facts';
import { isIgnored, isSource, isTest } from './select';

/**
 * How the code is wired together, read from its import statements rather than guessed by AI.
 * Every pattern here has bounded repeats: the text comes from strangers' repositories.
 */
export interface CodeMap {
  /** Folders, or single files where a folder would say too little. */
  groups: Array<{ id: string; files: string[]; entry: boolean }>;
  /** `count` is how many imports go from one group to the other. */
  links: Array<{ from: string; to: string; count: number }>;
  /** Databases and outside services, and which groups import a client for them. */
  services: Array<{ name: string; category: string; usedBy: string[] }>;
  /** The files most others depend on. */
  hubs: Array<{ path: string; usedBy: number }>;
  filesRead: number;
  /** Weaker links left out to keep the chart readable. */
  hiddenLinks: number;
}

const MAX_GROUPS = 20;
const MAX_LINKS = 40;
const JS = ['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'vue', 'svelte', 'astro'];

const dirOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
const extOf = (path: string) => path.slice(path.lastIndexOf('.') + 1).toLowerCase();
const join = (...parts: string[]) => {
  const out: string[] = [];
  for (const part of parts.join('/').split('/')) {
    if (part === '..') out.pop();
    else if (part && part !== '.') out.push(part);
  }
  return out.join('/');
};
/** `a/b/c` -> `a/b/c`, `a/b`, `a`, and the top level. */
const upwards = (dir: string) => {
  const parts = dir ? dir.split('/') : [];
  return Array.from({ length: parts.length + 1 }, (_, i) => parts.slice(0, parts.length - i).join('/'));
};
const all = (text: string, pattern: RegExp) => [...text.matchAll(pattern)];

interface Project {
  paths: Set<string>;
  byName: Map<string, string[]>;
  /** Workspace package name -> its folder. */
  packages: Map<string, string>;
  goModules: Array<{ name: string; dir: string }>;
  goFileIn: Map<string, string>;
}

function describe(paths: string[], contents: Map<string, string>): Project {
  const project: Project = {
    paths: new Set(paths), byName: new Map(), packages: new Map(), goModules: [], goFileIn: new Map(),
  };
  for (const path of paths) {
    const name = path.slice(path.lastIndexOf('/') + 1);
    project.byName.set(name, [...(project.byName.get(name) ?? []), path]);
    if (extOf(path) === 'go' && !isTest(path) && !project.goFileIn.has(dirOf(path))) project.goFileIn.set(dirOf(path), path);
  }
  for (const [path, text] of contents) {
    if (/(^|\/)package\.json$/.test(path)) {
      try {
        const { name } = JSON.parse(text);
        if (typeof name === 'string') project.packages.set(name, dirOf(path));
      } catch {
        // Not valid JSON, so it names no package.
      }
    } else if (/(^|\/)go\.mod$/.test(path)) {
      const name = /^module[ \t]{1,9}(\S{1,200})/m.exec(text)?.[1];
      if (name) project.goModules.push({ name, dir: dirOf(path) });
    }
  }
  return project;
}

function findJs({ paths }: Project, base: string): string | undefined {
  // TypeScript projects often import `./x.js` and mean `./x.ts`.
  const stem = base.replace(/\.[mc]?jsx?$/, '');
  return [base, ...JS.map((e) => `${base}.${e}`), ...JS.map((e) => `${stem}.${e}`), ...JS.map((e) => `${base}/index.${e}`)].find(
    (p) => paths.has(p)
  );
}

function resolveJs(project: Project, from: string, spec: string): string | undefined {
  if (spec.startsWith('.')) return findJs(project, join(dirOf(from), spec));
  if (/^[@~]\//.test(spec)) {
    const rest = spec.slice(2);
    for (const dir of upwards(dirOf(from))) {
      const hit = findJs(project, join(dir, 'src', rest)) ?? findJs(project, join(dir, rest));
      if (hit) return hit;
    }
    return undefined;
  }
  const name = spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/');
  const dir = project.packages.get(name);
  if (dir === undefined) return undefined;
  const rest = spec.slice(name.length + 1);
  const tries = rest ? [join(dir, rest), join(dir, 'src', rest)] : [join(dir, 'src'), dir, join(dir, 'src/main'), join(dir, 'lib')];
  for (const t of tries) {
    const hit = findJs(project, t);
    if (hit) return hit;
  }
  return undefined;
}

function resolvePython({ paths }: Project, from: string, module: string, names: string[]): string[] {
  const dots = /^\.*/.exec(module)![0].length;
  const inner = module.slice(dots).replace(/\./g, '/');
  const here = dirOf(from);
  const roots = dots ? [join(here, ...Array(dots - 1).fill('..'))] : [...upwards(here), 'src'];
  for (const root of roots) {
    const base = join(root, inner);
    const parts = names.map((n) => [join(base, `${n}.py`), join(base, n, '__init__.py')].find((p) => paths.has(p)));
    const found = parts.filter((p): p is string => Boolean(p));
    const whole = [`${base}.py`, join(base, '__init__.py')].find((p) => paths.has(p));
    if (whole && found.length < Math.max(1, names.length)) found.push(whole);
    if (found.length) return found;
  }
  return [];
}

/** The one file called `name` whose path ends with `suffix`. Ambiguous matches are left out. */
function bySuffix({ byName }: Project, suffix: string): string | undefined {
  const hits = (byName.get(suffix.slice(suffix.lastIndexOf('/') + 1)) ?? []).filter((p) => p === suffix || p.endsWith(`/${suffix}`));
  return hits.length === 1 ? hits[0] : undefined;
}

/** What one file imports: files in this repository, and names of outside packages. */
function importsOf(project: Project, path: string, text: string): { files: string[]; packages: string[] } {
  const files: Array<string | undefined> = [];
  const packages: string[] = [];
  const ext = extOf(path);
  const here = dirOf(path);

  if (JS.includes(ext)) {
    for (const [, spec] of all(text, /\b(?:from|import|require)\s{0,9}\(?\s{0,9}['"]([^'"\n]{1,200})['"]/g)) {
      const hit = resolveJs(project, path, spec);
      if (hit) files.push(hit);
      else if (!spec.startsWith('.')) packages.push(spec, spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/'));
    }
  } else if (ext === 'py') {
    for (const [, module, names] of all(text, /^[ \t]{0,40}from[ \t]{1,9}([\w.]{1,200})[ \t]{1,9}import[ \t]{1,9}\(?([^\n#]{0,400})/gm)) {
      const list = names.split(',').map((n) => /^\s*(\w+)/.exec(n)?.[1]).filter((n): n is string => Boolean(n));
      const hits = resolvePython(project, path, module, list);
      if (hits.length) files.push(...hits);
      else packages.push(module.split('.')[0]);
    }
    for (const [, list] of all(text, /^[ \t]{0,40}import[ \t]{1,9}([^\n#;(]{1,400})/gm)) {
      for (const item of list.split(',')) {
        const module = /^\s*([\w.]+)/.exec(item)?.[1];
        if (!module) continue;
        const hits = resolvePython(project, path, module, []);
        if (hits.length) files.push(...hits);
        else packages.push(module.split('.')[0]);
      }
    }
  } else if (ext === 'go') {
    for (const [, spec] of all(text, /"([^"\s]{3,200})"/g)) {
      const module = project.goModules.find((m) => spec === m.name || spec.startsWith(`${m.name}/`));
      if (module) files.push(project.goFileIn.get(join(module.dir, spec.slice(module.name.length))));
      else packages.push(spec.replace(/\/v\d+$/, ''), spec.replace(/\/v\d+\/.*$/, ''));
    }
  } else if (ext === 'rs') {
    const stem = path.slice(here.length ? here.length + 1 : 0).replace(/\.rs$/, '');
    const inside = /^(main|lib|mod)$/.test(stem) ? here : join(here, stem);
    const find = (base: string) => [`${base}.rs`, `${base}/mod.rs`].find((p) => project.paths.has(p));
    for (const [, name] of all(text, /^[ \t]{0,40}(?:pub(?:\([^)\n]{1,40}\))?[ \t]{1,9})?mod[ \t]{1,9}(\w{1,100});/gm)) {
      files.push(find(join(inside, name)));
    }
    const root = upwards(here).find((d) => d === 'src' || d.endsWith('/src'));
    for (const [, use] of all(text, /\buse[ \t]{1,9}((?:\w{1,100}::){0,8}\w{1,100})/g)) {
      const parts = use.split('::');
      if (parts[0] !== 'crate') packages.push(parts[0]);
      else if (root !== undefined) {
        const tries = parts.slice(1).map((_, i, rest) => find(join(root, ...rest.slice(0, rest.length - i))));
        files.push(tries.find(Boolean));
      }
    }
  } else if (/^(java|kt|kts|scala)$/.test(ext)) {
    for (const [, name] of all(text, /^[ \t]{0,9}import[ \t]{1,9}(?:static[ \t]{1,9})?([\w.]{1,250})/gm)) {
      const base = name.replace(/\./g, '/');
      // A static import names a member, so the class is one step up.
      files.push([base, dirOf(base)].flatMap((b) => ['java', 'kt', 'scala'].map((e) => bySuffix(project, `${b}.${e}`))).find(Boolean));
    }
  } else if (ext === 'rb') {
    for (const [, spec] of all(text, /\brequire_relative[ \t(]{1,9}['"]([^'"\n]{1,200})['"]/g)) {
      files.push([join(here, spec), `${join(here, spec)}.rb`].find((p) => project.paths.has(p)));
    }
  } else if (ext === 'php') {
    for (const [, name] of all(text, /^[ \t]{0,9}use[ \t]{1,9}([\w\\]{1,250})/gm)) {
      const parts = name.split('\\').filter(Boolean);
      if (parts.length > 1) files.push(bySuffix(project, `${parts.slice(-2).join('/')}.php`));
    }
  } else if (/^(c|h|cc|cpp|hpp|m)$/.test(ext)) {
    for (const [, spec] of all(text, /^[ \t]{0,9}#[ \t]{0,9}include[ \t]{0,9}"([^"\n]{1,200})"/gm)) {
      const near = join(here, spec);
      files.push(project.paths.has(near) ? near : bySuffix(project, join(spec)));
    }
  }
  return { files: [...new Set(files.filter((f): f is string => Boolean(f) && f !== path))], packages: [...new Set(packages)] };
}

/** How many imports stay within these files. */
function inside(files: string[], pairs: Array<[string, string]>) {
  const set = new Set(files);
  return pairs.filter(([a, b]) => set.has(a) && set.has(b)).length;
}

/**
 * Cuts the files into at most MAX_GROUPS groups by opening folders: the outer two levels first, so a
 * monorepo shows all its packages, then whichever hides the most imports inside itself.
 */
function group(files: string[], pairs: Array<[string, string]>, degree: Map<string, number>): Map<string, string[]> {
  if (files.length <= MAX_GROUPS) return new Map(files.map((f) => [f, [f]]));

  const isInner = (id: string) => Number(id.split('/').length > 1);
  // `closed` folders hold only the files directly inside them.
  let groups: Array<{ id: string; files: string[]; closed: boolean }> = [{ id: '', files, closed: false }];
  for (;;) {
    let split = false;
    for (const g of [...groups].filter((x) => !x.closed).sort((a, b) => isInner(a.id) - isInner(b.id) || inside(b.files, pairs) - inside(a.files, pairs))) {
      const parts = new Map<string, string[]>();
      for (const f of g.files) {
        const rest = f.slice(g.id ? g.id.length + 1 : 0);
        const id = rest.includes('/') ? join(g.id, rest.slice(0, rest.indexOf('/'))) : g.id;
        parts.set(id, [...(parts.get(id) ?? []), f]);
      }
      if (groups.length - 1 + parts.size > MAX_GROUPS) continue;
      groups = groups.filter((x) => x !== g);
      for (const [id, list] of parts) groups.push({ id, files: list, closed: id === g.id });
      split = true;
      break;
    }
    if (!split) break;
  }

  // A library is often one flat folder. Show its best-connected files on their own.
  const out = new Map(groups.map((g) => [g.id, g.files]));
  if (out.size < 7) {
    const [id, list] = [...out].sort((a, b) => b[1].length - a[1].length)[0];
    const top = [...list].sort((a, b) => (degree.get(b) ?? 0) - (degree.get(a) ?? 0)).slice(0, 12 - out.size);
    out.set(id, list.filter((f) => !top.includes(f)));
    if (!out.get(id)!.length) out.delete(id);
    for (const f of top) out.set(f, [f]);
  }
  return out;
}

export function buildCodeMap(allPaths: string[], contents: Map<string, string>, entryPoints: string[]): CodeMap | null {
  const usable = (p: string) => isSource(p) && !isTest(p) && !isIgnored(p);
  const project = describe(allPaths.filter((p) => !isIgnored(p)), contents);
  const read = [...contents].filter(([p]) => usable(p));

  const pairs: Array<[from: string, to: string]> = [];
  const packagesOf = new Map<string, string[]>();
  for (const [path, text] of read) {
    const found = importsOf(project, path, text);
    packagesOf.set(path, found.packages);
    for (const to of found.files) if (usable(to)) pairs.push([path, to]);
  }
  if (pairs.length === 0) return null;

  const degree = new Map<string, number>();
  const usedBy = new Map<string, number>();
  for (const [from, to] of pairs) {
    degree.set(from, (degree.get(from) ?? 0) + 1);
    degree.set(to, (degree.get(to) ?? 0) + 1);
    usedBy.set(to, (usedBy.get(to) ?? 0) + 1);
  }
  const groups = group([...new Set([...read.map(([p]) => p), ...pairs.map(([, to]) => to)])].sort(), pairs, degree);
  const groupOf = new Map([...groups].flatMap(([id, files]) => files.map((f) => [f, id] as const)));

  const counts = new Map<string, { from: string; to: string; count: number }>();
  for (const [a, b] of pairs) {
    const [from, to] = [groupOf.get(a)!, groupOf.get(b)!];
    if (from === to) continue;
    const key = `${from}\n${to}`;
    const link = counts.get(key) ?? { from, to, count: 0 };
    link.count += 1;
    counts.set(key, link);
  }
  const ranked = [...counts.values()].sort((a, b) => b.count - a.count || a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
  const links = ranked.slice(0, MAX_LINKS);

  const services = new Map<string, CodeMap['services'][number]>();
  for (const [path, packages] of packagesOf) {
    for (const pkg of packages) {
      const known = externalService(pkg);
      if (!known) continue;
      const service = services.get(known.name) ?? { ...known, usedBy: [] };
      const id = groupOf.get(path)!;
      if (!service.usedBy.includes(id)) service.usedBy.push(id);
      services.set(known.name, service);
    }
  }
  const shownServices = [...services.values()].sort((a, b) => b.usedBy.length - a.usedBy.length).slice(0, 8);

  const connected = new Set([...links.flatMap((l) => [l.from, l.to]), ...shownServices.flatMap((s) => s.usedBy)]);
  // A part that only uses itself, like a separate web app, still belongs on the map.
  for (const [id, files] of groups) if (!connected.has(id) && inside(files, pairs) > 0) connected.add(id);
  if (connected.size < 2) return null;
  const entries = new Set(entryPoints);
  return {
    groups: [...groups]
      .filter(([id]) => connected.has(id))
      .map(([id, files]) => ({
        id,
        files,
        // Something else importing it means it's a shared part, whatever its file is called.
        entry: files.some((f) => entries.has(f)) && !ranked.some((l) => l.to === id),
      })),
    links,
    services: shownServices,
    hubs: [...usedBy]
      .filter(([, n]) => n > 1)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 10)
      .map(([path, n]) => ({ path, usedBy: n })),
    filesRead: read.length,
    hiddenLinks: ranked.length - links.length,
  };
}
