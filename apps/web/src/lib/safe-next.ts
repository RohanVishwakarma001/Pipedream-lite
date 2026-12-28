/** Only follows paths within the app, so a crafted link can't send someone to another site. */
export function safeNext(next: unknown): string {
  return typeof next === 'string' && /^\/(pipelines|guides)(\/[\w-]+)*$/.test(next) ? next : '/pipelines';
}
