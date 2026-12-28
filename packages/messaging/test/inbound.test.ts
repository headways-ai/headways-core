import { describe, expect, it } from 'vitest';
import { toAdmittedMessage, validateInboundAcceptance } from '../src/inbound.js';

const proof = {
  proofId: 'proof-1',
  audience: 'slack_messaging',
  binding: 'slack:user-1:T-1:U-1',
  capturedAt: '2026-11-04T00:00:00.000Z',
  expiresAt: '2026-11-05T00:00:00.000Z',
  membershipGeneration: '1',
  policyGeneration: '1',
};

function raw(overrides: Record<string, unknown> = {}) {
  return {
    provider: 'slack',
    appId: 'A-1',
    workspaceId: 'T-1',
    channelId: 'C-1',
    externalMessageId: '1700000000.000100',
    externalThreadId: '1700000000.000100',
    organizationId: 'org-1',
    connectionId: 'conn-1',
    bindingId: 'binding-1',
    bindingVersion: 3,
    admissionGeneration: '7',
    author: { userId: 'user-1', externalUserId: 'U-1' },
    proof,
    text: 'Summarize the incidents',
    receivedAt: '2026-11-04T00:00:01.000Z',
    mentionsApp: true,
    ...overrides,
  };
}

const workflowId = 'slack-in:A-1:T-1:C-1:1700000000.000100';

function validate(
  overrides: Record<string, unknown> = {},
  args: Partial<Parameters<typeof validateInboundAcceptance>[0]> = {},
) {
  return validateInboundAcceptance({
    workflowId,
    workflowName: 'processSlackInbound',
    raw: raw(overrides),
    expectedOrganizationId: 'org-1',
    ...args,
  });
}

describe('inbound acceptance validation', () => {
  it('accepts a well-formed, mentioned, bound Slack turn', () => {
    const result = validate();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.input).toMatchObject({
      provider: 'slack',
      externalMessageId: '1700000000.000100',
      externalThreadId: '1700000000.000100',
      bindingVersion: 3,
      admissionGeneration: '7',
      mentionsApp: true,
    });
  });

  it('rejects a workflow whose name or logical identity disagrees', () => {
    expect(validate({}, { workflowName: 'processTeamsInbound' })).toEqual({
      ok: false,
      reason: 'wrong_workflow_name',
    });
    expect(validate({}, { workflowId: 'slack-in:A-1:T-1:C-1:other' })).toEqual({
      ok: false,
      reason: 'workflow_identity_mismatch',
    });
  });

  it('rejects a different organization than the trusted caller context', () => {
    expect(validate({}, { expectedOrganizationId: 'org-2' })).toEqual({
      ok: false,
      reason: 'organization_mismatch',
    });
  });

  it('rejects bot and app authors so a bot can never drive work', () => {
    expect(validate({ authorIsBot: true })).toEqual({ ok: false, reason: 'author_is_bot' });
    expect(validate({ authorIsApp: true })).toEqual({ ok: false, reason: 'app_author' });
  });

  it('requires the app mention on every turn', () => {
    expect(validate({ mentionsApp: false })).toEqual({ ok: false, reason: 'missing_mention' });
    expect(validate({ mentionsApp: undefined })).toEqual({ ok: false, reason: 'missing_mention' });
  });

  it('rejects empty text and malformed binding data', () => {
    expect(validate({ text: '   ' })).toEqual({ ok: false, reason: 'empty_text' });
    expect(validate({ bindingVersion: 0 })).toEqual({ ok: false, reason: 'invalid_binding' });
    expect(validate({ admissionGeneration: '' })).toEqual({ ok: false, reason: 'invalid_binding' });
    expect(validate({ bindingId: '' })).toEqual({ ok: false, reason: 'invalid_binding' });
  });

  it('requires the provider-specific proof audience and binding prefix', () => {
    expect(validate({ proof: { ...proof, audience: 'teams_messaging' } })).toEqual({
      ok: false,
      reason: 'invalid_proof',
    });
    expect(validate({ proof: { ...proof, binding: 'teams:user-1' } })).toEqual({
      ok: false,
      reason: 'invalid_proof',
    });
    expect(validate({ proof: { ...proof, proofId: '' } })).toEqual({
      ok: false,
      reason: 'invalid_proof',
    });
  });

  it('treats a missing thread id as a new root', () => {
    const result = validate({ externalThreadId: undefined });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.input.externalThreadId).toBe('1700000000.000100');
  });

  it('validates a Teams turn by its own workflow name and proof audience', () => {
    const result = validateInboundAcceptance({
      workflowId: 'teams-in:bot-1:tenant-1:team-1:channel-1:activity-1',
      workflowName: 'processTeamsInbound',
      expectedOrganizationId: 'org-1',
      raw: raw({
        provider: 'teams',
        appId: 'bot-1',
        workspaceId: 'tenant-1',
        teamId: 'team-1',
        channelId: 'channel-1',
        externalMessageId: 'activity-1',
        externalThreadId: 'activity-root',
        proof: {
          ...proof,
          audience: 'teams_messaging',
          binding: 'teams:user-1:tenant-1:oid-1',
        },
      }),
    });
    expect(result.ok).toBe(true);
  });

  it('rejects a non-object or unknown-provider input', () => {
    expect(
      validateInboundAcceptance({
        workflowId,
        workflowName: 'processSlackInbound',
        raw: null,
        expectedOrganizationId: 'org-1',
      }),
    ).toEqual({ ok: false, reason: 'malformed_input' });
    expect(validate({ provider: 'discord' })).toEqual({ ok: false, reason: 'malformed_input' });
  });
});

