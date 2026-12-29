import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createApp } from './app.js';

const MODE = 'production';
process.env.NODE_ENV = MODE;
const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? '127.0.0.1';
process.env.HOST = HOST;

const here = dirname(fileURLToPath(import.meta.url));
const clientBuildDir = resolve(here, '../build/client');
const serverBuildUrl = pathToFileURL(resolve(here, '../build/server/index.js'));
const BUILD = await import(serverBuildUrl.href);

const app = createApp({ build: BUILD, clientBuildDir, mode: MODE });

const server = app.listen(PORT, HOST, () => {
  const address = server.address();
  const port = address && typeof address === 'object' ? address.port : PORT;
  console.info(`[headways/web] listening on http://${HOST}:${port}`);
});
