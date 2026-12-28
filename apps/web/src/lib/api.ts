import type { Guide, GuideSummary } from '@/types';

/** Requests go to this site and next.config.js forwards them, so the session cookie is sent. */
function handleSignedOut(res: Response) {
  if (res.status !== 401) return;
  window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname)}`);
}

/** Long enough for a slow connection, short enough that a button never spins for ever. */
const TIMEOUT_MS = 30_000;

const isTimeout = (err: any) => err?.name === 'TimeoutError';

async function send<T>(path: string, options: RequestInit | undefined, read: (res: Response) => Promise<T>): Promise<T> {
  try {
    const res = await fetch(path, { signal: AbortSignal.timeout(TIMEOUT_MS), ...options });
    if (!res.ok) {
      handleSignedOut(res);
      const body = await res.json().catch((err) => {
        if (isTimeout(err)) throw err;
        return { error: res.statusText };
      });
      throw new Error(body.error || `HTTP ${res.status}`);
    }
    return await read(res);
  } catch (err) {
    // The request may still have worked, so don't suggest simply sending it again.
    if (isTimeout(err)) throw new Error('The server took too long to answer. Check whether it worked before trying again.');
    throw err;
  }
}

const req = <T>(path: string, options?: RequestInit) =>
  send<T>(path, { ...options, headers: { 'Content-Type': 'application/json', ...options?.headers } }, (res) => res.json());

export const api = {
  guides: {
    list: () => req<GuideSummary[]>('/api/guides'),
    get: (id: string) => req<Guide>(`/api/guides/${id}`),
    create: (url: string) => req<GuideSummary>('/api/guides', { method: 'POST', body: JSON.stringify({ url }) }),
    delete: (id: string) => req<{ success: true }>(`/api/guides/${id}`, { method: 'DELETE' }),
  },
  pipelines: {
    list: () => req<any[]>('/api/pipelines'),
    get: (id: string) => req<any>(`/api/pipelines/${id}`),
    create: (data: any) => req<any>('/api/pipelines', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: string, data: any) => req<any>(`/api/pipelines/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: string) => req<any>(`/api/pipelines/${id}`, { method: 'DELETE' }),
    /** Deploys the latest version unless told which. */
    deploy: (id: string, versionId?: string) =>
      req<any>(`/api/pipelines/${id}/deploy`, { method: 'POST', body: JSON.stringify({ versionId }) }),
    rollback: (id: string, versionId: string) =>
      req<any>(`/api/pipelines/${id}/rollback/${versionId}`, { method: 'POST' }),
    versions: (id: string) => req<any[]>(`/api/pipelines/${id}/versions`),
    runs: (id: string, page = 1) => req<any>(`/api/pipelines/${id}/runs?page=${page}&limit=20`),
    run: (id: string, runId: string) => req<any>(`/api/pipelines/${id}/runs/${runId}`),
    /** Sending the same key again returns the first run instead of starting another. */
    test: (id: string, payload: any, key: string) =>
      req<any>(`/api/pipelines/${id}/test`, {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: JSON.stringify({ payload }),
      }),
    export: async (id: string, name: string) => {
      const blob = await send(`/api/pipelines/${id}/export`, { method: 'POST' }, (res) => res.blob());
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${name.replace(/\s+/g, '-')}.js`;
      a.click();
      URL.revokeObjectURL(url);
    },
    stats: (id: string) => req<any>(`/api/pipelines/${id}/stats`),
  },
};
