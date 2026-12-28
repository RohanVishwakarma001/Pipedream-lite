import { GITHUB_TOKEN } from '../../lib/env';

/** An error whose message is safe and useful to show to the user. */
export class GuideError extends Error {}

export interface RepoRef {
  owner: string;
  repo: string;
}

export interface RepoFile {
  path: string;
  size: number;
}

export interface Snapshot {
  owner: string;
  repo: string;
  description: string | null;
  homepage: string | null;
  license: string | null;
  branch: string;
  commit: string;
  committedAt: string | null;
  languages: Record<string, number>;
  files: RepoFile[];
  /** GitHub stops listing files in very large repositories. */
  incomplete: boolean;
}

/** Accepts a GitHub web or git address, or plain `owner/repo`. Returns null for anything else. */
export function parseRepoUrl(input: string): RepoRef | null {
  const text = input.trim();
  const match =
    /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s]+)\/([^/\s?#]+)(?:[/?#].*)?$/i.exec(text) ??
    /^(?:ssh:\/\/)?git@github\.com[:/]([^/\s]+)\/([^/\s]+)$/i.exec(text) ??
    /^([^/\s:]+)\/([^/\s?#]+)$/.exec(text);
  if (!match) return null;
  const owner = match[1];
  const repo = match[2].replace(/\.git$/i, '');
  // GitHub's own naming rules. They also keep both parts safe to place in a URL.
  if (!/^[a-z\d](?:[a-z\d-]{0,38})$/i.test(owner)) return null;
  if (!/^[\w.-]{1,100}$/.test(repo) || /^\.+$/.test(repo)) return null;
  return { owner, repo };
}

const NOT_FOUND = 'No public repository at that address. Check the link; private repositories aren’t supported.';

async function get(path: string): Promise<any> {
  const res = await fetch(`https://api.github.com${path}`, {
    headers: {
      accept: 'application/vnd.github+json',
      'user-agent': 'pipedream-lite',
      'x-github-api-version': '2022-11-28',
      ...(GITHUB_TOKEN ? { authorization: `Bearer ${GITHUB_TOKEN}` } : {}),
    },
    signal: AbortSignal.timeout(30_000),
  }).catch(() => {
    throw new GuideError('GitHub didn’t answer. Try again in a moment.');
  });
  if (res.ok) return res.json();

  if (res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0')) {
    const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000;
    const minutes = Math.max(1, Math.ceil((reset - Date.now()) / 60_000));
    throw new GuideError(
      `This server has used up its GitHub requests for now. Try again in ${reset ? `${minutes} min` : 'a while'}.`
    );
  }
  if (res.status === 404 || res.status === 451) throw new GuideError(NOT_FOUND);
  if (res.status === 409) throw new GuideError('That repository is empty.');
  throw new GuideError(`GitHub answered with an error (${res.status}). Try again in a moment.`);
}

export async function fetchSnapshot(ref: RepoRef): Promise<Snapshot> {
  const info = await get(`/repos/${ref.owner}/${ref.repo}`);
  // The server's token may see private code that the person asking may not.
  if (info.private !== false) throw new GuideError(NOT_FOUND);

  const base = `/repos/${info.owner.login}/${info.name}`;
  const [head, languages] = await Promise.all([
    get(`${base}/commits/${encodeURIComponent(info.default_branch)}`),
    get(`${base}/languages`),
  ]);
  const tree = await get(`${base}/git/trees/${head.sha}?recursive=1`);

  return {
    owner: info.owner.login,
    repo: info.name,
    description: info.description ?? null,
    homepage: info.homepage || null,
    license: info.license?.spdx_id && info.license.spdx_id !== 'NOASSERTION' ? info.license.spdx_id : null,
    branch: info.default_branch,
    commit: head.sha,
    committedAt: head.commit?.committer?.date ?? null,
    languages,
    files: tree.tree
      .filter((e: any) => e.type === 'blob' && e.mode !== '120000')
      .map((e: any) => ({ path: e.path, size: e.size ?? 0 })),
    incomplete: Boolean(tree.truncated),
  };
}

/** Reads files at the snapshot's commit. Ones that can't be read are left out. */
export async function fetchFiles(snap: Snapshot, paths: string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const queue = [...paths];
  const worker = async () => {
    for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
      const url = `https://raw.githubusercontent.com/${snap.owner}/${snap.repo}/${snap.commit}/${path
        .split('/')
        .map(encodeURIComponent)
        .join('/')}`;
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
        if (!res.ok) continue;
        const text = await res.text();
        if (!text.includes('\0')) found.set(path, text);
      } catch {
        // One missing file shouldn't sink the guide.
      }
    }
  };
  await Promise.all(Array.from({ length: 10 }, worker));
  // Keep the order they were asked for, not the order they arrived.
  return new Map(paths.filter((p) => found.has(p)).map((p) => [p, found.get(p)!]));
}
