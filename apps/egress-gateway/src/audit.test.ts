import { afterEach, describe, expect, it, vi } from 'vitest';
import { audit, auditProxyConnect } from './audit.js';

const NOW = new Date('2026-12-30T12:34:56.789Z');

function captureLog() {
  return vi.spyOn(console, 'log').mockImplementation(() => {});
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('audit', () => {
  it('emits an info decision line with optional identifiers in snake_case', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const log = captureLog();
    await audit({
      action: 'agent.run.forward',
      allowed: true,
      orgId: 'org-1',
      runId: 'run-1',
      assignmentId: 'asgn-1',
      connectionId: 'conn-1',
      outboundActionId: 'action-1',
      code: 'OK',
      reason: 'allowed by policy',
    });
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(
      JSON.stringify({
        level: 'info',
        msg: 'egress.decision',
        time: NOW.toISOString(),
        action: 'agent.run.forward',
        allowed: true,
        org_id: 'org-1',
        run_id: 'run-1',
        assignment_id: 'asgn-1',
        connection_id: 'conn-1',
        outbound_action_id: 'action-1',
        code: 'OK',
        reason: 'allowed by policy',
      }),
    );
  });

  it('emits a warn decision line for a denial', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const log = captureLog();
    await audit({
      action: 'agent.run.forward',
      allowed: false,
      code: 'POLICY_DENIED',
      reason: 'host not allowed',
    });
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toEqual({
      level: 'warn',
      msg: 'egress.decision',
      time: NOW.toISOString(),
      action: 'agent.run.forward',
      allowed: false,
      code: 'POLICY_DENIED',
      reason: 'host not allowed',
    });
  });

  it('omits missing or empty optional fields while keeping one parseable JSON line', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const log = captureLog();
    await audit({
      action: 'agent.run.forward',
      allowed: false,
      orgId: null,
      runId: undefined,
      assignmentId: '',
      connectionId: null,
      outboundActionId: undefined,
      code: '',
      reason: '',
    });
    const line = String(log.mock.calls[0]?.[0]);
    expect(line).not.toContain('\n');
    expect(JSON.parse(line)).toEqual({
      level: 'warn',
      msg: 'egress.decision',
      time: NOW.toISOString(),
      action: 'agent.run.forward',
      allowed: false,
    });
  });

  it('returns a resolved promise after emitting the line', async () => {
    captureLog();
    const result = audit({ action: 'noop', allowed: true });
    expect(result).toBeInstanceOf(Promise);
    await expect(result).resolves.toBeUndefined();
  });
});

describe('auditProxyConnect', () => {
  it('emits an allowed tunnel line without optional fields', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const log = captureLog();
    auditProxyConnect({ host: 'api.example.com', port: 443, allowed: true });
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toEqual({
      level: 'info',
      msg: 'egress.proxy_connect',
      time: NOW.toISOString(),
      host: 'api.example.com',
      port: 443,
      allowed: true,
    });
  });

  it('emits a denied tunnel line with reason and sandbox attribution', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const log = captureLog();
    auditProxyConnect({
      host: 'metadata.google.internal',
      port: 80,
      allowed: false,
      reason: 'identity host',
      sandboxId: 'sbx-1',
    });
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toEqual({
      level: 'warn',
      msg: 'egress.proxy_connect',
      time: NOW.toISOString(),
      host: 'metadata.google.internal',
      port: 80,
      allowed: false,
      reason: 'identity host',
      sandbox_id: 'sbx-1',
    });
  });

  it('omits blank reason and sandbox id and returns synchronously', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const log = captureLog();
    const result = auditProxyConnect({
      host: 'cdn.example.com',
      port: 8443,
      allowed: false,
      reason: '',
      sandboxId: '',
    });
    expect(result).toBeUndefined();
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toEqual({
      level: 'warn',
      msg: 'egress.proxy_connect',
      time: NOW.toISOString(),
      host: 'cdn.example.com',
      port: 8443,
      allowed: false,
    });
  });
});
