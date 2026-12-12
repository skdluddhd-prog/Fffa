import 'dotenv/config';
import express from 'express';
import path from 'path';
import {fileURLToPath} from 'url';
import {aiRouter} from './server/aiRouter.ts';
import {authRouter} from './server/auth/authRouter.ts';
import {brainRouter} from './server/brain/brainRouter.ts';
import {hydrateEvolveStore} from './server/db/evolveStore.ts';
import {evolveRouter} from './server/evolve/evolveRouter.ts';
import {forgeRouter} from './server/forge/forgeRouter.ts';
import {flowsRouter} from './server/flows/flowsRouter.ts';
import {orchestratorRouter} from './server/orchestrator/orchestratorRouter.ts';
import {startOrchestratorRetryScheduler} from './server/orchestrator/orchestratorService.ts';
import {researchRouter} from './server/research/researchRouter.ts';
import {systemRouter} from './server/systemRouter.ts';
import {voiceRouter} from './server/voice/voiceRouter.ts';
import {attachLiveVoiceWebSocket} from './server/voice/liveSocketServer.ts';
import {startAutonomousWakeupScheduler} from './server/swarm/autonomousMissions.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  await hydrateEvolveStore();
  const app = express();
  const port = Number(process.env.PORT) || 3000;

  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({limit: '12mb'}));

  const healthHandler = (_req: express.Request, res: express.Response) => {
    res.json({
      ok: true,
      service: 'kestrel-control-plane',
      uptimeSeconds: Math.round(process.uptime()),
      nodeVersion: process.version,
      timestamp: new Date().toISOString(),
    });
  };
  app.get('/health', healthHandler);
  app.get('/api/health', healthHandler);

  // Server-side API routes
  app.use('/api/ai', aiRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/brain', brainRouter);
  app.use('/api/evolve', evolveRouter);
  app.use('/api/forge', forgeRouter);
  app.use('/api/flows', flowsRouter);
  app.use('/api/orchestrator', orchestratorRouter);
  app.use('/api/research', researchRouter);
  app.use('/api/system', systemRouter);
  app.use('/api/voice', voiceRouter);

  startOrchestratorRetryScheduler();
  startAutonomousWakeupScheduler();

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
  attachLiveVoiceWebSocket(server);

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}, shutting down Kestrel server...`);
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
