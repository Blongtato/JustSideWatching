import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { config } from './lib/config.js';
import { logger } from './lib/logger.js';
import { authenticate } from './middleware/auth.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import { apiLimiter } from './middleware/rateLimit.js';
import { buildOpenApi } from './openapi.js';
import { api } from './routes/index.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY);
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'"], // swagger-ui
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'https:'],
          mediaSrc: ["'self'", 'blob:'],
          // Only force HTTPS sub-resources when the deployment is actually served over HTTPS.
          upgradeInsecureRequests: config.COOKIE_SECURE ? [] : null,
        },
      },
      strictTransportSecurity: config.COOKIE_SECURE,
    }),
  );
  app.use(cors({ origin: config.CORS_ORIGINS, credentials: true, exposedHeaders: ['Content-Range', 'Accept-Ranges', 'Content-Length'] }));
  app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => /\/(stream\/[^/]+\/(file|hls)|health|art)/.test(req.url ?? '') } }));
  app.use(express.json({ limit: '200kb' }));
  app.use(cookieParser());

  const openapi = buildOpenApi();
  app.get('/api/v1/openapi.json', (_req, res) => res.json(openapi));
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openapi, { customSiteTitle: 'Just Side Watching API' }));

  app.use('/api/v1', apiLimiter, authenticate, api);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
