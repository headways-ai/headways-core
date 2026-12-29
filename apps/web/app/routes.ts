import { type RouteConfig, route } from '@react-router/dev/routes';

export default [
  route('api/auth/*', 'routes/api.auth.$.tsx'),
  route('health', 'routes/health.tsx'),
] satisfies RouteConfig;
