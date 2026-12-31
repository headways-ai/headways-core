import { type RouteConfig, index, route } from '@react-router/dev/routes';

export default [
  index('routes/_index.tsx'),
  route('login', 'routes/login.tsx'),
  route('logout', 'routes/logout.tsx'),
  route('bootstrap', 'routes/bootstrap.tsx'),
  route('settings/workspace', 'routes/settings.workspace.tsx'),
  route('settings/webhooks', 'routes/settings.webhooks.tsx'),
  route('settings/otel', 'routes/settings.otel.tsx'),
  route('api/auth/*', 'routes/api.auth.$.tsx'),
  route('health', 'routes/health.tsx'),
] satisfies RouteConfig;
