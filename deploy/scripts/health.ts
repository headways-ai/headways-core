import { pathToFileURL } from 'node:url';
import { runSmoke, type DeploymentSmokeOptions } from './smoke.js';

export type DeploymentHealthOptions = DeploymentSmokeOptions;

export async function runDeploymentHealth(options: DeploymentHealthOptions) {
  return runSmoke(options);
}

async function main() {
  const args = process.argv.slice(2);
  const read = (name: string) => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : undefined;
  };
  const expectedOrganizations = read('--expected-organizations');
  const options: DeploymentHealthOptions = {
    apiUrl: read('--api-url') ?? process.env.HEADWAYS_API_URL ?? '',
    webUrl: read('--web-url') ?? process.env.HEADWAYS_WEB_URL ?? '',
    ...((read('--expected-mode') ?? process.env.HEADWAYS_DEPLOYMENT_MODE)
      ? { expectedMode: read('--expected-mode') ?? process.env.HEADWAYS_DEPLOYMENT_MODE }
      : {}),
    ...(expectedOrganizations ? { expectedOrganizations: Number(expectedOrganizations) } : {}),
  };
  if (!options.apiUrl || !options.webUrl) {
    console.error('api and web URLs are required (--api-url/--web-url or environment)');
    process.exitCode = 1;
  } else {
    const report = await runDeploymentHealth(options);
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
