import { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { GUIDES_PER_DAY } from '../lib/env';
import { prisma } from '../lib/prisma';
import { forget, lock } from '../lib/kv';
import { log } from '../lib/log';
import { isGuideQueued, queueGuide, QueueDownError } from '../lib/queue';
import { limitUser, requireUser } from '../lib/session';
import { STALE_MS } from '../services/codeGuide';
import { parseRepoUrl } from '../services/codeGuide/github';

const router = Router();
router.use(requireUser, limitUser);

const UNAVAILABLE = 'Guides are unavailable right now. Try again in a moment.';

const LIST_FIELDS = {
  id: true, owner: true, repo: true, status: true, note: true, createdAt: true, updatedAt: true,
} as const;

/** A guide still "running" long after its last save was cut off by a restart, unless it is waiting its turn. */
async function settle<T extends { id: string; status: string; note: string | null; updatedAt: Date }>(guide: T): Promise<T> {
  const running = guide.status === 'READING' || guide.status === 'EXPLAINING';
  if (!running || Date.now() - guide.updatedAt.getTime() < STALE_MS) return guide;
  if (await isGuideQueued(guide.id)) return guide;
  return { ...guide, status: 'FAILED', note: 'The server restarted before this finished. Make the guide again.' };
}

router.get('/', async (_req, res) => {
  try {
    const guides = await prisma.codeGuide.findMany({
      where: { userId: res.locals.userId, deletedAt: null },
      select: LIST_FIELDS,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json(await Promise.all(guides.map(settle)));
  } catch {
    res.status(500).json({ error: 'Failed to load guides' });
  }
});

router.post('/', async (req, res) => {
  const body = z.object({ url: z.string().max(300) }).safeParse(req.body);
  const ref = body.success ? parseRepoUrl(body.data.url) : null;
  if (!ref) {
    return res.status(400).json({ error: 'Enter a GitHub repository link, like https://github.com/pallets/flask.' });
  }

  const userId: string = res.locals.userId;
  const busy = { error: 'One of your guides is still being made. Wait for it to finish.' };
  // Held between the checks and the insert, so parallel requests can't skip the limit.
  const lockKey = `guide-start:${userId}`;
  try {
    if (!(await lock(lockKey, 30_000))) return res.status(409).json(busy);
  } catch {
    // Without Redis there is no lock, and no queue either.
    return res.status(503).json({ error: UNAVAILABLE });
  }
  try {
    const today = await prisma.codeGuide.findMany({
      where: { userId, createdAt: { gt: new Date(Date.now() - 24 * 60 * 60_000) } },
      select: { ...LIST_FIELDS, deletedAt: true },
    });
    if ((await Promise.all(today.map(settle))).some((g) => !g.deletedAt && (g.status === 'READING' || g.status === 'EXPLAINING'))) {
      return res.status(409).json(busy);
    }
    // Failed attempts cost nothing, so they don't count.
    if (today.filter((g) => g.status !== 'FAILED').length >= GUIDES_PER_DAY) {
      return res.status(429).json({ error: `You can make ${GUIDES_PER_DAY} guides a day. Try again tomorrow.` });
    }

    const guide = await prisma.codeGuide.create({ data: { userId, ...ref }, select: LIST_FIELDS });
    try {
      await queueGuide({ id: guide.id, ref });
    } catch (err) {
      // Matches only if no worker has claimed it. After this none can, even if the job did reach Redis.
      const { count } = await prisma.codeGuide.updateMany({
        where: { id: guide.id, status: 'READING', updatedAt: guide.updatedAt },
        data: { status: 'FAILED', note: 'The server couldn’t start this guide. Make it again in a moment.' },
      });
      if (count > 0) throw err;
    }
    res.status(201).json(guide);
  } catch (err) {
    log.error({ err }, 'could not start guide');
    if (err instanceof QueueDownError) {
      return res.status(503).json({ error: UNAVAILABLE });
    }
    res.status(500).json({ error: 'Could not start the guide' });
  } finally {
    await forget(lockKey);
  }
});

router.get('/:id', async (req, res) => {
  try {
    const guide = await prisma.codeGuide.findFirst({
      where: { id: req.params.id, userId: res.locals.userId, deletedAt: null },
      select: { ...LIST_FIELDS, facts: true, explanation: true, filesRead: true },
    });
    if (!guide) return res.status(404).json({ error: 'Guide not found' });
    res.json(await settle(guide));
  } catch {
    res.status(500).json({ error: 'Failed to load the guide' });
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const { count } = await prisma.codeGuide.updateMany({
      where: { id: req.params.id, userId: res.locals.userId, deletedAt: null },
      data: { deletedAt: new Date(), filesRead: [], facts: Prisma.DbNull, explanation: Prisma.DbNull },
    });
    if (!count) return res.status(404).json({ error: 'Guide not found' });
    res.json({ success: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete the guide' });
  }
});

export default router;
