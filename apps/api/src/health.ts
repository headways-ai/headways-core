import { Hono } from 'hono';

export const CORE_API_CAPABILITIES_HEALTH_SCOPE = 'core-api-capabilities' as const;

export type HealthRoutesOptions = {
  checkDatabase: () => Promise<unknown>;
};

export function createHealthRoutes(options: HealthRoutesOptions): Hono {
  const routes = new Hono();

  routes.get('/', (c) => c.json({ status: 'ok' as const }));

  routes.get('/ready', async (c) => {
    try {
      await options.checkDatabase();
    } catch {
      return c.json(
        {
          status: 'unready' as const,
          scope: CORE_API_CAPABILITIES_HEALTH_SCOPE,
          database: 'down' as const,
        },
        503,
      );
    }
    return c.json({
      status: 'ready' as const,
      scope: CORE_API_CAPABILITIES_HEALTH_SCOPE,
      database: 'ok' as const,
    });
  });

  return routes;
}
