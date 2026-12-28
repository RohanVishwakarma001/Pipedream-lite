import { ANTHROPIC_API_KEY } from '../../lib/env';
import { log } from '../../lib/log';
import { prisma } from '../../lib/prisma';
import { explain } from './explain';
import { collectFacts } from './facts';
import { fetchFiles, fetchSnapshot, GuideError, type RepoRef } from './github';
import { FOR_FACTS, selectFiles } from './select';

/** Longer than any real run. Past this, the server must have restarted partway through. */
export const STALE_MS = 12 * 60_000;

/** Builds a guide, saving after each stage so the page can show the facts while the AI is writing. */
export async function buildGuide(id: string, ref: RepoRef): Promise<void> {
  const save = (data: Parameters<typeof prisma.codeGuide.updateMany>[0]['data']) =>
    // updateMany, because the guide may have been deleted while this was running.
    prisma.codeGuide.updateMany({ where: { id, deletedAt: null }, data });

  try {
    const snap = await fetchSnapshot(ref);
    const forAi = new Set(selectFiles(snap.files, snap.repo));
    const all = await fetchFiles(snap, [...new Set([...forAi, ...selectFiles(snap.files, snap.repo, FOR_FACTS)])]);
    const facts = collectFacts(snap, all);
    const contents = new Map([...all].filter(([path]) => forAi.has(path)));
    const found = { owner: snap.owner, repo: snap.repo, facts: facts as never };

    if (!ANTHROPIC_API_KEY) {
      await save({ ...found, status: 'READY', note: 'AI is off on this server, so this guide lists facts only.' });
      return;
    }
    const { count } = await save({ ...found, status: 'EXPLAINING', filesRead: [...contents.keys()] });
    if (count === 0) return;

    try {
      const explanation = await explain(snap, facts, contents);
      await save({ status: 'READY', explanation: explanation as never });
    } catch (err) {
      if (!(err instanceof GuideError)) throw err;
      await save({ status: 'READY', note: err.message });
    }
  } catch (err) {
    if (!(err instanceof GuideError)) log.error({ err, guideId: id }, 'guide failed');
    await save({
      status: 'FAILED',
      note: err instanceof GuideError ? err.message : 'Something went wrong while reading that repository.',
    }).catch((e) => log.error({ err: e, guideId: id }, 'could not save guide failure'));
  }
}
