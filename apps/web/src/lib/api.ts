import type { Guide, GuideSummary } from '@/types';

/** Requests go to this site and next.config.js forwards them, so the session cookie is sent. */
function handleSignedOut(res: Response) {
  if (res.status !== 401) return;
  window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname)}`);
}

/** Long enough for a slow connection, short enough that a button never spins for ever. */
const TIMEOUT_MS = 30_000;

async function req<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    ...options,
  }).catch((err) => {
    throw err?.name === 'TimeoutError' ? new Error('The server took too long to answer. Try again.') : err;
  });
  if (!res.ok) {
    handleSignedOut(res);
    const body = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(body.error || `HTTP ${res.status}`);
  }
  return res.json();
}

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
    deploy: (id: string) => req<any>(`/api/pipelines/${id}/deploy`, { method: 'POST' }),
    rollback: (id: string, versionId: string) =>
      req<any>(`/api/pipelines/${id}/rollback/${versionId}`, { method: 'POST' }),
    versions: (id: string) => req<any[]>(`/api/pipelines/${id}/versions`),
    runs: (id: string, page = 1) => req<any>(`/api/pipelines/${id}/runs?page=${page}&limit=20`),
    run: (id: string, runId: string) => req<any>(`/api/pipelines/${id}/runs/${runId}`),
    test: (id: string, payload: any) =>
      req<any>(`/api/pipelines/${id}/test`, { method: 'POST', body: JSON.stringify({ payload }) }),
    export: async (id: string, name: string) => {
      const res = await fetch(`/api/pipelines/${id}/export`, { method: 'POST' });
      const blob = await res.blob();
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
