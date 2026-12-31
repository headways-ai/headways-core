import type { Route } from './+types/api.auth.$';
import { auth } from '#server/auth.server.js';

function handle(request: Request): Promise<Response> {
  return auth.handler(request);
}

export const loader = ({ request }: Route.LoaderArgs) => handle(request);
export const action = ({ request }: Route.ActionArgs) => handle(request);
