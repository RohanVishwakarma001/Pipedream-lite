import { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { GUIDES_PER_DAY } from '../lib/env';
import { prisma } from '../lib/prisma';
import { requireUser } from '../lib/session';
import { buildGuide, STALE_MS } from '../services/codeGuide';
import { parseRepoUrl } from '../services/codeGuide/github';

const router = Router();
router.use(requireUser);

const LIST_FIELDS = {
  id: true, owner: true, repo: true, status: true, note: true, createdAt: true, updatedAt: true,
} as const;

/** A guide still "running" long after its last save was cut off by a restart. */
function settle<T extends { status: string; note: string | null; updatedAt: Date }>(guide: T): T {
  const running = guide.status === 'READING' || guide.status === 'EXPLAINING';
  if (!running || Date.now() - guide.updatedAt.getTime() < STALE_MS) return guide;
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
    res.json(guides.map(settle));
  } catch {
    res.status(500).json({ error: 'Failed to load guides' });
  }
});

/** Users whose request is between its checks and its insert, so parallel requests can't skip the limit. */
const starting = new Set<string>();

router.post('/', async (req, res) => {
  const body = z.object({ url: z.string().max(300) }).safeParse(req.body);
  const ref = body.success ? parseRepoUrl(body.data.url) : null;
  if (!ref) {
    return res.status(400).json({ error: 'Enter a GitHub repository link, like https://github.com/pallets/flask.' });
  }

  const userId: string = res.locals.userId;
  const busy = { error: 'One of your guides is still being made. Wait for it to finish.' };
  if (starting.has(userId)) return res.status(409).json(busy);
  starting.add(userId);
  try {
    const today = await prisma.codeGuide.findMany({
      where: { userId, createdAt: { gt: new Date(Date.now() - 24 * 60 * 60_000) } },
      select: { ...LIST_FIELDS, deletedAt: true },
    });
    if (today.map(settle).some((g) => !g.deletedAt && (g.status === 'READING' || g.status === 'EXPLAINING'))) {
      return res.status(409).json(busy);
    }
    // Failed attempts cost nothing, so they don't count.
    if (today.filter((g) => g.status !== 'FAILED').length >= GUIDES_PER_DAY) {
      return res.status(429).json({ error: `You can make ${GUIDES_PER_DAY} guides a day. Try again tomorrow.` });
    }

    const guide = await prisma.codeGuide.create({ data: { userId, ...ref }, select: LIST_FIELDS });
    void buildGuide(guide.id, ref);
    res.status(201).json(guide);
  } catch (err) {
    console.error('[Guide] Could not start:', err);
    res.status(500).json({ error: 'Could not start the guide' });
  } finally {
    starting.delete(userId);
  }
});

router.get('/:id', async (req, res) => {
  try {
    const guide = await prisma.codeGuide.findFirst({
      where: { id: req.params.id, userId: res.locals.userId, deletedAt: null },
      select: { ...LIST_FIELDS, facts: true, explanation: true, filesRead: true },
    });
    if (!guide) return res.status(404).json({ error: 'Guide not found' });
    res.json(settle(guide));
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
