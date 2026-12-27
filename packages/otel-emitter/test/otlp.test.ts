import { describe, expect, it } from 'vitest';
import { logEnvelope, postOtlp, resourceAttributes } from '../src/index.js';

describe('OTLP transport contract', () => {
  it('posts to the standard signal path with the configured auth header', async () => {
    let request: Request | undefined;
    const result = await postOtlp(
      'https://collector.example.test/',
      'logs',
      logEnvelope(
        resourceAttributes({ organizationId: 'org-a', environment: 'test', version: 'v1' }),
        [],
      ),
      'Authorization',
      'Bearer secret',
      async (input, init) => {
        request = new Request(input, init);
        return new Response(null, { status: 200 });
      },
    );
    expect(result).toEqual({ ok: true, status: 200 });
    expect(request?.url).toBe('https://collector.example.test/v1/logs');
    expect(request?.headers.get('authorization')).toBe('Bearer secret');
    expect(request?.headers.get('content-type')).toBe('application/x-protobuf');
    expect(request?.headers.get('content-encoding')).toBe('gzip');
    expect(new Uint8Array(await request!.arrayBuffer())[0]).not.toBe(0x7b);
  });

  it('keeps organization identity in the resource for shared endpoints', () => {
    expect(resourceAttributes({ organizationId: 'org-b' })['headways.org.id']).toBe('org-b');
  });
});
