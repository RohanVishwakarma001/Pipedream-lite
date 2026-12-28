import type { RepoFile } from './github';

const SKIP_DIR =
  /(^|\/)(node_modules|vendor|third_party|dist|build|out|target|coverage|\.git|\.next|\.venv|venv|__pycache__|__snapshots__|\.yarn|\.idea)\//i;
const SKIP_FILE =
  /(\.min\.(js|css)|\.map|\.snap|\.lock|-lock\.(json|yaml)|\.lockb|go\.sum|npm-shrinkwrap\.json)$/i;
const SECRET = /(^|\/)(\.env(\.(?!example$|sample$|template$)[^/]*)?|id_[a-z\d]+|[^/]*\.(pem|key|p12|pfx|keystore))$/i;
const SOURCE =
  /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|vue|svelte|astro|py|rb|go|rs|java|kt|kts|scala|cs|fs|php|swift|m|c|h|cc|cpp|hpp|ex|exs|erl|clj|dart|lua|r|jl|hs|ml|sh|sql|prisma|graphql|proto|tf)$/i;
const TEST = /(^|\/)(tests?|__tests__|spec|e2e|fixtures?|examples?|benchmarks?)\/|[._-](test|spec)\.[a-z]+$|_test\.go$/i;

export const MANIFEST =
  /(^|\/)(package\.json|requirements[^/]*\.txt|pyproject\.toml|Pipfile|setup\.py|go\.mod|Cargo\.toml|Gemfile|composer\.json|pom\.xml|build\.gradle(\.kts)?|[^/]+\.csproj|pubspec\.yaml|mix\.exs)$/;
const INFRA =
  /(^|\/)(Dockerfile|docker-compose[^/]*\.ya?ml|compose[^/]*\.ya?ml|Makefile|justfile|Procfile|serverless\.ya?ml|vercel\.json|turbo\.json|pnpm-workspace\.yaml)$|^\.github\/workflows\/[^/]+\.ya?ml$/;
export const ENV_EXAMPLE = /(^|\/)\.env\.(example|sample|template)$/i;
export const DOC = /(^|\/)(README|CONTRIBUTING|ARCHITECTURE|DEVELOPMENT|HACKING|DESIGN)[^/]*\.(md|mdx|rst|txt)$|^docs?\/[^/]+\.mdx?$/i;
const ENTRY =
  /(^|\/)(index|main|app|server|cli|manage|wsgi|asgi|program|lib|mod|__main__|routes|urls|schema|models?)\.[a-z]+$/i;
const CORE = /(^|\/)(routes?|controllers?|services?|handlers?|api|core|engine|workers?|models?|domain|lib|cmd|internal)\//i;

export const isIgnored = (path: string) => SKIP_DIR.test(`${path}`) || SKIP_FILE.test(path);
export const isSource = (path: string) => SOURCE.test(path);
export const isTest = (path: string) => TEST.test(path);
export const isEntry = (path: string) => ENTRY.test(path) && SOURCE.test(path) && !isTest(path) && !isIgnored(path);
export const depthOf = (path: string) => path.split('/').length - 1;

function score({ path, size }: RepoFile, repo: string): number {
  const depth = depthOf(path);
  let base: number;
  if (/^README[^/]*$/i.test(path)) return 1000;
  if (MANIFEST.test(path)) base = 900;
  else if (ENV_EXAMPLE.test(path)) base = 800;
  else if (DOC.test(path)) base = 640;
  else if (path.startsWith('.github/')) base = INFRA.test(path) ? 330 : 0;
  else if (INFRA.test(path)) base = 620;
  else if (!SOURCE.test(path)) return 0;
  else if (ENTRY.test(path)) base = 760;
  else if (CORE.test(path)) base = 560;
  else base = 400;
  // The heart of a library is often one big file, sometimes named after the project.
  if (path.replace(/^.*\/|\.[^.]+$/g, '').toLowerCase() === repo.toLowerCase()) base += 200;
  if (base > 0) base += Math.min(90, size / 500);
  if (isTest(path)) base -= 350;
  return base > 0 ? Math.max(1, base - depth * 30) : 0;
}

const MAX_FILE = 90_000;
/** What the AI reads. Bounded by cost. */
const FOR_AI = { total: 260_000, files: 120 };
/** What the code map and other facts are drawn from. Bounded only by download time. */
export const FOR_FACTS = { total: 2_500_000, files: 450 };
const MAX_PER_FOLDER = 10;

/**
 * Picks the files most likely to explain the project, best first. Skips anything that could hold a
 * secret. Each folder gets a limited share first, so that one large directory can't crowd out the
 * rest; whatever room is left then goes to the next best files anywhere.
 */
export function selectFiles(files: RepoFile[], repo: string, max = FOR_AI): string[] {
  const ranked = files
    .filter((f) => f.size > 0 && f.size <= MAX_FILE && !isIgnored(f.path) && !SECRET.test(f.path))
    .map((f) => ({ ...f, score: score(f, repo) }))
    .filter((f) => f.score > 0)
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));

  const perFolder = new Map<string, number>();
  const picked = new Set<string>();
  let total = 0;
  for (const limit of [MAX_PER_FOLDER, Infinity]) {
    for (const f of ranked) {
      if (picked.size >= max.files) break;
      const folder = f.path.slice(0, f.path.lastIndexOf('/') + 1);
      const used = perFolder.get(folder) ?? 0;
      if (picked.has(f.path) || used >= limit || total + f.size > max.total) continue;
      perFolder.set(folder, used + 1);
      picked.add(f.path);
      total += f.size;
    }
  }
  return ranked.filter((f) => picked.has(f.path)).map((f) => f.path);
}
