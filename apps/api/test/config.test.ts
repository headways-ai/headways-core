import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ControlPlaneApiConfigurationError,
  DEFAULT_CONTROL_PLANE_ORGANIZATION_LIMIT,
  loadControlPlaneApiConfig,
} from '../src/config.js';

const sharedTokenEnv = ['CONTROL_PLANE', 'SERVICE', 'TOKEN'].join('_');
const audience = 'https://core-api.example.test/internal/control-plane/v1';
const subject = 'synthetic-control-plane-provisioner';

describe('control-plane API configuration', () => {
  it('is disabled by default and ignores partial authentication configuration while disabled', () => {
    expect(loadControlPlaneApiConfig({})).toEqual({
      enabled: false,
      organizationLimit: DEFAULT_CONTROL_PLANE_ORGANIZATION_LIMIT,
    });
    expect(
      loadControlPlaneApiConfig({
        CONTROL_PLANE_MANAGEMENT_AUDIENCE: '  ',
        CONTROL_PLANE_WORKLOAD_IDENTITY: '',
        CONTROL_PLANE_SERVICE_ACCOUNT_EMAIL: 'not-an-email',
        [sharedTokenEnv]: 'shared-token-is-not-an-enable-switch',
      }),
    ).toEqual({ enabled: false, organizationLimit: 100 });
    for (const raw of ['TRUE', '1', 'yes', ' false ']) {
      expect(loadControlPlaneApiConfig({ CONTROL_PLANE_API_ENABLED: raw }).enabled).toBe(false);
    }
  });

  it('requires an explicit audience and stable workload subject when enabled', () => {
    const base = {
      CONTROL_PLANE_API_ENABLED: 'true',
      CONTROL_PLANE_MANAGEMENT_AUDIENCE: audience,
      CONTROL_PLANE_WORKLOAD_IDENTITY: subject,
    };
    expect(loadControlPlaneApiConfig(base)).toEqual({
      enabled: true,
      organizationLimit: 100,
      audience,
      sender: { subject },
    });
    expect(() =>
      loadControlPlaneApiConfig({ ...base, CONTROL_PLANE_MANAGEMENT_AUDIENCE: '  ' }),
    ).toThrow(ControlPlaneApiConfigurationError);
    expect(() =>
      loadControlPlaneApiConfig({ ...base, CONTROL_PLANE_WORKLOAD_IDENTITY: '  ' }),
    ).toThrow(ControlPlaneApiConfigurationError);
    expect(() =>
      loadControlPlaneApiConfig({
        CONTROL_PLANE_API_ENABLED: 'true',
        CONTROL_PLANE_MANAGEMENT_AUDIENCE: audience,
        CONTROL_PLANE_SERVICE_ACCOUNT_EMAIL: 'sender@example.test',
      }),
    ).toThrow(ControlPlaneApiConfigurationError);
    expect(() =>
      loadControlPlaneApiConfig({
        CONTROL_PLANE_API_ENABLED: 'true',
        CONTROL_PLANE_WORKLOAD_IDENTITY: subject,
      }),
    ).toThrow(ControlPlaneApiConfigurationError);
    expect(() =>
      loadControlPlaneApiConfig({
        CONTROL_PLANE_API_ENABLED: 'true',
        CONTROL_PLANE_MANAGEMENT_AUDIENCE: audience,
        CONTROL_PLANE_WORKLOAD_IDENTITY: subject,
        [sharedTokenEnv]: 'shared-token-is-not-authority',
      }),
    ).not.toThrow();
  });

  it('normalizes the optional verified email and parses the organization limit', () => {
    expect(
      loadControlPlaneApiConfig({
        CONTROL_PLANE_API_ENABLED: 'true',
        CONTROL_PLANE_MANAGEMENT_AUDIENCE: ` ${audience} `,
        CONTROL_PLANE_WORKLOAD_IDENTITY: ` ${subject} `,
        CONTROL_PLANE_SERVICE_ACCOUNT_EMAIL: ' Sender@Example.Test ',
        CONTROL_PLANE_ORGANIZATION_LIMIT: '7',
      }),
    ).toEqual({
      enabled: true,
      organizationLimit: 7,
      audience,
      sender: { subject, email: 'sender@example.test' },
    });
    for (const raw of ['0', '-1', 'abc', '']) {
      expect(
        loadControlPlaneApiConfig({ CONTROL_PLANE_ORGANIZATION_LIMIT: raw }).organizationLimit,
      ).toBe(DEFAULT_CONTROL_PLANE_ORGANIZATION_LIMIT);
    }
  });

  it('never reads a shared control-plane service token from any API source file', () => {
    const sourceDirectory = new URL('../src/', import.meta.url);
    for (const file of readdirSync(sourceDirectory)) {
      if (!file.endsWith('.ts')) continue;
      expect(readFileSync(new URL(file, sourceDirectory), 'utf8')).not.toContain(sharedTokenEnv);
    }
  });
});
