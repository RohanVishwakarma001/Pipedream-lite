'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { io, Socket } from 'socket.io-client';
import type { LiveNodeStatus } from '@/types';

const WS_URL = process.env.NEXT_PUBLIC_WS_URL || 'http://localhost:4000';

let sharedSocket: Socket | null = null;

function getSocket(): Socket {
  if (sharedSocket) return sharedSocket;
  const socket = io(WS_URL, {
    transports: ['websocket', 'polling'],
    // Runs on every (re)connect. Tickets last a minute, so each connection gets a new one.
    auth: (send) => {
      fetch('/api/socket-ticket')
        .then((res) => (res.ok ? res.json() : {}))
        .then(send, () => send({}));
    },
  });
  // Socket.io retries lost connections itself, but gives up when the server refuses one.
  socket.on('connect_error', () => {
    if (!socket.active) setTimeout(() => socket.connect(), 5000);
  });
  sharedSocket = socket;
  return socket;
}

/** Subscribes now and after every reconnect, because the server forgets rooms when a socket drops. */
function subscribe(socket: Socket, event: string, id: string) {
  const join = () => socket.emit(event, id);
  if (socket.connected) join();
  socket.on('connect', join);
  return () => socket.off('connect', join);
}

export function useRunSocket(
  runId: string | null,
  onNodeStatus: (evt: LiveNodeStatus) => void,
  onRunStatus?: (evt: { runId: string; status: string }) => void
) {
  const cbRef = useRef(onNodeStatus);
  cbRef.current = onNodeStatus;
  const runCbRef = useRef(onRunStatus);
  runCbRef.current = onRunStatus;

  useEffect(() => {
    if (!runId) return;
    const socket = getSocket();

    const unsubscribe = subscribe(socket, 'subscribe:run', runId);

    const handleNode = (evt: LiveNodeStatus) => cbRef.current(evt);
    const handleRun = (evt: any) => runCbRef.current?.(evt);

    socket.on('node:status', handleNode);
    socket.on('run:status', handleRun);

    return () => {
      unsubscribe();
      socket.off('node:status', handleNode);
      socket.off('run:status', handleRun);
    };
  }, [runId]);
}

export function usePipelineSocket(
  pipelineId: string | null,
  onRunStatus?: (evt: any) => void
) {
  const cbRef = useRef(onRunStatus);
  cbRef.current = onRunStatus;

  useEffect(() => {
    if (!pipelineId) return;
    const socket = getSocket();

    const unsubscribe = subscribe(socket, 'subscribe:pipeline', pipelineId);

    const handleRun = (evt: any) => cbRef.current?.(evt);
    socket.on('run:status', handleRun);

    return () => {
      unsubscribe();
      socket.off('run:status', handleRun);
    };
  }, [pipelineId]);
}
