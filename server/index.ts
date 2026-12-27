import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import { CONFIG, getActiveLlmMode } from './config.js';
import { seedDatabase } from './seed.js';
import { apiRouter } from './routes/api.js';
import { handleMcpHttpRequest } from './mcp/server.js';
import { startOrderSimulator } from './services/simulator.js';

export function createApp() {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  // Mount Twiggy Commerce REST API
  app.use('/api', apiRouter);

  // Mount Twiggy Streamable HTTP MCP Server at /mcp
  app.all('/mcp', (req, res) => {
    void handleMcpHttpRequest(req, res);
  });

  // Serve built frontend in production
  const clientDist = path.resolve(process.cwd(), 'dist/client');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get(/^(?!\/api|\/mcp).*/, (_req, res) => {
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  return app;
}

export function startServer(port = CONFIG.port) {
  const seed = seedDatabase();
  startOrderSimulator();
  const app = createApp();
  const server = app.listen(port, () => {
    const llm = getActiveLlmMode();
    console.log(`Twiggy Genie listening on http://localhost:${port}`);
    console.log(`  Commerce API: http://localhost:${port}/api`);
    console.log(`  MCP Endpoint: http://localhost:${port}/mcp (Streamable HTTP, Bearer Auth)`);
    console.log(`  Genie Agent:  ${llm.provider} (${llm.model})`);
    if (seed.restaurantsSeeded > 0) {
      console.log(
        `  Seeded: ${seed.restaurantsSeeded} restaurants, ${seed.dishesSeeded} dishes (${seed.injectionsFlagged} prompt injections sanitized)`
      );
    }
  });
  return server;
}

// Only start automatically when executed directly
if (process.env.TWIGGY_NO_AUTOSTART !== '1') {
  startServer();
}
