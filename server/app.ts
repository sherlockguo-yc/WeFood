import express from 'express';
import { join } from 'node:path';
import type { FoodDB } from './database.js';
import { authSystem } from './auth.js';
import { errorHandler } from './errors.js';
import { insightsRouter } from './insights.js';
import { libraryRouter } from './library.js';
import { mediaRouter } from './media.js';
import { preferencesRouter } from './preferences.js';
import { publicShareRouter, shareRouter } from './shares.js';
import { createMaps, mapsRouter, type MapsConfig } from './maps.js';
import { createAi, type AiConfig } from './ai.js';
import { voiceRouter } from './voice.js';

export type AppOptions = { db: FoodDB; dataDir: string; setupToken: string; origins: string[]; secureCookie: boolean; staticDir?: string; maps?: MapsConfig; mapsFetch?: typeof fetch; ai?: AiConfig; aiFetch?: typeof fetch };

export function createApp(o: AppOptions) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');
  app.use((_req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
      'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=(self)',
      'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
      'Content-Security-Policy': "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https:; style-src 'self' 'unsafe-inline' https:; img-src 'self' data: blob: https:; connect-src 'self' https: wss:; font-src 'self' data: https:; worker-src 'self' blob:; frame-src 'self' https:"
    });
    next();
  });
  app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  app.use(express.json({ limit: '1mb' }));

  const auth = authSystem(o);
  app.use(auth.attach);
  app.get('/api/health', (_req, res) => { res.json({ data: { ok: true } }); });
  app.use('/api/public', publicShareRouter(o.db, o.dataDir));
  app.use('/api', auth.protect);
  app.use('/api/auth', auth.router);
  app.use('/api', auth.requireAuth);
  /** 语音草稿需要直接调用地点联想，与 /api/maps 共用同一张配额表。 */
  const maps = createMaps({ db: o.db, ...(o.maps ?? {}), fetchImpl: o.mapsFetch });
  const ai = createAi({ db: o.db, ...(o.ai ?? {}), fetchImpl: o.aiFetch });
  app.use('/api/maps', mapsRouter(o.db, o.maps, o.mapsFetch));
  app.use('/api', mediaRouter(o.db, o.dataDir));
  app.use('/api', shareRouter(o.db));
  app.use('/api', insightsRouter(o.db));
  app.use('/api', preferencesRouter(o.db));
  app.use('/api/voice', voiceRouter({ db: o.db, ai, suggest: (keyword, owner) => maps.suggest({ keyword }, owner).then(r => r.places) }));
  app.use('/api', libraryRouter(o.db, o.dataDir));
  app.use('/api', (_req, res) => { res.status(404).json({ error: { code: 'NOT_FOUND', message: '接口不存在' } }); });

  if (o.staticDir) {
    const staticDir = o.staticDir;
    app.use(express.static(staticDir, { index: false, setHeaders: (res, filePath) => res.setHeader('Cache-Control', /[\\/]assets[\\/]/.test(filePath) ? 'public, max-age=31536000, immutable' : 'no-cache, must-revalidate') }));
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') { next(); return; }
      if (req.path.startsWith('/s/')) res.set({ 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' });
      res.set('Cache-Control', 'no-cache, must-revalidate');
      res.sendFile(join(staticDir, 'index.html'));
    });
  }
  app.use(errorHandler);
  return app;
}
