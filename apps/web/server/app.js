import { resolve } from 'node:path';
import { createRequestHandler } from '@react-router/express';
import express from 'express';

function expectedBaseURL() {
  const raw = process.env.APP_URL;
  if (!raw) throw new Error('APP_URL is required');
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('APP_URL must be an absolute URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('APP_URL must use http or https');
  }
  if (parsed.username || parsed.password) {
    throw new Error('APP_URL must not contain credentials');
  }
  return parsed;
}

export function createApp({ build, clientBuildDir, mode }) {
  const app = express();
  const baseURL = expectedBaseURL();
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    delete req.headers['x-forwarded-host'];
    if (req.headers.host !== baseURL.host) {
      res.status(421).type('text/plain').send('Misdirected Request');
      return;
    }
    next();
  });

  app.use((req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next();
      return;
    }
    const origin = req.headers.origin;
    if (origin !== undefined) {
      let actual = null;
      try {
        actual = new URL(origin).origin;
      } catch {
        actual = null;
      }
      if (actual !== null && actual !== 'null' && actual === baseURL.origin) {
        next();
        return;
      }
      res.status(403).type('text/plain').send('Cross-origin request blocked.');
      return;
    }
    const site = req.headers['sec-fetch-site'];
    if (site === undefined || site === 'same-origin' || site === 'none') {
      next();
      return;
    }
    res.status(403).type('text/plain').send('Cross-origin request blocked.');
  });

  app.use(
    '/assets',
    express.static(resolve(clientBuildDir, 'assets'), {
      immutable: true,
      maxAge: '1y',
    }),
  );
  app.use(express.static(clientBuildDir, { maxAge: '1h' }));
  app.all(
    '/{*splat}',
    createRequestHandler({
      build,
      mode,
    }),
  );
  return app;
}
