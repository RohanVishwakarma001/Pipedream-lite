/**
 * Gives every pipeline without an owner to one account.
 * Run once after adding accounts to a database that already had pipelines:
 *   pnpm --filter @app/api claim-pipelines you@example.com
 */
import 'dotenv/config';
import { prisma } from '../lib/prisma';

async function main() {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email) throw new Error('Pass the email of the account that should own them.');

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) throw new Error(`No account uses ${email}. Sign up first, then run this again.`);

  const { count } = await prisma.pipeline.updateMany({
    where: { userId: null },
    data: { userId: user.id },
  });
  console.log(`${count} pipeline(s) now belong to ${email}.`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
