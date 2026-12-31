import { Form, redirect } from 'react-router';
import type { Route } from './+types/login';
import { auth } from '#server/auth.server.js';
import { emailPasswordLoginEnabled } from '#server/env.server.js';
import { getLiveWebSession, sanitizeReturnTo } from '#server/session.server.js';

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const returnTo = sanitizeReturnTo(url.searchParams.get('returnTo'), '/');
  const session = await getLiveWebSession(request);
  if (session) {
    throw redirect(returnTo);
  }
  return {
    returnTo,
    emailPasswordLoginEnabled,
  };
}

export async function action({ request }: Route.ActionArgs) {
  const formData = await request.formData();
  const email = String(formData.get('email') ?? '').trim();
  const password = String(formData.get('password') ?? '');
  const returnTo = sanitizeReturnTo(String(formData.get('returnTo') ?? '/'), '/');

  if (!emailPasswordLoginEnabled) {
    return { error: 'Local email/password sign-in is disabled for this deployment.' };
  }
  if (!email || !password) {
    return { error: 'Email and password are required.' };
  }

  const signInRequest = new Request(new URL('/api/auth/sign-in/email', request.url), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      host: request.headers.get('host') ?? new URL(request.url).host,
      origin: new URL(request.url).origin,
    },
    body: JSON.stringify({ email, password }),
  });

  const authResponse = await auth.handler(signInRequest);
  if (!authResponse.ok) {
    return { error: 'Invalid credentials.' };
  }

  const headers = new Headers();
  const setCookie = authResponse.headers.getSetCookie?.() ?? [];
  for (const cookie of setCookie) {
    headers.append('set-cookie', cookie);
  }
  return redirect(returnTo, { headers });
}

export default function LoginRoute({ loaderData, actionData }: Route.ComponentProps) {
  return (
    <main>
      <h1>Sign in to Headways</h1>
      {actionData?.error && <p role="alert">{actionData.error}</p>}
      {!loaderData.emailPasswordLoginEnabled ? (
        <p>Local email/password sign-in is disabled on this instance.</p>
      ) : (
        <Form method="post">
          <input type="hidden" name="returnTo" value={loaderData.returnTo} />
          <div>
            <label htmlFor="email">Email</label>
            <input id="email" name="email" type="email" autoComplete="email" required />
          </div>
          <div>
            <label htmlFor="password">Password</label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
            />
          </div>
          <button type="submit">Sign in</button>
        </Form>
      )}
    </main>
  );
}
