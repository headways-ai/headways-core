/**
 * Team-to-direct-message routing decisions.
 *
 * Pure rules shared by the admin writers (which invalidate a member's active
 * team thread when a change requires a new one) and by message admission (which
 * chooses the thread the next DM lands in). Availability is a live fact, never a
 * configuration change: a configured-but-unavailable route fails closed rather
 * than falling back to personal or to another team.
 */

/** One active team membership and the routine its team configured, if any. */
export type TeamRoutineMembership = {
  teamMemberId: string;
  teamId: string;
  /** The team's configured DM routine; null means the team has no DM route. */
  routineId: string | null;
};

/**
 * The route implied by configuration alone. This is what configuration writers
 * compare before and after a mutation to decide whether the active thread still
 * belongs to the member's current route.
 */
export type DmRouteSelection =
  | { kind: 'personal' }
  | {
      kind: 'team';
      teamMemberId: string;
      teamId: string;
      routineId: string;
      /** True when an admin designation chose this team rather than unanimity. */
      designated: boolean;
    }
  | { kind: 'conflict'; routineIds: string[] };

export type RouteAvailability = {
  routineUsable: boolean;
  homeUsable: boolean;
  installationUsable: boolean;
};

export type DmRoutingDecision =
  | Extract<DmRouteSelection, { kind: 'personal' } | { kind: 'conflict' }>
  | {
      kind: 'team';
      teamMemberId: string;
      teamId: string;
      routineId: string;
      designated: boolean;
    }
  | {
      kind: 'unavailable';
      reason: 'routine_unavailable' | 'home_unavailable' | 'installation_unavailable';
      teamMemberId: string;
      teamId: string;
      routineId: string;
      designated: boolean;
    };

/** Memberships that could contribute a team route, in stable order. */
export function configuredTeamMemberships(
  memberships: readonly TeamRoutineMembership[],
): Array<TeamRoutineMembership & { routineId: string }> {
  return memberships
    .filter(
      (membership): membership is TeamRoutineMembership & { routineId: string } =>
        membership.routineId !== null,
    )
    .sort((a, b) =>
      a.teamMemberId < b.teamMemberId ? -1 : a.teamMemberId > b.teamMemberId ? 1 : 0,
    );
}

/**
 * Resolve configuration into a route.
 *
 * 1. A valid designation (the member still belongs to that team and the team
 *    still configures a routine) always wins.
 * 2. Without one, zero configured teams is the personal route and one distinct
 *    routine — however many teams share it — is that routine.
 * 3. Distinct routines with no valid designation are a conflict: no run starts.
 */
export function resolveDmRouteSelection(input: {
  memberships: readonly TeamRoutineMembership[];
  designatedTeamMemberId: string | null;
}): DmRouteSelection {
  const configured = configuredTeamMemberships(input.memberships);
  if (configured.length === 0) return { kind: 'personal' };

  const designated = input.designatedTeamMemberId
    ? configured.find((membership) => membership.teamMemberId === input.designatedTeamMemberId)
    : undefined;
  if (designated) {
    return {
      kind: 'team',
      teamMemberId: designated.teamMemberId,
      teamId: designated.teamId,
      routineId: designated.routineId,
      designated: true,
    };
  }

  const routineIds = [...new Set(configured.map((membership) => membership.routineId))].sort();
  if (routineIds.length > 1) return { kind: 'conflict', routineIds };

  const first = configured[0]!;
  return {
    kind: 'team',
    teamMemberId: first.teamMemberId,
    teamId: first.teamId,
    routineId: first.routineId,
    designated: false,
  };
}

/** Apply live availability to a selection; a selected team route fails closed. */
export function applyRouteAvailability(
  selection: DmRouteSelection,
  availability: RouteAvailability,
): DmRoutingDecision {
  if (selection.kind !== 'team') return selection;
  const base = {
    teamMemberId: selection.teamMemberId,
    teamId: selection.teamId,
    routineId: selection.routineId,
    designated: selection.designated,
  };
  if (!availability.installationUsable) {
    return { kind: 'unavailable', reason: 'installation_unavailable', ...base };
  }
  if (!availability.routineUsable) {
    return { kind: 'unavailable', reason: 'routine_unavailable', ...base };
  }
  if (!availability.homeUsable) {
    return { kind: 'unavailable', reason: 'home_unavailable', ...base };
  }
  return { kind: 'team', ...base };
}

/**
 * Whether the member's active team thread stops being valid after a change.
 *
 * Kept when the routine does not change (including setting or clearing a
 * designation, and changing which undesignated teams share the routine). Split
 * on a routine change, on a direct switch between two designated teams, and on
 * leaving team routing at all — clearing the pointer means a later return starts
 * a fresh thread even without a message in between.
 */
export function routeChangeRequiresNewThread(
  before: DmRouteSelection,
  after: DmRouteSelection,
): boolean {
  if (before.kind !== 'team' || after.kind !== 'team') {
    return before.kind !== after.kind && (before.kind === 'team' || after.kind === 'team');
  }
  if (before.routineId !== after.routineId) return true;
  if (before.designated && after.designated) {
    return before.teamMemberId !== after.teamMemberId;
  }
  return false;
}
