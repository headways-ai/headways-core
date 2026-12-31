import { claimBootstrapOwner } from '@headways/db';
import { Form, Link } from 'react-router';
import type { Route } from './+types/bootstrap';
import { prisma } from '#server/auth.server.js';
import { requireAuthenticatedSession } from '#server/session.server.js';

export async function loader({ request }: Route.LoaderArgs) {
  const session = await requireAuthenticatedSession(request);
  return {
    userEmail: session.user.email,
    hasActiveOrg: Boolean(session.activeOrganization),
  };
}

export async function action({ request }: Route.ActionArgs) {
  const session = await requireAuthenticatedSession(request);
  const formData = await request.formData();
  const claimId = String(formData.get('claimId') ?? '').trim();
  const token = String(formData.get('token') ?? '').trim();

  if (!claimId || !token) {
    return { ok: false as const, error: 'Both claim ID and one-time token are required.' };
  }

  const result = await claimBootstrapOwner(prisma, {
    claimId,
    token,
    userId: session.user.id,
  });

  if (!result.ok) {
    return { ok: false as const, error: `Bootstrap claim rejected (${result.code}).` };
  }

  return {
    ok: true as const,
    organizationId: result.organizationId,
  };
}

export default function BootstrapRoute({ loaderData, actionData }: Route.ComponentProps) {
  return (
    <main>
      <h1>First-Owner Bootstrap Claim</h1>
      <p>Signed in as {loaderData.userEmail}.</p>
      {actionData?.ok && (
        <p role="status">
          Bootstrap claim redeemed for organization <code>{actionData.organizationId}</code>.{' '}
          <Link to="/">Return to workspace</Link>
        </p>
      )}
      {actionData && !actionData.ok && <p role="alert">{actionData.error}</p>}
      <Form method="post">
        <div>
          <label htmlFor="claimId">Claim ID</label>
          <input id="claimId" name="claimId" type="text" required />
        </div>
        <div>
          <label htmlFor="token">One-time claim token</label>
          <input id="token" name="token" type="password" autoComplete="off" required />
        </div>
        <button type="submit">Redeem claim</button>
      </Form>
      <p>
        <Link to="/">Back to workspace</Link>
      </p>
    </main>
  );
}
