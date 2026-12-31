import { redirect } from 'react-router';
import type { Route } from './+types/logout';
import { auth } from '#server/auth.server.js';

export function loader() {
  throw redirect('/');
}

export async function action({ request }: Route.ActionArgs) {
  const signOutRequest = new Request(new URL('/api/auth/sign-out', request.url), {
    method: 'POST',
    headers: {
      cookie: request.headers.get('cookie') ?? '',
      host: request.headers.get('host') ?? new URL(request.url).host,
      origin: new URL(request.url).origin,
    },
  });

  const authResponse = await auth.handler(signOutRequest);
  const headers = new Headers();
  const setCookie = authResponse.headers.getSetCookie?.() ?? [];
  for (const cookie of setCookie) {
    headers.append('set-cookie', cookie);
  }
  return redirect('/login', { headers });
}
