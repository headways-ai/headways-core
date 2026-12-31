import { Form, Link } from 'react-router';
import type { Route } from './+types/_index';
import { getLiveWebSession } from '#server/session.server.js';

export async function loader({ request }: Route.LoaderArgs) {
  const session = await getLiveWebSession(request);
  return { session };
}

export default function IndexRoute({ loaderData }: Route.ComponentProps) {
  const { session } = loaderData;

  if (!session) {
    return (
      <main>
        <h1>Headways</h1>
        <p>Sign in to manage your workspace.</p>
        <p>
          <Link to="/login">Sign in</Link>
        </p>
      </main>
    );
  }

  const org = session.activeOrganization;
  const isAdmin = org?.role === 'owner' || org?.role === 'admin';

  return (
    <main>
      <header>
        <h1>Headways Workspace</h1>
        <p>
          Signed in as <strong>{session.user.email}</strong>
          {org ? ` · ${org.name} (${org.role})` : ' · No active organization'}
        </p>
      </header>
      <nav aria-label="Workspace navigation">
        <ul>
          {!org && (
            <li>
              <Link to="/bootstrap">Redeem First-Owner Bootstrap Claim</Link>
            </li>
          )}
          {isAdmin && (
            <>
              <li>
                <Link to="/settings/workspace">Workspace Settings</Link>
              </li>
              <li>
                <Link to="/settings/webhooks">Webhooks</Link>
              </li>
              <li>
                <Link to="/settings/otel">OTel Export</Link>
              </li>
            </>
          )}
        </ul>
      </nav>
      <Form method="post" action="/logout">
        <button type="submit">Sign out</button>
      </Form>
    </main>
  );
}
