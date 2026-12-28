import { Server as SocketIOServer, type ServerOptions } from 'socket.io';
import { Server as HttpServer } from 'http';
import { log } from './log';
import { prisma } from './prisma';
import { readTicket } from './ticket';

let io: SocketIOServer;

export function initSocket(
  httpServer: HttpServer,
  clientUrl: string,
  adapter?: ServerOptions['adapter']
): SocketIOServer {
  io = new SocketIOServer(httpServer, {
    ...(adapter ? { adapter } : {}),
    cors: {
      origin: clientUrl,
      methods: ['GET', 'POST'],
    },
  });

  io.use((socket, next) => {
    const userId = readTicket(socket.handshake.auth?.ticket);
    if (!userId) return next(new Error('unauthorized'));
    socket.data.userId = userId;
    next();
  });

  io.on('connection', (socket) => {
    const userId: string = socket.data.userId;
    /** Joins the room only if the lookup, which is limited to this user, finds something. */
    const joinIfOwned = async (room: string, find: () => Promise<unknown>) => {
      try {
        if (await find()) await socket.join(room);
      } catch (err) {
        log.error({ err, room }, 'could not join room');
      }
    };

    log.debug({ socketId: socket.id }, 'socket connected');

    socket.on('subscribe:run', (runId: unknown) => {
      if (typeof runId !== 'string') return;
      void joinIfOwned(`run:${runId}`, () =>
        prisma.pipelineRun.findFirst({ where: { id: runId, pipeline: { userId } }, select: { id: true } })
      );
    });

    socket.on('subscribe:pipeline', (pipelineId: unknown) => {
      if (typeof pipelineId !== 'string') return;
      void joinIfOwned(`pipeline:${pipelineId}`, () =>
        prisma.pipeline.findFirst({ where: { id: pipelineId, userId }, select: { id: true } })
      );
    });

    socket.on('disconnect', () => {
      log.debug({ socketId: socket.id }, 'socket disconnected');
    });
  });

  return io;
}

export function getIO(): SocketIOServer {
  if (!io) throw new Error('Socket.io not initialized');
  return io;
}

export function emitNodeStatus(
  runId: string,
  nodeId: string,
  status: string,
  data?: unknown
): void {
  if (!io) return;
  io.to(`run:${runId}`).emit('node:status', { runId, nodeId, status, data, ts: Date.now() });
}

export function emitRunStatus(
  pipelineId: string,
  runId: string,
  status: string,
  data?: unknown
): void {
  if (!io) return;
  io.to(`pipeline:${pipelineId}`).emit('run:status', { runId, status, data, ts: Date.now() });
}
