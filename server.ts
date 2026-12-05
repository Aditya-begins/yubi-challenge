import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createApiRouter } from './src/server/routes.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const HOST = process.env.HOST || '0.0.0.0';
  const PORT = Number(process.env.PORT) || 3000;
  const isProduction =
    process.env.NODE_ENV === 'production' || process.argv.includes('--prod');
  const loadSampleDataOnStartup = process.env.LOAD_SAMPLE_DATA_ON_STARTUP !== 'false';

  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  // Lightweight structured API request logger
  app.use('/api', (req, res, next) => {
    const startedAt = Date.now();
    res.on('finish', () => {
      const durationMs = Date.now() - startedAt;
      console.info(`[YubiMM API] ${req.method} ${req.originalUrl} -> ${res.statusCode} (${durationMs}ms)`);
    });
    next();
  });

  app.use('/api', createApiRouter({ loadSampleDataOnStartup }));

  // Structured JSON 404 for unknown API paths
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found' });
  });

  // Safe JSON error handler for malformed JSON bodies or internal API errors
  app.use(
    (
      err: Error & { status?: number; type?: string },
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (req.path.startsWith('/api')) {
        const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
        const message =
          err.type === 'entity.parse.failed'
            ? 'Malformed JSON request body.'
            : status < 500
              ? err.message
              : 'Internal server error.';
        res.status(status).json({ error: message });
        return;
      }
      next(err);
    }
  );

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, HOST, () => {
    console.info(
      `[YubiMM] Server listening on http://${HOST}:${PORT} (${isProduction ? 'production' : 'development'}, sampleData=${loadSampleDataOnStartup ? 'enabled' : 'disabled'})`
    );
  });

  const shutdown = (signal: string) => {
    console.info(`[YubiMM] Received ${signal}; shutting down gracefully...`);
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('[YubiMM] Fatal server startup error:', err);
  process.exit(1);
});
