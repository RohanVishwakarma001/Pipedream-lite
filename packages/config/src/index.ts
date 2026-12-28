import { z } from 'zod';

const port = z.coerce.number().int().min(1).max(65535);

/** Reusable pieces. Each app composes only what it needs, so the sandbox never asks for secrets. */
export const envFields = {
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  /** Where BullMQ keeps its jobs. Redis in production; a Postgres URL also works for local development. */
  QUEUE_URL: z.url({ protocol: /^(rediss?|postgres(ql)?)$/ }),
  PORT: port.default(4000),
  /** "k1:<base64 of 32 bytes>[,k2:...]" */
  ENCRYPTION_KEYS: z.string().min(1),
  ENCRYPTION_CURRENT_KEY: z.string().min(1),
} as const;

/** Parses env once at startup. Errors name the variable but never print its value. */
export function parseEnv<S extends z.ZodRawShape>(
  shape: S,
  source: Record<string, string | undefined> = process.env,
): z.infer<z.ZodObject<S>> {
  const result = z.object(shape).safeParse(source);
  if (!result.success) {
    const names = [...new Set(result.error.issues.map((i) => i.path.join('.')))];
    throw new Error(`Missing or invalid environment variables: ${names.join(', ')}`);
  }
  return result.data;
}
