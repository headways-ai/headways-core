// Delivery rules for a private-conversation turn. These are the provider-neutral
// guarantees the team-DM path relies on: one canonical operation per provider
// message, authorship kept distinguishable, part order preserved, and an
// uncertain send never retried blindly.
import { describe, expect, it } from 'vitest';
import { externalMessageKey } from '../src/acceptance.js';
import { inboundWorkflowId, type AdmittedMessage } from '../src/contracts.js';
import { decideSendStart, summarizeDeliveries, type DeliveryRow } from '../src/delivery.js';
import { projectMessage } from '../src/projection.js';

function message(overrides: Partial<AdmittedMessage> = {}): AdmittedMessage {
  const base: AdmittedMessage = {
    organizationId: 'org-1',
    provider: 'slack',
    connectionId: 'conn-1',
    bindingId: '',
    bindingVersion: 1,
    admissionGeneration: '1',
    route: {
      provider: 'slack',
      workspaceId: 'T-1',
      channelId: 'D-1',
      externalThreadId: '100.1',
    },
    externalMessageId: '100.1',
    actor: {
      organizationId: 'org-1',
      userId: 'user-1',
      proof: {
        proofId: 'p-1',
        audience: 'slack_messaging',
        binding: 'slack:user-1:T-1:U-1',
        capturedAt: new Date(0).toISOString(),
        expiresAt: null,
        membershipGeneration: '1',
        policyGeneration: '1',
      },
    },
    prompt: { text: 'hello', receivedAt: new Date(0).toISOString() },
    receivedAt: new Date(0).toISOString(),
  };
  return { ...base, ...overrides };
}

function delivery(overrides: Partial<DeliveryRow & { updatedAt: Date }> = {}) {
  return {
    id: 'd-1',
    status: 'pending' as const,
    partIndex: 0,
    partCount: 1,
    providerMessageId: null,
    sendStartedAt: null,
    errorReason: null,
    provider: 'slack' as const,
    route: {},
    messageId: 'm-1',
    noticeKind: null,
    updatedAt: new Date(0),
    ...overrides,
  };
}

describe('private-conversation operation identity', () => {
  it('keys one canonical operation per provider workspace, conversation and message', () => {
    expect(externalMessageKey(message())).toBe('slack:T-1:D-1:100.1');
    // A distinct conversation or provider is a distinct operation.
    expect(
      externalMessageKey(message({ route: { ...message().route, channelId: 'D-2' } })),
    ).not.toBe(externalMessageKey(message()));
    expect(externalMessageKey(message({ provider: 'teams' }))).not.toBe(
      externalMessageKey(message()),
    );
  });

  it('includes the installation in the workflow identity, unlike the canonical key', () => {
    const base = {
      provider: 'slack' as const,
      appId: 'A-1',
      workspaceId: 'T-1',
      channelId: 'D-1',
      externalMessageId: '100.1',
    };
    expect(inboundWorkflowId(base)).not.toBe(inboundWorkflowId({ ...base, appId: 'A-2' }));
    // The canonical key omits the installation for replay compatibility; the
    // database replay guard is what rejects a cross-installation collision.
    expect(externalMessageKey(message())).toBe(
      externalMessageKey(message({ connectionId: 'conn-2' })),
    );
  });
});

describe('authorship and delivery state', () => {
  it('keeps human and assistant authorship distinguishable', () => {
    const human = projectMessage({
      author: { kind: 'human', userId: 'u-1', displayName: 'Ada' },
      body: { text: 'hi' },
    });
    const assistant = projectMessage({ author: { kind: 'assistant' }, body: { text: 'hello' } });
    expect(human[0]?.text).toContain('Ada');
    expect(assistant[0]?.text).not.toContain('Ada');
    expect(assistant[0]?.text).toContain('hello');
  });

  it('summarizes parts in order and lets an uncertain part dominate', () => {
    const summary = summarizeDeliveries([
      delivery({ partIndex: 1, partCount: 2, status: 'failed', errorReason: 'provider_error' }),
      delivery({ partIndex: 0, partCount: 2, status: 'sent', providerMessageId: 'ts-1' }),
    ]);
    expect(summary).toMatchObject({
      status: 'failed',
      sentParts: 1,
      totalParts: 2,
      reason: 'provider_error',
    });
  });

  it('never restarts an uncertain or already-failed send', () => {
    expect(decideSendStart(delivery({ status: 'unknown' }))).toMatchObject({
      action: 'skip',
      reason: 'already_unknown',
    });
    expect(decideSendStart(delivery({ status: 'failed' }))).toMatchObject({
      action: 'skip',
      reason: 'already_failed',
    });
    expect(decideSendStart(delivery({ status: 'sending', providerMessageId: null }))).toMatchObject(
      { action: 'unknown', reason: 'interrupted_send' },
    );
  });
});
