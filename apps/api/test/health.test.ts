import { readFileSync } from 'node:fs';
import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import { CORE_API_CAPABILITIES_HEALTH_SCOPE, createHealthRoutes } from '../src/health.js';

function mount(checkDatabase: () => Promise<unknown>): Hono {
  const app = new Hono();
  app.route('/health', createHealthRoutes({ checkDatabase }));
  return app;
}

describe('Core API health routes', () => {
  it('reports liveness without calling the database dependency', async () => {
    const checkDatabase = vi.fn(async () => undefined);
    const res = await mount(checkDatabase).request('/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
    expect(checkDatabase).not.toHaveBeenCalled();
  });

  it('reports readiness scoped to this slice after checking PostgreSQL', async () => {
    const checkDatabase = vi.fn(async () => undefined);
    const res = await mount(checkDatabase).request('/health/ready');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      status: 'ready',
      scope: CORE_API_CAPABILITIES_HEALTH_SCOPE,
      database: 'ok',
    });
    expect(checkDatabase).toHaveBeenCalledTimes(1);
    expect(Object.keys(body).sort()).toEqual(['database', 'scope', 'status']);
    expect(JSON.stringify(body)).not.toMatch(/runtime|worker|release|object.?storage/i);
  });

  it('fails readiness when the database probe rejects and never leaks the error', async () => {
    const checkDatabase = vi.fn(async () => {
      throw new Error('database-secret-sentinel');
    });
    const res = await mount(checkDatabase).request('/health/ready');
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(text).not.toContain('database-secret-sentinel');
    expect(JSON.parse(text)).toEqual({
      status: 'unready',
      scope: CORE_API_CAPABILITIES_HEALTH_SCOPE,
      database: 'down',
    });
  });

  it('documents the scoped readiness boundary in the API readme', () => {
    const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
    expect(readme).toContain(CORE_API_CAPABILITIES_HEALTH_SCOPE);
    expect(readme).toContain('/health/ready');
    expect(readme).toMatch(/does not claim a full release runtime/i);
    expect(readme).toMatch(/PostgreSQL/);
  });
});
