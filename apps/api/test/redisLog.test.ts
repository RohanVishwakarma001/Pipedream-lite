import net, { type AddressInfo } from 'node:net';
import { pino } from 'pino';
import { expect, it, vi } from 'vitest';

it('keeps the password out of the log when Redis rejects it', async () => {
  // Speaks just enough of the Redis protocol to refuse every command.
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('data', (data) => {
      for (const _ of data.toString().match(/^\*\d+/gm) ?? []) socket.write('-WRONGPASS invalid username-password pair\r\n');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  process.env.LOG_LEVEL = 'info';
  process.env.BETTER_AUTH_SECRET = 'test-secret-that-is-at-least-32-characters';
  process.env.REDIS_URL = `redis://:not-for-logs@127.0.0.1:${(server.address() as AddressInfo).port}`;

  const { log } = await import('../src/lib/log');
  // The stream gets the finished JSON lines, exactly as they would be stored.
  const lines: string[] = [];
  vi.spyOn((log as any)[pino.symbols.streamSym], 'write').mockImplementation(((line: string) => lines.push(line)) as never);
  const { redis, failFastRedis } = await import('../src/lib/redis');
  const errors: unknown[] = [];
  redis.on('error', (err) => errors.push(err));

  try {
    await vi.waitFor(() => expect(lines.filter((l) => l.includes('WRONGPASS')).length).toBeGreaterThanOrEqual(2), 5_000);
    // The error itself does carry the password, so this really tests the logger.
    expect(JSON.stringify(errors)).toContain('not-for-logs');
    expect(lines.join('')).not.toContain('not-for-logs');
  } finally {
    redis.disconnect();
    failFastRedis.disconnect();
    for (const s of sockets) s.destroy();
    server.close();
  }
});
