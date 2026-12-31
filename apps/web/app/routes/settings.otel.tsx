import {
  deleteOtelExportConfig,
  getOtelExportConfig,
  upsertOtelExportConfig,
} from '@headways/db';
import { Form, Link } from 'react-router';
import type { Route } from './+types/settings.otel';
import { prisma } from '#server/auth.server.js';
import { requireOrgAdminSession } from '#server/session.server.js';

export async function loader({ request }: Route.LoaderArgs) {
  const session = await requireOrgAdminSession(request);
  const config = await getOtelExportConfig(prisma, session.activeOrganization.id);
  return {
    organizationName: session.activeOrganization.name,
    config,
  };
}

export async function action({ request }: Route.ActionArgs) {
  const session = await requireOrgAdminSession(request);
  const orgId = session.activeOrganization.id;
  const formData = await request.formData();
  const intent = String(formData.get('intent') ?? '');

  if (intent === 'delete') {
    await deleteOtelExportConfig(prisma, orgId);
    return { ok: true as const, message: 'OTel export configuration deleted.' };
  }

  if (intent === 'upsert') {
    const endpointUrl = String(formData.get('endpointUrl') ?? '').trim();
    const enabled = formData.get('enabled') === 'on';
    const clearHeaders = formData.get('clearHeaders') === 'on';

    if (!endpointUrl || !endpointUrl.startsWith('https://')) {
      return { ok: false as const, error: 'OTel collector endpoint URL must use https://.' };
    }

    await upsertOtelExportConfig(prisma, orgId, {
      endpointUrl,
      enabled,
      ...(clearHeaders ? { headers: null } : {}),
    });
    return { ok: true as const, message: 'OTel export configuration saved.' };
  }

  return { ok: false as const, error: 'Unsupported action.' };
}

export default function OtelSettingsRoute({ loaderData, actionData }: Route.ComponentProps) {
  const { config } = loaderData;
  return (
    <main>
      <h1>OTel Export — {loaderData.organizationName}</h1>
      <p>
        <Link to="/settings/workspace">Back to workspace settings</Link>
      </p>
      {actionData?.ok && <p role="status">{actionData.message}</p>}
      {actionData && !actionData.ok && <p role="alert">{actionData.error}</p>}

      <Form method="post">
        <input type="hidden" name="intent" value="upsert" />
        <div>
          <label htmlFor="endpointUrl">Collector Endpoint URL (https://)</label>
          <input
            id="endpointUrl"
            name="endpointUrl"
            type="url"
            defaultValue={config?.endpointUrl ?? ''}
            required
          />
        </div>
        <div>
          <label>
            <input type="checkbox" name="enabled" defaultChecked={config?.enabled ?? false} />{' '}
            Enable OTel export
          </label>
        </div>
        {config?.hasHeaders && (
          <div>
            <p>Stored header keys: {config.headerKeys.join(', ')} (values are encrypted and never displayed)</p>
            <label>
              <input type="checkbox" name="clearHeaders" /> Clear stored headers
            </label>
          </div>
        )}
        <button type="submit">Save configuration</button>
      </Form>

      {config && (
        <Form method="post" style={{ marginTop: '1rem' }}>
          <input type="hidden" name="intent" value="delete" />
          <button type="submit">Delete configuration</button>
        </Form>
      )}
    </main>
  );
}