describe('admitted message mapping', () => {
  it('derives the canonical command from the trusted input', () => {
    const result = validate();
    if (!result.ok) throw new Error('expected acceptance');
    const message = toAdmittedMessage(result.input);
    expect(message.route).toEqual({
      provider: 'slack',
      workspaceId: 'T-1',
      channelId: 'C-1',
      externalThreadId: '1700000000.000100',
      // The sender refuses a route without the captured installation identity.
      appId: 'A-1',
      connectionId: 'conn-1',
      admissionGeneration: '7',
    });
    expect(message.actor.userId).toBe('user-1');
    expect(message.prompt.text).toBe('Summarize the incidents');
    expect(message.actor.proof.proofId).toBe('proof-1');
  });

  it('carries the bot app id into a Teams route', () => {
    const result = validateInboundAcceptance({
      workflowId: 'teams-in:bot-1:tenant-1:team-1:channel-1:activity-1',
      workflowName: 'processTeamsInbound',
      expectedOrganizationId: 'org-1',
      raw: raw({
        provider: 'teams',
        appId: 'bot-1',
        workspaceId: 'tenant-1',
        teamId: 'team-1',
        channelId: 'channel-1',
        externalMessageId: 'activity-1',
        externalThreadId: 'activity-root',
        proof: { ...proof, audience: 'teams_messaging', binding: 'teams:user-1' },
      }),
    });
    if (!result.ok) throw new Error('expected acceptance');
    expect(toAdmittedMessage(result.input).route.botAppId).toBe('bot-1');
  });
});

describe('Slack surface policy', () => {
  it('requires a mention on a Slack channel turn', () => {
    expect(validate({ mentionsApp: false })).toEqual({ ok: false, reason: 'missing_mention' });
  });

  it('admits a Slack DM without a mention against its owner home', () => {
    const dmMessageId = '1700000000.000900';
    const result = validateInboundAcceptance({
      workflowId: `slack-in:A-1:T-1:D-1:${dmMessageId}`,
      workflowName: 'processSlackPersonalInbound',
      expectedOrganizationId: 'org-1',
      raw: raw({
        channelId: 'D-1',
        externalMessageId: dmMessageId,
        externalThreadId: dmMessageId,
        surface: 'personal',
        mentionsApp: false,
        bindingId: '',
        workstreamId: 'ws-home',
        routineId: 'routine-assistant',
      }),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.input.surface).toBe('personal');
    // The worker's target is ignored; admission re-derives it from configuration.
    expect(result.input.personal).toBeNull();
    expect(result.input.bindingId).toBe('');
  });

  it('admits a Slack DM whose target is resolved at admission, not by the worker', () => {
    const result = validateInboundAcceptance({
      workflowId: 'slack-in:A-1:T-1:D-1:1700000000.000901',
      workflowName: 'processSlackPersonalInbound',
      expectedOrganizationId: 'org-1',
      raw: raw({
        channelId: 'D-1',
        externalMessageId: '1700000000.000901',
        surface: 'personal',
        mentionsApp: false,
        bindingId: '',
      }),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.input.personal).toBeNull();
    expect(result.input.surface).toBe('personal');
  });
});

describe('Teams private-surface durable record', () => {
  // The shape the activity receiver actually enqueues: a private conversation
  // has no team, no channel binding and no owner home on the record itself.
  const durable = {
    provider: 'teams',
    appId: 'bot-1',
    workspaceId: 'tenant-1',
    teamId: '',
    channelId: 'a:1-personal',
    externalMessageId: 'activity-1',
    externalThreadId: 'a:1-personal',
    organizationId: 'org-1',
    connectionId: 'conn-1',
    admissionGeneration: '1',
    author: { userId: 'user-1', externalUserId: 'aad-1' },
    proof: {
      proofId: 'proof-1',
      audience: 'teams_messaging',
      binding: 'teams:tenant-1:aad-1',
      capturedAt: '2026-11-04T00:00:00.000Z',
      expiresAt: null,
      membershipGeneration: '1',
      policyGeneration: '1',
    },
    text: 'what changed today?',
    receivedAt: '2026-11-04T00:00:01.000Z',
    mentionsApp: false,
    surface: 'personal',
  };

  const personalWorkflowId = 'teams-in:bot-1:tenant-1::a:1-personal:activity-1';

  it('admits an activity with no team; the target is resolved at admission', () => {
    const result = validateInboundAcceptance({
      workflowId: personalWorkflowId,
      workflowName: 'processTeamsPersonalInbound',
      expectedOrganizationId: 'org-1',
      raw: durable,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.input.teamId).toBe('');
    expect(result.input.personal).toBeNull();
  });

  it('still requires a team on a channel turn', () => {
    const result = validateInboundAcceptance({
      workflowId: 'teams-in:bot-1:tenant-1::C-1:activity-1',
      workflowName: 'processTeamsInbound',
      expectedOrganizationId: 'org-1',
      raw: {
        ...durable,
        channelId: 'C-1',
        externalThreadId: 'C-1',
        surface: 'channel',
        mentionsApp: true,
        bindingId: 'binding-1',
        bindingVersion: 1,
      },
    });
    expect(result).toEqual({ ok: false, reason: 'malformed_input' });
  });
});
