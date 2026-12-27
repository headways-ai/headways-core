import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execCommand, type CommandRunner } from './process-runner.js';
import { runSmoke, type DeploymentSmokeOptions } from './smoke.js';

export type UpgradeDependencies = {
  upgrade: () => Promise<void>;
  health: () => Promise<{ ok: boolean }>;
  rollback: () => Promise<void>;
};

export type UpgradeResult =
  | { status: 'upgraded' }
  | { status: 'rolled-back'; after: 'upgrade' | 'health' }
  | { status: 'failed'; after: 'rollback' | 'rollback-health' };

export async function runUpgrade(dependencies: UpgradeDependencies): Promise<UpgradeResult> {
  try {
    await dependencies.upgrade();
  } catch {
    try {
      await dependencies.rollback();
      return { status: 'rolled-back', after: 'upgrade' };
    } catch {
      return { status: 'failed', after: 'rollback' };
    }
  }
  try {
    if ((await dependencies.health()).ok) return { status: 'upgraded' };
  } catch {
    // Health failure takes the same rollback path as an unhealthy report.
  }
  try {
    await dependencies.rollback();
  } catch {
    return { status: 'failed', after: 'rollback' };
  }
  try {
    return (await dependencies.health()).ok
      ? { status: 'rolled-back', after: 'health' }
      : { status: 'failed', after: 'rollback-health' };
  } catch {
    return { status: 'failed', after: 'rollback-health' };
  }
}

export function helmUpgradeArgs(input: {
  release: string;
  namespace: string;
  chart: string;
  values?: string;
}) {
  return [
    'upgrade',
    '--install',
    input.release,
    input.chart,
    '--namespace',
    input.namespace,
    '--wait',
    ...(input.values ? ['--values', input.values] : []),
  ];
}

export function helmRollbackArgs(input: { release: string; namespace: string }) {
  return ['rollback', input.release, '--namespace', input.namespace, '--wait'];
}

async function main() {
  const args = process.argv.slice(2);
  const read = (name: string) => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : undefined;
  };
  const release = read('--release');
  const namespace = read('--namespace');
  const chart = read('--chart');
  const apiUrl = read('--api-url') ?? process.env.HEADWAYS_API_URL;
  const webUrl = read('--web-url') ?? process.env.HEADWAYS_WEB_URL;
  if (!release || !namespace || !chart || !apiUrl || !webUrl) {
    console.error(
      'Usage: upgrade.ts --release <name> --namespace <ns> --chart <chart> --api-url <url> --web-url <url>',
    );
    process.exitCode = 1;
  } else {
    const values = read('--values');
    const expectedMode = read('--expected-mode') ?? process.env.HEADWAYS_DEPLOYMENT_MODE;
    const expectedOrganizations = read('--expected-organizations');
    const runner: CommandRunner = execCommand;
    const smokeOptions: DeploymentSmokeOptions = {
      apiUrl,
      webUrl,
      ...(expectedMode ? { expectedMode } : {}),
      ...(expectedOrganizations ? { expectedOrganizations: Number(expectedOrganizations) } : {}),
    };
    const result = await runUpgrade({
      upgrade: () =>
        runner(
          'helm',
          helmUpgradeArgs({ release, namespace, chart, ...(values ? { values } : {}) }),
        ),
      rollback: () => runner('helm', helmRollbackArgs({ release, namespace })),
      health: () => runSmoke(smokeOptions),
    });
    console.log(JSON.stringify(result, null, 2));
    if (result.status === 'failed') process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
