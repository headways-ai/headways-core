import { pathToFileURL } from 'node:url';

export type SmokeCheck = {
  name: string;
  ok: boolean;
  detail?: string;
};

export type SmokeReport = {
  ok: boolean;
  checks: SmokeCheck[];
};

export type DeploymentSmokeOptions = {
  apiUrl: string;
  webUrl: string;
  expectedMode?: string;
  expectedOrganizations?: number;
  fetchImpl?: typeof fetch;
  countOrganizations?: () => Promise<number>;
};

async function jsonCheck(
  fetchImpl: typeof fetch,
  url: string,
  name: string,
  accept: (body: Record<string, unknown>) => boolean,
): Promise<{ check: SmokeCheck; body?: Record<string, unknown> }> {
  try {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) {
      return {
        check: { name, ok: false, detail: `HTTP ${response.status}` },
      };
    }
    const body = (await response.json()) as Record<string, unknown>;
    return {
      check: { name, ok: accept(body), ...(accept(body) ? {} : { detail: 'unexpected response' }) },
      body,
    };
  } catch {
    return { check: { name, ok: false, detail: 'request failed' } };
  }
}

function trimUrl(value: string): string {
  return value.replace(/\/+$/, '');
}

export async function runSmoke(options: DeploymentSmokeOptions): Promise<SmokeReport> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const apiUrl = trimUrl(options.apiUrl);
  const webUrl = trimUrl(options.webUrl);
  const checks: SmokeCheck[] = [];

  const apiLive = await jsonCheck(
    fetchImpl,
    `${apiUrl}/health`,
    'api-live',
    (body) => body.status === 'ok',
  );
  checks.push(apiLive.check);

  const apiReady = await jsonCheck(
    fetchImpl,
    `${apiUrl}/health/ready`,
    'api-ready',
    (body) => body.status === 'ready' && body.database === 'ok',
  );
  checks.push(apiReady.check);

  if (options.expectedMode || apiReady.body?.deployment) {
    const deployment = apiReady.body?.deployment as
      | { status?: string; persistedMode?: string | null; configuredMode?: string | null }
      | undefined;
    const modeOk =
      Boolean(deployment) &&
      (options.expectedMode ? deployment?.persistedMode === options.expectedMode : true) &&
      deployment?.status === 'match' &&
      deployment?.configuredMode === deployment?.persistedMode;
    checks.push({
      name: 'deployment-mode',
      ok: modeOk,
      ...(modeOk ? {} : { detail: 'deployment mode is not matched' }),
    });
  }

  const webLive = await jsonCheck(
    fetchImpl,
    `${webUrl}/health`,
    'web-live',
    (body) => body.status === 'ok',
  );
  checks.push(webLive.check);

  const webReady = await jsonCheck(
    fetchImpl,
    `${webUrl}/health/ready`,
    'web-ready',
    (body) => body.status === 'ready' && body.database === 'ok',
  );
  checks.push(webReady.check);

  if (options.expectedOrganizations !== undefined) {
    let count: number | null = null;
    try {
      const counter =
        options.countOrganizations ??
        (async () => {
          const { prisma } = await import('../../packages/db/src/index.js');
          try {
            return await prisma.organization.count({ where: { deletedAt: null } });
          } finally {
            await prisma.$disconnect();
          }
        });
      count = await counter();
    } catch {
      count = null;
    }
    checks.push({
      name: 'single-organization',
      ok: count === options.expectedOrganizations,
      ...(count === null
        ? { detail: 'organization count unavailable' }
        : count === options.expectedOrganizations
          ? {}
          : { detail: `expected ${options.expectedOrganizations}, found ${count}` }),
    });
  }

  return { ok: checks.every((check) => check.ok), checks };
}

type CliOptions = {
  apiUrl: string;
  webUrl: string;
  expectedMode?: string;
  expectedOrganizations?: number;
  json: boolean;
};

function parseArgs(argv: readonly string[]): CliOptions {
  const options: CliOptions = {
    apiUrl: process.env.HEADWAYS_API_URL ?? 'http://localhost:3001',
    webUrl: process.env.HEADWAYS_WEB_URL ?? 'http://localhost:5173',
    expectedMode: process.env.HEADWAYS_DEPLOYMENT_MODE,
    json: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--api-url') options.apiUrl = argv[++index] ?? '';
    else if (argument === '--web-url') options.webUrl = argv[++index] ?? '';
    else if (argument === '--expected-mode') options.expectedMode = argv[++index];
    else if (argument === '--expected-organizations') {
      options.expectedOrganizations = Number(argv[++index]);
    } else if (argument === '--json') options.json = true;
    else throw new Error(`Unknown argument: ${argument}`);
  }
  if (!options.apiUrl || !options.webUrl) throw new Error('API and web URLs are required');
  if (
    options.expectedOrganizations !== undefined &&
    !Number.isInteger(options.expectedOrganizations)
  ) {
    throw new Error('--expected-organizations must be an integer');
  }
  if (
    options.expectedOrganizations === undefined &&
    options.expectedMode &&
    options.expectedMode !== 'managed_shared'
  ) {
    options.expectedOrganizations = 1;
  }
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const report = await runSmoke(options);
  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`deployment smoke: ${report.ok ? 'PASS' : 'FAIL'}`);
    for (const check of report.checks) {
      console.log(
        `- ${check.name}: ${check.ok ? 'ok' : `fail${check.detail ? ` (${check.detail})` : ''}`}`,
      );
    }
  }
  if (!report.ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
