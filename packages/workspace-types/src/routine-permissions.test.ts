import { describe, expect, it } from 'vitest';
import {
  connectorPermissionLabel,
  executionModeDescription,
  executionModePermission,
  executionModeRequiresApproval,
} from './routine-permissions.js';

describe('executionModePermission', () => {
  it('maps each uniform mode to the level every connector inherits', () => {
    expect(executionModePermission('autonomous')).toBe('always_allowed');
    expect(executionModePermission('ask_per_change')).toBe('requires_approval');
    expect(executionModePermission('read_only')).toBe('read_only');
  });

  it('has no uniform level for per_connector, so the stored level applies', () => {
    expect(executionModePermission('per_connector')).toBeNull();
  });

  it('fails closed for an unrecognised mode', () => {
    expect(executionModePermission('legacy_mode')).toBe('requires_approval');
    expect(executionModePermission('auto')).toBe('requires_approval');
  });
});

describe('connectorPermissionLabel', () => {
  it('renders the level the run will use, not the stored one', () => {
    expect(connectorPermissionLabel('autonomous', 'requires_approval')).toBe('Always allowed');
    expect(connectorPermissionLabel('per_connector', 'requires_approval')).toBe(
      'Requires approval',
    );
  });

  it('passes an unknown stored value through unchanged', () => {
    expect(connectorPermissionLabel('per_connector', 'legacy_level')).toBe('legacy_level');
  });
});

describe('executionModeDescription', () => {
  it('joins the label and the summary into one sentence pair', () => {
    expect(executionModeDescription('autonomous')).toBe(
      'Autonomous. Every connector writes without approval',
    );
  });

  it('swaps the editor-only "below" copy for read-only wording', () => {
    expect(executionModeDescription('per_connector')).toBe(
      'Per connector. Each connector has its own approval level',
    );
  });

  it('leaves no trailing punctuation when the mode is unknown', () => {
    expect(executionModeDescription('legacy_mode')).toBe('legacy_mode');
  });
});

describe('executionModeRequiresApproval', () => {
  it('is permissive only for autonomous', () => {
    expect(executionModeRequiresApproval('autonomous')).toBe(false);
    expect(executionModeRequiresApproval('ask_per_change')).toBe(true);
    expect(executionModeRequiresApproval('read_only')).toBe(true);
  });

  it('follows the strictest granted connector in per_connector mode', () => {
    expect(
      executionModeRequiresApproval('per_connector', [{ permission: 'requires_approval' }]),
    ).toBe(true);
    expect(
      executionModeRequiresApproval('per_connector', [
        { permission: 'always_allowed' },
        { permission: 'always_allowed' },
      ]),
    ).toBe(false);
    expect(executionModeRequiresApproval('per_connector', [])).toBe(true);
  });

  it('fails closed for an unrecognised mode', () => {
    expect(executionModeRequiresApproval('legacy_mode')).toBe(true);
  });
});
