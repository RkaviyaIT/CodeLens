import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { config } from './config.js';
import { createApiRouter } from './routes/repoRoutes.js';

export function createApp(): express.Express {
  const app = express();

  app.use(
    helmet({
      contentSecurityPolicy: false,
    })
  );
  app.use(
    cors({
      origin: config.corsOrigin.split(',').map((s) => s.trim()),
      credentials: false,
    })
  );
  app.use(express.json({ limit: '2mb' }));

  app.use('/api', createApiRouter());

  // Serve built client assets if present in production
  const clientDist = path.resolve(process.cwd(), '../client/dist');
  if (config.nodeEnv === 'production' && fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  // Error handler (including multer upload size errors)
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      void _next;
      const msg = err instanceof Error ? err.message : 'Internal server error';
      const status = msg.includes('File too large') ? 413 : 500;
      res.status(status).json({ error: msg });
    }
  );

  return app;
}
