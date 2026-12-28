import http from 'http';
import { CLIENT_URL } from './lib/env';
import { createApp } from './app';
import { initSocket } from './lib/socket';
import { startPipelineWorker } from './workers/pipelineWorker';

const PORT = parseInt(process.env.PORT || '4000');
const httpServer = http.createServer(createApp());

// Init Socket.io
initSocket(httpServer, CLIENT_URL);

// Start BullMQ worker
startPipelineWorker();

// Start server
httpServer.listen(PORT, () => {
  console.log(`\n  ✦ Pipedream-lite server running`);
  console.log(`  ➜  http://localhost:${PORT}`);
  console.log(`  ➜  WebSocket on same port`);
  console.log(`  ➜  Webhook endpoint: http://localhost:${PORT}/webhook/:key\n`);
});
