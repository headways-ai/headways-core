import {
  createWebhookEndpoint,
  deleteWebhookEndpoint,
  listWebhookEndpoints,
  rotateWebhookEndpointSecret,
} from '@headways/db';
import { Form, Link } from 'react-router';
import type { Route } from './+types/settings.webhooks';
import { prisma } from '#server/auth.server.js';
import { requireOrgAdminSession } from '#server/session.server.js';

export async function loader({ request }: Route.LoaderArgs) {
  const session = await requireOrgAdminSession(request);
  const endpoints = await listWebhookEndpoints(prisma, session.activeOrganization.id);
  return {
    organizationName: session.activeOrganization.name,
    endpoints,
  };
}

export async function action({ request }: Route.ActionArgs) {
  const session = await requireOrgAdminSession(request);
  const orgId = session.activeOrganization.id;
  const formData = await request.formData();
  const intent = String(formData.get('intent') ?? '');

  if (intent === 'create') {
    const name = String(formData.get('name') ?? '').trim();
    const url = String(formData.get('url') ?? '').trim();
    const eventTypesRaw = String(formData.get('eventTypes') ?? '').trim();
    const eventTypes = eventTypesRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    if (!name || !url || eventTypes.length === 0) {
      return { ok: false as const, error: 'Name, HTTPS URL, and at least one event type are required.' };
    }
    if (!url.startsWith('https://')) {
      return { ok: false as const, error: 'Webhook endpoint URL must use https://.' };
    }

    const created = await createWebhookEndpoint(prisma, {
      orgId,
      name,
      url,
      eventTypes,
    });
    return {
      ok: true as const,
      message: `Created webhook endpoint ${created.name}. Copy the signing secret now; it is shown only once.`,
      oneTimeSecret: created.secret,
    };
  }

  if (intent === 'rotate') {
    const id = String(formData.get('id') ?? '').trim();
    if (!id) return { ok: false as const, error: 'Endpoint ID is required.' };
    const rotated = await rotateWebhookEndpointSecret(prisma, orgId, id);
    return {
      ok: true as const,
      message: 'Signing secret rotated. Copy the new secret now; it is shown only once.',
      oneTimeSecret: rotated.secret,
    };
  }

  if (intent === 'delete') {
    const id = String(formData.get('id') ?? '').trim();
    if (!id) return { ok: false as const, error: 'Endpoint ID is required.' };
    await deleteWebhookEndpoint(prisma, orgId, id);
    return { ok: true as const, message: 'Webhook endpoint deleted.' };
  }

  return { ok: false as const, error: 'Unsupported action.' };
}

export default function WebhookSettingsRoute({ loaderData, actionData }: Route.ComponentProps) {
  return (
    <main>
      <h1>Webhook Endpoints — {loaderData.organizationName}</h1>
      <p>
        <Link to="/settings/workspace">Back to workspace settings</Link>
      </p>
      {actionData?.ok && (
        <div role="status">
          <p>{actionData.message}</p>
          {actionData.oneTimeSecret && (
            <p>
              Signing secret: <code>{actionData.oneTimeSecret}</code>
            </p>
          )}
        </div>
      )}
      {actionData && !actionData.ok && <p role="alert">{actionData.error}</p>}

      <section>
        <h2>Create Webhook Endpoint</h2>
        <Form method="post">
          <input type="hidden" name="intent" value="create" />
          <div>
            <label htmlFor="name">Name</label>
            <input id="name" name="name" type="text" required />
          </div>
          <div>
            <label htmlFor="url">Endpoint URL (https://)</label>
            <input id="url" name="url" type="url" required />
          </div>
          <div>
            <label htmlFor="eventTypes">Event types (comma-separated)</label>
            <input id="eventTypes" name="eventTypes" type="text" required />
          </div>
          <button type="submit">Create endpoint</button>
        </Form>
      </section>

      <section>
        <h2>Configured Endpoints ({loaderData.endpoints.length})</h2>
        <ul>
          {loaderData.endpoints.map((ep) => (
            <li key={ep.id}>
              <strong>{ep.name}</strong> — <code>{ep.url}</code> ({ep.enabled ? 'enabled' : 'disabled'})
              <Form method="post" style={{ display: 'inline', marginLeft: '0.5rem' }}>
                <input type="hidden" name="intent" value="rotate" />
                <input type="hidden" name="id" value={ep.id} />
                <button type="submit">Rotate secret</button>
              </Form>
              <Form method="post" style={{ display: 'inline', marginLeft: '0.5rem' }}>
                <input type="hidden" name="intent" value="delete" />
                <input type="hidden" name="id" value={ep.id} />
                <button type="submit">Delete</button>
              </Form>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
