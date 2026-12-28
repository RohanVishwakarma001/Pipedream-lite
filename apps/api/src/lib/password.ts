import { argon2, randomBytes, timingSafeEqual, type Argon2Parameters } from 'node:crypto';
import { verifyPassword as verifyScrypt } from 'better-auth/crypto';

// OWASP's recommended minimum for Argon2id: 19 MiB of memory, 2 passes, 1 lane.
const MEMORY = 19_456;
const PASSES = 2;
const LANES = 1;
const PREFIX = '$argon2id$';

const derive = (params: Argon2Parameters) =>
  new Promise<Buffer>((resolve, reject) =>
    argon2('argon2id', params, (err, key) => (err ? reject(err) : resolve(key)))
  );
const encode = (bytes: Buffer) => bytes.toString('base64').replace(/=+$/, '');

export async function hashPassword(password: string): Promise<string> {
  const nonce = randomBytes(16);
  const key = await derive({
    message: password.normalize('NFKC'), nonce, memory: MEMORY, passes: PASSES, parallelism: LANES, tagLength: 32,
  });
  return `${PREFIX}v=19$m=${MEMORY},t=${PASSES},p=${LANES}$${encode(nonce)}$${encode(key)}`;
}

/** Accounts made before Argon2id have Better Auth's scrypt hashes, which must keep working. */
export const isOldHash = (hash: string) => !hash.startsWith(PREFIX);

export async function verifyPassword({ hash, password }: { hash: string; password: string }): Promise<boolean> {
  if (isOldHash(hash)) return verifyScrypt({ hash, password });
  const match = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([^$]+)\$([^$]+)$/.exec(hash);
  if (!match) return false;
  const [, memory, passes, parallelism, nonce, key] = match;
  const expected = Buffer.from(key, 'base64');
  const actual = await derive({
    message: password.normalize('NFKC'),
    nonce: Buffer.from(nonce, 'base64'),
    memory: Number(memory),
    passes: Number(passes),
    parallelism: Number(parallelism),
    tagLength: expected.length,
  });
  return timingSafeEqual(actual, expected);
}
