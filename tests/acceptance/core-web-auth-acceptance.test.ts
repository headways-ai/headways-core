import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, scrypt } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createLocalAuth } from '../../packages/auth/src/local-auth.js';
import { PrismaClient } from '../../packages/db/src/index.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const webDir = resolve(repoRoot, 'apps/web');
const serverEntry = resolve(webDir, 'server/index.js');

const databaseUrl = process.env.CORE_WEB_AUTH_DATABASE_URL;
const strictRun = process.env.CORE_WEB_AUTH_ACCEPTANCE === '1';

if (strictRun && !databaseUrl) {
  throw new Error('CORE_WEB_AUTH_DATABASE_URL is required when CORE_WEB_AUTH_ACCEPTANCE=1');
}

function assertDisposableLocalTarget(value: string): string {
  const url = new URL(value);
  const database = url.pathname.replace(/^\//, '');
  if (
    url.protocol !== 'postgresql:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    !database.startsWith('headways_core_web_auth')
  ) {
    throw new Error(
      'CORE_WEB_AUTH_DATABASE_URL must name an isolated loopback headways_core_web_auth database',
    );
  }
  return value;
}

const disposableUrl = databaseUrl ? assertDisposableLocalTarget(databaseUrl) : undefined;
const runtimeDescribe = disposableUrl && strictRun ? describe : describe.skip;

const authSecret = 'core-web-auth-acceptance-secret-0123456789abcdef';
const password = 'core-web-auth-acceptance-password';

function source(path: string): string {
  return readFileSync(resolve(webDir, path), 'utf8');
}

describe('stock web auth runtime boundary', () => {
  it('mounts only the pinned Core OSS routes and a structural React Router document root', () => {
    const routes = source('app/routes.ts');
    expect(routes).toContain("index('routes/_index.tsx')");
    expect(routes).toContain("route('login', 'routes/login.tsx')");
    expect(routes).toContain("route('logout', 'routes/logout.tsx')");
    expect(routes).toContain("route('bootstrap', 'routes/bootstrap.tsx')");
    expect(routes).toContain("route('settings/workspace', 'routes/settings.workspace.tsx')");
    expect(routes).toContain("route('settings/webhooks', 'routes/settings.webhooks.tsx')");
    expect(routes).toContain("route('settings/otel', 'routes/settings.otel.tsx')");
    expect(routes).toContain("route('api/auth/*', 'routes/api.auth.$.tsx')");
    expect(routes).toContain("route('health', 'routes/health.tsx')");
    expect(routes.match(/\broute\(/g)).toHaveLength(8);
    expect(routes).not.toMatch(/\bsignup\b|\bonboarding\b|\baccept-invite\b/);

    const route = source('app/routes/api.auth.$.tsx');
    expect(route).toContain('auth.handler(request)');
    expect(route).not.toContain('ENTERPRISE_COMPLETE_PATH');
    expect(route).not.toContain('enterprise/complete');
    expect(route).not.toContain('MFA_REQUIRED_FOR_ADMIN');
    expect(route).not.toContain('redirect(');

    const root = source('app/root.tsx');
    expect(root).toContain('Outlet');
    expect(root).toContain('Scripts');
    expect(root).not.toContain('@repo/ui');
    expect(root).not.toContain('.css');
    expect(root).not.toContain('login');
  });

  it('composes the accepted local auth package over shipping Prisma without hosted imports', () => {
    const serverAuth = source('server/auth.server.ts');
    expect(serverAuth).toMatch(/from\s+['"]@headways\/auth\/local-auth['"]/);
    expect(serverAuth).toContain('createLocalAuth');
    expect(serverAuth).toMatch(/from\s+['"]@headways\/db\/schema['"]/);
    expect(serverAuth).toMatch(/\bPrismaClient\b/);
    expect(serverAuth).toContain('emailPasswordLoginEnabled');
    expect(serverAuth).not.toMatch(/from\s+['"]@headways\/auth['"]/);
    expect(serverAuth).not.toMatch(/identity-adapter|enterprise|workload|hosted/i);
    expect(serverAuth).not.toContain('disablePublicSignUp: false');
    expect(serverAuth).not.toContain('sendMagicLink');
    expect(serverAuth).not.toContain('notifyPasskeyAdded');
    expect(serverAuth).not.toContain('trustedOrigins');
    expect(serverAuth).not.toMatch(/betterAuth\s*\(/);

    const env = source('server/env.server.ts');
    expect(env).toMatch(/from\s+['"]@headways\/auth\/local-auth['"]/);
    expect(env).toContain('resolveLocalEmailPasswordLoginEnabled');
    expect(env).toContain('isLoopbackHost');
    expect(env).toContain('APP_URL must use https in production');
  });

  it('requires an explicit base origin and session secret without development defaults', () => {
    const env = source('server/env.server.ts');
    expect(env).toMatch(/required\('APP_URL'\)/);
    expect(env).toMatch(/required\('BETTER_AUTH_SECRET'\)/);
    expect(env).not.toContain('dev-better-auth-secret');
    expect(env).not.toContain('localhost:5173');
    expect(env).not.toContain('http://localhost');
    expect(env).not.toMatch(/\.default\(/);

    const manifest = JSON.parse(source('package.json')) as {
      name: string;
      scripts?: Record<string, string>;
    };
    expect(manifest.name).toBe('@headways/web');
    expect(manifest.scripts?.build).toBe('react-router build');
    expect(manifest.scripts?.start).toBe('node ./server/index.js');

    const config = source('react-router.config.ts');
    expect(config).toContain('ssr: true');
    const vite = source('vite.config.ts');
    expect(vite).toContain('reactRouter()');
  });

  it('guards host and origin before the React Router handler reaches Better Auth', () => {
    const app = source('server/app.js');
    expect(app).toContain('createRequestHandler');
    expect(app).toContain('x-forwarded-host');
    expect(app).toContain('421');
    expect(app).toContain('sec-fetch-site');
    expect(app).toContain('Cross-origin request blocked.');
    expect(app).toMatch(/APP_URL/);
    expect(app).not.toMatch(/identity-adapter|enterprise/i);
    expect(app).not.toContain('trust proxy');
    expect(app).not.toContain('x-forwarded-proto');

    const index = source('server/index.js');
    expect(index).toContain('app.listen');
    expect(index).toContain('HOST');
    expect(index).toContain('PORT');
    expect(index).toContain("const MODE = 'production'");
    expect(index).toContain('process.env.NODE_ENV = MODE');
    expect(index.indexOf('process.env.NODE_ENV = MODE')).toBeLessThan(
      index.indexOf('await import'),
    );
  });
});

type HttpOptions = {
  method?: string;
  body?: unknown;
  cookie?: string;
  origin?: string | null;
  headers?: Record<string, string>;
};

type Server = {
  child: ChildProcess;
  url: string;
  stop: () => Promise<void>;
};

const liveChildren = new Set<ChildProcess>();

function signalChildGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (process.platform !== 'win32' && child.pid) {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    }
  }
  try {
    child.kill(signal);
  } catch {
    // The process already exited.
  }
}

function childGroupExists(child: ChildProcess): boolean {
  if (process.platform === 'win32' || !child.pid) return false;
  try {
    process.kill(-child.pid, 0);
    return true;
  } catch {
    return false;
  }
}

function stillRunning(child: ChildProcess): boolean {
  return child.exitCode === null && child.signalCode === null;
}

async function waitForExit(child: ChildProcess, ms: number): Promise<void> {
  await Promise.race([
    once(child, 'exit'),
    new Promise((resolvePromise) => setTimeout(resolvePromise, ms)),
  ]);
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (stillRunning(child)) {
    signalChildGroup(child, 'SIGTERM');
    await waitForExit(child, 5_000);
  }
  if (childGroupExists(child)) {
    signalChildGroup(child, 'SIGKILL');
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 100));
  } else if (stillRunning(child)) {
    signalChildGroup(child, 'SIGKILL');
    await waitForExit(child, 2_000);
  }
  liveChildren.delete(child);
}

process.once('exit', () => {
  for (const child of liveChildren) {
    if (process.platform !== 'win32' && child.pid) {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        // The process group already exited.
      }
    } else {
      try {
        child.kill('SIGKILL');
      } catch {
        // The process already exited.
      }
    }
  }
});

function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('could not read an ephemeral loopback port'));
        return;
      }
      const { port } = address;
      server.close((error) => (error ? reject(error) : resolvePort(port)));
    });
  });
}

