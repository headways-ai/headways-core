import { assertSafeUrl, validateUrl } from '@headways/url-guard';

export function validateOtelEndpoint(endpointUrl: string, allowLocalhost = false): URL {
  return validateUrl(endpointUrl, {
    allowInsecureLocalhost: allowLocalhost,
    schemeLabel: 'OTLP endpoint',
  });
}

export async function assertSafeOtelEndpoint(
  endpointUrl: string,
  allowLocalhost = false,
): Promise<URL> {
  return assertSafeUrl(endpointUrl, {
    allowInsecureLocalhost: allowLocalhost,
    schemeLabel: 'OTLP endpoint',
  });
}
