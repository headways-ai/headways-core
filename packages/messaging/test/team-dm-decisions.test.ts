import { describe, expect, it } from 'vitest';
import {
  applyRouteAvailability,
  resolveDmRouteSelection,
  routeChangeRequiresNewThread,
  type TeamRoutineMembership,
} from '../src/team-dm-routing.js';

const membership = (
  teamMemberId: string,
  routineId: string | null,
  teamId = `team-${teamMemberId}`,
): TeamRoutineMembership => ({ teamMemberId, teamId, routineId });

describe('resolveDmRouteSelection', () => {
  it('falls back to personal when no team configures a routine', () => {
    expect(
      resolveDmRouteSelection({
        memberships: [membership('a', null), membership('b', null)],
        designatedTeamMemberId: null,
      }),
    ).toEqual({ kind: 'personal' });
    expect(resolveDmRouteSelection({ memberships: [], designatedTeamMemberId: null })).toEqual({
      kind: 'personal',
    });
  });

  it('selects a unanimously configured routine without a designation', () => {
    expect(
      resolveDmRouteSelection({
        memberships: [membership('a', 'r1'), membership('b', 'r1')],
        designatedTeamMemberId: null,
      }),
    ).toEqual({
      kind: 'team',
      teamMemberId: 'a',
      teamId: 'team-a',
      routineId: 'r1',
      designated: false,
    });
  });

  it('conflicts when different configured routines have no valid designation', () => {
    expect(
      resolveDmRouteSelection({
        memberships: [membership('a', 'r1'), membership('b', 'r2')],
        designatedTeamMemberId: null,
      }),
    ).toEqual({ kind: 'conflict', routineIds: ['r1', 'r2'] });
  });

  it('lets a valid designation win over a conflict', () => {
    expect(
      resolveDmRouteSelection({
        memberships: [membership('a', 'r1'), membership('b', 'r2')],
        designatedTeamMemberId: 'b',
      }),
    ).toMatchObject({ kind: 'team', teamMemberId: 'b', routineId: 'r2', designated: true });
  });

  it('ignores a designation whose membership or configured routine is gone', () => {
    expect(
      resolveDmRouteSelection({
        memberships: [membership('a', 'r1')],
        designatedTeamMemberId: 'removed',
      }),
    ).toMatchObject({ kind: 'team', teamMemberId: 'a', designated: false });

    expect(
      resolveDmRouteSelection({
        memberships: [membership('a', 'r1'), membership('b', null)],
        designatedTeamMemberId: 'b',
      }),
    ).toMatchObject({ kind: 'team', teamMemberId: 'a', designated: false });
  });
});

describe('applyRouteAvailability', () => {
  const team = {
    kind: 'team' as const,
    teamMemberId: 'a',
    teamId: 'team-a',
    routineId: 'r1',
    designated: false,
  };

  it('fails closed on an unavailable selected route instead of falling back', () => {
    expect(
      applyRouteAvailability(team, {
        routineUsable: false,
        homeUsable: true,
        installationUsable: true,
      }),
    ).toMatchObject({ kind: 'unavailable', reason: 'routine_unavailable', routineId: 'r1' });
    expect(
      applyRouteAvailability(team, {
        routineUsable: true,
        homeUsable: false,
        installationUsable: true,
      }),
    ).toMatchObject({ kind: 'unavailable', reason: 'home_unavailable' });
    expect(
      applyRouteAvailability(team, {
        routineUsable: true,
        homeUsable: true,
        installationUsable: false,
      }),
    ).toMatchObject({ kind: 'unavailable', reason: 'installation_unavailable' });
  });

  it('keeps a fully available team route and never touches personal/conflict', () => {
    const available = { routineUsable: true, homeUsable: true, installationUsable: true };
    expect(applyRouteAvailability(team, available)).toEqual(team);
    expect(applyRouteAvailability({ kind: 'personal' }, available)).toEqual({ kind: 'personal' });
    expect(
      applyRouteAvailability({ kind: 'conflict', routineIds: ['r1', 'r2'] }, available),
    ).toEqual({ kind: 'conflict', routineIds: ['r1', 'r2'] });
  });
});

describe('routeChangeRequiresNewThread', () => {
  const teamA = {
    kind: 'team' as const,
    teamMemberId: 'a',
    teamId: 'team-a',
    routineId: 'r1',
    designated: false,
  };
  const designatedA = { ...teamA, designated: true };
  const designatedB = { ...teamA, teamMemberId: 'b', teamId: 'team-b', designated: true };

  it('keeps the thread when the routine does not change', () => {
    // Designation set/clear with the same routine.
    expect(routeChangeRequiresNewThread(teamA, designatedA)).toBe(false);
    expect(routeChangeRequiresNewThread(designatedA, teamA)).toBe(false);
    // A change in the undesignated membership set that still resolves to one routine.
    const sameRoutineOtherTeam = { ...teamA, teamMemberId: 'c', teamId: 'team-c' };
    expect(routeChangeRequiresNewThread(teamA, sameRoutineOtherTeam)).toBe(false);
  });

  it('splits on a routine change or a direct switch between designated teams', () => {
    expect(routeChangeRequiresNewThread(teamA, { ...teamA, routineId: 'r2' })).toBe(true);
    expect(routeChangeRequiresNewThread(designatedA, designatedB)).toBe(true);
  });

  it('splits when leaving team routing, including away-and-back', () => {
    expect(routeChangeRequiresNewThread(teamA, { kind: 'personal' })).toBe(true);
    expect(routeChangeRequiresNewThread({ kind: 'personal' }, teamA)).toBe(true);
    expect(
      routeChangeRequiresNewThread(teamA, { kind: 'conflict', routineIds: ['r1', 'r2'] }),
    ).toBe(true);
    expect(
      routeChangeRequiresNewThread({ kind: 'conflict', routineIds: ['r1', 'r2'] }, teamA),
    ).toBe(true);
  });

  it('never splits between two personal or two conflict states', () => {
    expect(routeChangeRequiresNewThread({ kind: 'personal' }, { kind: 'personal' })).toBe(false);
    expect(
      routeChangeRequiresNewThread(
        { kind: 'conflict', routineIds: ['r1', 'r2'] },
        { kind: 'conflict', routineIds: ['r1', 'r3'] },
      ),
    ).toBe(false);
  });
});