function makeServerEnv(
  port: number,
  baseURL: string,
  overrides: Record<string, string | undefined>,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR,
    LANG: 'en_US.UTF-8',
    NODE_ENV: 'production',
    HOST: '127.0.0.1',
    PORT: String(port),
    APP_URL: baseURL,
    BETTER_AUTH_SECRET: authSecret,
    DATABASE_URL: disposableUrl,
    EMAIL_LOGIN_ENABLED: 'true',
    ...overrides,
  };
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete env[key];
  }
  return env;
}

type ServerLaunch = 'node' | 'pnpm-start';

async function startServer(
  overrides: Record<string, string | undefined> = {},
  launch: ServerLaunch = 'node',
): Promise<Server> {
  if (!existsSync(resolve(webDir, 'build/server/index.js'))) {
    throw new Error('apps/web/build/server/index.js is absent; run the real React Router build');
  }
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const env = makeServerEnv(port, url, overrides);
  const child =
    launch === 'pnpm-start'
      ? spawn('pnpm', ['--filter', '@headways/web', 'start'], {
          cwd: repoRoot,
          env,
          stdio: ['ignore', 'pipe', 'pipe'],
          detached: true,
        })
      : spawn(process.execPath, [serverEntry], {
          cwd: webDir,
          env,
          stdio: ['ignore', 'pipe', 'pipe'],
          detached: true,
        });
  liveChildren.add(child);
  let output = '';
  await new Promise<void>((resolveReady, rejectReady) => {
    const timer = setTimeout(() => {
      rejectReady(new Error(`web server did not listen in time:\n${output}`));
    }, 30_000);
    const onData = (chunk: Buffer) => {
      output += chunk.toString('utf8');
      if (output.includes(`listening on ${url}`)) {
        clearTimeout(timer);
        resolveReady();
      }
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      rejectReady(
        new Error(`web server exited before listening (code=${code} signal=${signal}):\n${output}`),
      );
    });
  });
  return { child, url, stop: () => stopChild(child) };
}

