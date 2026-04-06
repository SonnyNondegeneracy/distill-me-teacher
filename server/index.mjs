/**
 * index.mjs — Express + WebSocket entry point for DistillMe Teacher
 *
 * No VRM assets, no livestream audio — teaching-focused server.
 */

import express from 'express';
import { createServer } from 'http';
import { join } from 'path';
import { existsSync } from 'fs';
import { loadSettings } from './config.mjs';
import { createApiRouter } from './api.mjs';
import { setupWebSocket } from './ws.mjs';

const PORT = process.env.PORT || 3002;

async function main() {
  await loadSettings();

  const app = express();
  app.use(express.json());

  // API routes
  app.use('/api', createApiRouter());

  // Blackboard images (served statically)
  const blackboardDir = join(process.cwd(), 'blackboard_output');
  app.use('/api/blackboard/images', express.static(blackboardDir));

  // SPA fallback (production)
  const distDir = join(process.cwd(), 'dist');
  if (existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => res.sendFile(join(distDir, 'index.html')));
  }

  const server = createServer(app);

  // WebSocket
  setupWebSocket(server);

  server.listen(PORT, () => {
    console.log(`[teacher] Server running on http://localhost:${PORT}`);
  });
}

main().catch(err => {
  console.error('Failed to start:', err);
  process.exit(1);
});
