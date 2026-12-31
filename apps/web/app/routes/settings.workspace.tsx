import { Link } from 'react-router';
import type { Route } from './+types/settings.workspace';
import { prisma } from '#server/auth.server.js';
import { requireOrgAdminSession } from '#server/session.server.js';

export async function loader({ request }: Route.LoaderArgs) {
  const session = await requireOrgAdminSession(request);
  const [installation, members] = await Promise.all([
    prisma.installation.findFirst({
      select: {
        mode: true,
      },
    }),
    prisma.orgMember.findMany({
      where: {
        organizationId: session.activeOrganization.id,
        deletedAt: null,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        role: true,
        user: {
          select: {
            email: true,
            name: true,
          },
        },
      },
    }),
  ]);

  return {
    organization: session.activeOrganization,
    deploymentMode: installation?.mode ?? 'self_hosted',
    members,
  };
}

export default function WorkspaceSettingsRoute({ loaderData }: Route.ComponentProps) {
  return (
    <main>
      <h1>Workspace Settings</h1>
      <p>
        Organization: <strong>{loaderData.organization.name}</strong> (
        <code>{loaderData.organization.slug}</code>) · Deployment mode:{' '}
        <code>{loaderData.deploymentMode}</code>
      </p>
      <nav aria-label="Settings navigation">
        <ul>
          <li>
            <Link to="/settings/webhooks">Webhooks</Link>
          </li>
          <li>
            <Link to="/settings/otel">OTel Export</Link>
          </li>
          <li>
            <Link to="/">Back to workspace</Link>
          </li>
        </ul>
      </nav>
      <section>
        <h2>Members ({loaderData.members.length})</h2>
        <ul>
          {loaderData.members.map((member) => (
            <li key={member.id}>
              {member.user.email} ({member.role})
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