async function expectStartupFailure(
  overrides: Record<string, string | undefined>,
  baseURLForPort: (port: number) => string = (port) => `http://127.0.0.1:${port}`,
): Promise<string> {
  const port = await freePort();
  const url = baseURLForPort(port);
  const child = spawn(process.execPath, [serverEntry], {
    cwd: webDir,
    env: makeServerEnv(port, url, overrides),
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  liveChildren.add(child);
  let output = '';
  child.stdout?.on('data', (chunk: Buffer) => {
    output += chunk.toString('utf8');
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    output += chunk.toString('utf8');
  });
  const exited = await Promise.race([
    once(child, 'exit').then(([code]) => code),
    new Promise<'timeout'>((resolveTimeout) => setTimeout(() => resolveTimeout('timeout'), 20_000)),
  ]);
  await stopChild(child);
  if (exited === 'timeout') {
    throw new Error(`web server did not refuse startup:\n${output}`);
  }
  expect(exited).not.toBe(0);
  expect(output).not.toContain('[headways/web] listening on');
  return output;
}

function http(server: Server, path: string, options: HttpOptions = {}): Promise<Response> {
  const method = options.method ?? (options.body === undefined ? 'GET' : 'POST');
  const headers = new Headers(options.headers);
  if (options.cookie) headers.set('cookie', options.cookie);
  if (options.body !== undefined) headers.set('content-type', 'application/json');
  if (method !== 'GET' && method !== 'HEAD' && options.origin !== null) {
    headers.set('origin', options.origin ?? server.url);
  }
  return fetch(`${server.url}${path}`, {
    method,
    headers,
    redirect: 'manual',
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

type RawResponse = {
  status: number;
  text: string;
  setCookie: string[];
  json: () => unknown;
};

function rawHttp(
  server: Server,
  path: string,
  options: { method?: string; headers?: Record<string, string>; body?: unknown } = {},
): Promise<RawResponse> {
  return new Promise((resolveRequest, rejectRequest) => {
    const method = options.method ?? (options.body === undefined ? 'GET' : 'POST');
    const payload = options.body === undefined ? undefined : JSON.stringify(options.body);
    const request = httpRequest(
      `${server.url}${path}`,
      {
        method,
        headers: {
          ...options.headers,
          ...(payload === undefined
            ? {}
            : {
                'content-type': 'application/json',
                'content-length': String(Buffer.byteLength(payload)),
              }),
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolveRequest({
            status: response.statusCode ?? 0,
            text,
            setCookie: response.headers['set-cookie'] ?? [],
            json: () => JSON.parse(text),
          });
        });
      },
    );
    request.on('error', rejectRequest);
    if (payload !== undefined) request.write(payload);
    request.end();
  });
}

function mergeCookies(previous: string, response: Response): string {
  const jar = new Map<string, string>();
  for (const pair of previous.split(';')) {
    const trimmed = pair.trim();
    if (!trimmed) continue;
    const index = trimmed.indexOf('=');
    jar.set(trimmed.slice(0, index), trimmed.slice(index + 1));
  }
  for (const setCookie of response.headers.getSetCookie()) {
    const [pair = '', ...attributes] = setCookie.split(';');
    const index = pair.indexOf('=');
    const name = pair.slice(0, index);
    const value = pair.slice(index + 1);
    if (attributes.some((attribute) => /^\s*max-age=0\s*$/i.test(attribute)) || value === '') {
      jar.delete(name);
    } else {
      jar.set(name, value);
    }
  }
  return [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
}

function decodeBase32(value: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = value.replace(/=+$/, '').toUpperCase();
  let bits = 0;
  let accumulator = 0;
  const bytes: number[] = [];
  for (const character of clean) {
    const index = alphabet.indexOf(character);
    if (index < 0) throw new Error(`invalid base32 character ${character}`);
    accumulator = (accumulator << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((accumulator >> bits) & 0xff);
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

const SCRYPT = { N: 16384, r: 16, p: 1, dkLen: 64 };

function hashPassword(value: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  return new Promise((resolveHash, rejectHash) => {
    scrypt(
      value.normalize('NFKC'),
      salt,
      SCRYPT.dkLen,
      { ...SCRYPT, maxmem: 128 * SCRYPT.N * SCRYPT.r * 2 },
      (error, key) => {
        if (error) rejectHash(error);
        else resolveHash(`${salt}:${key.toString('hex')}`);
      },
    );
  });
}

runtimeDescribe('web auth runtime: real build and server over shipping Prisma', () => {
  let prisma: PrismaClient;
  let codeGenerator: ReturnType<typeof createLocalAuth> | undefined;

  async function clean() {
    await prisma.session.deleteMany();
    await prisma.account.deleteMany();
    await prisma.twoFactor.deleteMany();
    await prisma.passkey.deleteMany();
    await prisma.verification.deleteMany();
    await prisma.invitation.deleteMany();
    await prisma.orgMember.deleteMany();
    await prisma.identityDirectorySubject.deleteMany();
    await prisma.identityAdapterAudit.deleteMany();
    await prisma.identityAdapterReplay.deleteMany();
    await prisma.bootstrapClaim.deleteMany();
    await prisma.organization.deleteMany();
    await prisma.installation.deleteMany();
    await prisma.user.deleteMany();
    codeGenerator = undefined;
  }

  async function seedCredentialUser(email: string) {
    const user = await prisma.user.create({
      data: {
        email,
        name: 'Web Auth Synthetic',
        emailVerified: true,
      },
    });
    await prisma.account.create({
      data: {
        userId: user.id,
        providerId: 'credential',
        accountId: user.id,
        password: await hashPassword(password),
      },
    });
    return user;
  }

  function totpCode(secret: string): Promise<string> {
    codeGenerator ??= createLocalAuth({
      prisma,
      baseURL: 'http://127.0.0.1',
      secret: authSecret,
      emailPasswordLoginEnabled: true,
    });
    return (codeGenerator.api.generateTOTP({ body: { secret } }) as Promise<{ code: string }>).then(
      (result) => result.code,
    );
  }

  beforeAll(async () => {
    prisma = new PrismaClient({ datasourceUrl: disposableUrl });
    await prisma.$connect();
  });

  afterAll(async () => {
    for (const child of [...liveChildren]) await stopChild(child);
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await clean();
    await prisma.installation.create({
      data: {
        mode: 'managed_shared',
        releaseVersion: '0.0.0',
        schemaVersion: '2026.12.0',
        deploymentContractVersion: '1.0.0',
        controlPlaneContractVersion: '1.0.0',
        archiveFormatVersion: '1.0.0',
      },
    });
  });

  afterEach(async () => {
    for (const child of [...liveChildren]) await stopChild(child);
    await clean();
  });

  it('signs in through the built server, reads the session, revokes it on sign-out, and creates no organization membership', async () => {
    const email = 'web-auth-member@example.test';
    const user = await seedCredentialUser(email);
    const server = await startServer();
    try {
      const anonymous = await http(server, '/api/auth/get-session');
      expect(anonymous.status).toBe(200);
      expect(await anonymous.json()).toBeNull();

      const signIn = await http(server, '/api/auth/sign-in/email', {
        body: { email: email.toUpperCase(), password },
      });
      expect(signIn.status).toBe(200);
      const signInBody = (await signIn.json()) as { user: { email: string } };
      expect(signInBody.user.email).toBe(email);

      const setCookies = signIn.headers.getSetCookie().join('\n');
      expect(setCookies).toContain('better-auth.session_token=');
      expect(setCookies).toMatch(/HttpOnly/i);
      expect(setCookies).toMatch(/SameSite=Lax/i);
      expect(setCookies).toMatch(/Path=\//i);
      expect(setCookies).not.toMatch(/Domain=/i);

      const sessions = await prisma.session.findMany({ where: { userId: user.id } });
      expect(sessions).toHaveLength(1);
      expect(sessions[0]!.expiresAt.getTime()).toBeGreaterThan(Date.now());
      expect(await prisma.orgMember.count()).toBe(0);

      const cookie = mergeCookies('', signIn);
      const read = await http(server, '/api/auth/get-session', { cookie });
      expect(read.status).toBe(200);
      const session = (await read.json()) as {
        user: { email: string };
        session: { id: string; userId: string; activeOrganizationId?: string | null };
      } | null;
      expect(session?.user.email).toBe(email);
      expect(session?.session.id).toBe(sessions[0]!.id);
      expect(session?.session.userId).toBe(user.id);
      expect(session?.session.activeOrganizationId ?? null).toBeNull();

      const signOut = await http(server, '/api/auth/sign-out', { body: {}, cookie });
      expect(signOut.status).toBe(200);
      expect(await prisma.session.count()).toBe(0);
      expect(
        await http(server, '/api/auth/get-session', { cookie }).then((r) => r.json()),
      ).toBeNull();
    } finally {
      await server.stop();
    }
  });

  it('enforces the explicit password gate, rejects bad credentials, and keeps public sign-up disabled', async () => {
    const email = 'web-auth-gated@example.test';
    const user = await seedCredentialUser(email);

    const gateOff = await startServer({ EMAIL_LOGIN_ENABLED: undefined });
    try {
      const denied = await http(gateOff, '/api/auth/sign-in/email', {
        body: { email, password },
      });
      expect(denied.status).toBe(403);
      expect(await denied.json()).toMatchObject({ code: 'EMAIL_LOGIN_DISABLED' });
      expect(await prisma.session.count()).toBe(0);
    } finally {
      await gateOff.stop();
    }

    const server = await startServer();
    try {
      const allowed = await http(server, '/api/auth/sign-in/email', {
        body: { email, password },
      });
      expect(allowed.status).toBe(200);
      expect(await prisma.session.count()).toBe(1);
      await prisma.session.deleteMany();

      const wrong = await http(server, '/api/auth/sign-in/email', {
        body: { email, password: 'not-the-local-password' },
      });
      expect(wrong.status).toBe(401);
      expect(await wrong.json()).toMatchObject({ code: 'INVALID_EMAIL_OR_PASSWORD' });

      const unknown = await http(server, '/api/auth/sign-in/email', {
        body: { email: 'web-auth-unknown@example.test', password },
      });
      expect(unknown.status).toBe(401);
      expect(await prisma.user.count({ where: { email: 'web-auth-unknown@example.test' } })).toBe(
        0,
      );

      const signup = await http(server, '/api/auth/sign-up/email', {
        body: { email: 'web-auth-public-signup@example.test', password, name: 'Public Signup' },
      });
      expect(signup.status).toBe(400);
      expect(await signup.json()).toMatchObject({ code: 'EMAIL_PASSWORD_SIGN_UP_DISABLED' });
      expect(
        await prisma.user.count({ where: { email: 'web-auth-public-signup@example.test' } }),
      ).toBe(0);
      expect(await prisma.session.count()).toBe(0);
      expect(
        await prisma.user.findUniqueOrThrow({ where: { id: user.id } }).then((u) => u.email),
      ).toBe(email);
    } finally {
      await server.stop();
    }
  });

  it('keeps the built stock start in production mode without NODE_ENV or EMAIL_LOGIN_ENABLED', async () => {
    const email = 'web-auth-production-start@example.test';
    await seedCredentialUser(email);
    const launches: Array<[ServerLaunch, Record<string, string | undefined>]> = [
      ['node', { NODE_ENV: undefined, EMAIL_LOGIN_ENABLED: undefined }],
      ['pnpm-start', { NODE_ENV: undefined, EMAIL_LOGIN_ENABLED: undefined }],
      ['pnpm-start', { NODE_ENV: 'development', EMAIL_LOGIN_ENABLED: undefined }],
    ];
    for (const [launch, overrides] of launches) {
      const server = await startServer(overrides, launch);
      try {
        const denied = await http(server, '/api/auth/sign-in/email', {
          body: { email, password },
        });
        expect(denied.status, `${launch} ${overrides.NODE_ENV ?? 'unset'}`).toBe(403);
        expect(await denied.json()).toMatchObject({ code: 'EMAIL_LOGIN_DISABLED' });
        expect(await prisma.session.count()).toBe(0);
      } finally {
        await server.stop();
      }
    }
  });

  it('keeps the configured https origin and host and sets a Secure session cookie in production', async () => {
    const email = 'web-auth-https-origin@example.test';
    await seedCredentialUser(email);
    const server = await startServer({ APP_URL: 'https://app.example.test' });
    try {
      const signIn = await rawHttp(server, '/api/auth/sign-in/email', {
        headers: { host: 'app.example.test', origin: 'https://app.example.test' },
        body: { email, password },
      });
      expect(signIn.status).toBe(200);
      const cookies = signIn.setCookie.join('\n');
      expect(cookies).toContain('__Secure-better-auth.session_token=');
      expect(cookies).toMatch(/;\s*Secure/i);
      expect(cookies).toMatch(/HttpOnly/i);
      expect(await prisma.session.count()).toBe(1);

      const evilOrigin = await rawHttp(server, '/api/auth/sign-in/email', {
        headers: { host: 'app.example.test', origin: 'https://evil.example' },
        body: { email, password },
      });
      expect(evilOrigin.status).toBe(403);
      expect(await prisma.session.count()).toBe(1);
    } finally {
      await server.stop();
    }
  });

  it('requires the existing TOTP challenge and single-use backup code over HTTP before issuing a session', async () => {
    const email = 'web-auth-mfa@example.test';
    const user = await seedCredentialUser(email);
    const server = await startServer();
    try {
      const first = await http(server, '/api/auth/sign-in/email', {
        body: { email, password },
      });
      expect(first.status).toBe(200);
      const firstCookie = mergeCookies('', first);
      expect(await prisma.session.count()).toBe(1);

      const enable = await http(server, '/api/auth/two-factor/enable', {
        body: { password },
        cookie: firstCookie,
      });
      expect(enable.status).toBe(200);
      const enabled = (await enable.json()) as {
        method: string;
        totpURI: string;
        backupCodes: string[];
      };
      expect(enabled.method).toBe('totp');
      expect(enabled.backupCodes.length).toBeGreaterThan(0);
      const encodedSecret = new URL(enabled.totpURI).searchParams.get('secret');
      expect(encodedSecret).toBeTruthy();
      const totpSecret = decodeBase32(encodedSecret!);

      const pending = await prisma.twoFactor.findFirstOrThrow({ where: { userId: user.id } });
      expect(pending.verified).toBe(false);
      const verifyEnable = await http(server, '/api/auth/two-factor/verify-totp', {
        body: { code: await totpCode(totpSecret) },
        cookie: firstCookie,
      });
      expect(verifyEnable.status).toBe(200);
      expect(
        (await prisma.twoFactor.findFirstOrThrow({ where: { userId: user.id } })).verified,
      ).toBe(true);
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).twoFactorEnabled,
      ).toBe(true);

      const signOut = await http(server, '/api/auth/sign-out', {
        body: {},
        cookie: mergeCookies(firstCookie, verifyEnable),
      });
      expect(signOut.status).toBe(200);
      expect(await prisma.session.count()).toBe(0);

      const challenged = await http(server, '/api/auth/sign-in/email', {
        body: { email, password },
      });
      expect(challenged.status).toBe(200);
      const challenge = (await challenged.json()) as {
        twoFactorRedirect?: boolean;
        twoFactorMethods?: string[];
      };
      expect(challenge.twoFactorRedirect).toBe(true);
      expect(challenge.twoFactorMethods).toContain('totp');
      expect(await prisma.session.count()).toBe(0);
      const pendingCookie = mergeCookies('', challenged);
      expect(pendingCookie).toContain('.two_factor=');
      expect(
        await http(server, '/api/auth/get-session', { cookie: pendingCookie }).then((r) =>
          r.json(),
        ),
      ).toBeNull();

      const wrong = await http(server, '/api/auth/two-factor/verify-totp', {
        body: { code: (await totpCode(totpSecret)) === '000000' ? '111111' : '000000' },
        cookie: pendingCookie,
      });
      expect(wrong.status).toBe(401);
      expect(await wrong.json()).toMatchObject({ code: 'INVALID_CODE' });
      expect(await prisma.session.count()).toBe(0);

      const verified = await http(server, '/api/auth/two-factor/verify-totp', {
        body: { code: await totpCode(totpSecret) },
        cookie: pendingCookie,
      });
      expect(verified.status).toBe(200);
      const sessionCookie = mergeCookies(pendingCookie, verified);
      const verifiedSession = (await http(server, '/api/auth/get-session', {
        cookie: sessionCookie,
      }).then((r) => r.json())) as { user?: { email: string } } | null;
      expect(verifiedSession?.user?.email).toBe(email);
      expect(await prisma.session.count()).toBe(1);

      const signOutAgain = await http(server, '/api/auth/sign-out', {
        body: {},
        cookie: sessionCookie,
      });
      expect(signOutAgain.status).toBe(200);
      await prisma.session.deleteMany();

      const recoveryChallenge = await http(server, '/api/auth/sign-in/email', {
        body: { email, password },
      });
      expect(
        ((await recoveryChallenge.json()) as { twoFactorRedirect?: boolean }).twoFactorRedirect,
      ).toBe(true);
      const recoveryCookie = mergeCookies('', recoveryChallenge);
      const recovered = await http(server, '/api/auth/two-factor/verify-backup-code', {
        body: { code: enabled.backupCodes[0] },
        cookie: recoveryCookie,
      });
      expect(recovered.status).toBe(200);
      expect(await prisma.session.count()).toBe(1);
      expect(
        (await http(server, '/api/auth/get-session', {
          cookie: mergeCookies(recoveryCookie, recovered),
        }).then((r) => r.json())) as { user?: { email: string } } | null,
      ).toMatchObject({
        user: { email },
      });

      await http(server, '/api/auth/sign-out', {
        body: {},
        cookie: mergeCookies(recoveryCookie, recovered),
      });
      await prisma.session.deleteMany();

      const reusedChallenge = await http(server, '/api/auth/sign-in/email', {
        body: { email, password },
      });
      expect(
        ((await reusedChallenge.json()) as { twoFactorRedirect?: boolean }).twoFactorRedirect,
      ).toBe(true);
      const reused = await http(server, '/api/auth/two-factor/verify-backup-code', {
        body: { code: enabled.backupCodes[0] },
        cookie: mergeCookies('', reusedChallenge),
      });
      expect(reused.status).toBe(401);
      expect(await prisma.session.count()).toBe(0);
    } finally {
      await server.stop();
    }
  });

  it('rejects cross-origin, cross-site, and wrong-host auth requests and exposes no hosted adapter routes', async () => {
    const email = 'web-auth-origin@example.test';
    await seedCredentialUser(email);
    const server = await startServer();
    try {
      const evilOrigin = await http(server, '/api/auth/sign-in/email', {
        body: { email, password },
        origin: 'http://evil.example',
      });
      expect(evilOrigin.status).toBe(403);
      expect(await prisma.session.count()).toBe(0);

      const crossSite = await http(server, '/api/auth/sign-in/email', {
        body: { email, password },
        origin: null,
        headers: { 'sec-fetch-site': 'cross-site' },
      });
      expect(crossSite.status).toBe(403);
      expect(await prisma.session.count()).toBe(0);

      const wrongHost = await rawHttp(server, '/api/auth/sign-in/email', {
        body: { email, password },
        headers: { host: 'attacker.example', origin: server.url },
      });
      expect(wrongHost.status).toBe(421);
      expect(await prisma.session.count()).toBe(0);

      const valid = await http(server, '/api/auth/sign-in/email', {
        body: { email, password },
      });
      expect(valid.status).toBe(200);
      const cookie = mergeCookies('', valid);
      expect(await prisma.session.count()).toBe(1);

      const wrongHostRead = await rawHttp(server, '/api/auth/get-session', {
        headers: { host: 'attacker.example', cookie },
      });
      expect(wrongHostRead.status).toBe(421);
      const read = await http(server, '/api/auth/get-session', { cookie });
      expect(read.status).toBe(200);
      expect(((await read.json()) as { user?: { email: string } } | null)?.user?.email).toBe(email);

      for (const path of ['/api/org/switch']) {
        const response = await http(server, path);
        expect(response.status, path).toBe(404);
      }
      const rootDocument = await http(server, '/');
      expect(rootDocument.status).toBe(200);
      expect(await rootDocument.text()).toContain('<title>Headways</title>');

      const absent: Array<[string, string]> = [
        ['GET', '/api/auth/enterprise/complete'],
        ['POST', '/api/auth/enterprise/complete'],
        ['GET', '/api/auth/sso/saml2/sp/acs'],
        ['POST', '/api/auth/sso/saml2/sp/acs'],
        ['POST', '/api/auth/identity/events'],
      ];
      for (const [method, path] of absent) {
        const response = await http(server, path, {
          method,
          body: method === 'GET' ? undefined : {},
        });
        expect(response.status, `${method} ${path}`).toBe(404);
      }

      // Better Auth keeps its provider-agnostic callback dispatcher, but no OAuth provider exists.
      const callback = await http(server, '/api/auth/callback/google');
      expect(callback.status).toBeGreaterThanOrEqual(300);
      expect(callback.status).toBeLessThan(400);
      expect(callback.headers.get('location')).toContain('error=state_not_found');
      expect(callback.headers.getSetCookie().join('\n')).not.toContain('session_token=');
      expect(await prisma.session.count()).toBe(1);
    } finally {
      await server.stop();
    }
  });

  it('rejects non-loopback plain HTTP origins and wildcard HTTP binds before listening', async () => {
    const nonLoopback = await expectStartupFailure(
      { NODE_ENV: undefined },
      (port) => `http://app.example.test:${port}`,
    );
    expect(nonLoopback).toContain('APP_URL must use https in production');

    const wildcardBind = await expectStartupFailure({ HOST: '0.0.0.0' });
    expect(wildcardBind).toContain('APP_URL must use https in production');
  });

  it('refuses to start without an explicit base origin or session secret', async () => {
    const missingSecret = await expectStartupFailure({ BETTER_AUTH_SECRET: undefined });
    expect(missingSecret).toContain('BETTER_AUTH_SECRET');

    const missingBase = await expectStartupFailure({ APP_URL: undefined });
    expect(missingBase).toContain('APP_URL');

    const shortSecret = await expectStartupFailure({ BETTER_AUTH_SECRET: 'too-short' });
    expect(shortSecret).toContain('BETTER_AUTH_SECRET');

    const missingDatabase = await expectStartupFailure({ DATABASE_URL: undefined });
    expect(missingDatabase).toContain('DATABASE_URL');
  });
});
