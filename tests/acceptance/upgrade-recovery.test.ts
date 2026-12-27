import { describe, expect, test } from 'vitest';
import { runUpgrade } from '../../deploy/scripts/upgrade.js';

describe('upgrade recovery acceptance', () => {
  test('returns to the prior healthy release after a new release becomes unhealthy', async () => {
    let release = 'previous';
    let healthy = true;
    const result = await runUpgrade({
      upgrade: async () => {
        release = 'candidate';
        healthy = false;
      },
      health: async () => ({ ok: healthy }),
      rollback: async () => {
        release = 'previous';
        healthy = true;
      },
    });
    expect(result).toEqual({ status: 'rolled-back', after: 'health' });
    expect(release).toBe('previous');
    expect(healthy).toBe(true);
  });

  test('does not report success when rollback leaves the system unhealthy', async () => {
    let release = 'previous';
    let healthChecks = 0;
    const result = await runUpgrade({
      upgrade: async () => {
        release = 'candidate';
      },
      health: async () => {
        healthChecks += 1;
        return { ok: false };
      },
      rollback: async () => {
        release = 'previous';
      },
    });
    expect(result).toEqual({ status: 'failed', after: 'rollback-health' });
    expect(release).toBe('previous');
    expect(healthChecks).toBe(2);
  });
});
