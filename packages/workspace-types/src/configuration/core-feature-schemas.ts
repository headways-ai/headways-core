import { z } from 'zod';

export const CORE_FEATURE_CONFIGURATION_VERSION = '1.0.0' as const;

export const coreFeatureSchemas = {
  'org-workspace-switcher': {
    key: 'org-workspace-switcher',
    version: CORE_FEATURE_CONFIGURATION_VERSION,
    description: 'Enable the Organization workspace switcher for the selected organization.',
    defaultValue: false,
    schema: z.boolean(),
  },
} as const;

export type CoreFeatureKey = keyof typeof coreFeatureSchemas;
export type CoreFeatureValue = boolean;

export type CoreFeatureConfigurationValidation =
  | {
      ok: true;
      key: CoreFeatureKey;
      version: string;
      value: CoreFeatureValue;
    }
  | {
      ok: false;
      code: 'unknown_feature' | 'invalid_value';
      message: string;
    };

export const CORE_FEATURE_KEYS = Object.keys(coreFeatureSchemas) as CoreFeatureKey[];

export function validateCoreFeatureConfiguration(
  key: string,
  value: unknown,
): CoreFeatureConfigurationValidation {
  if (!(key in coreFeatureSchemas)) {
    return {
      ok: false,
      code: 'unknown_feature',
      message: `unknown core feature ${key}`,
    };
  }
  const feature = coreFeatureSchemas[key as CoreFeatureKey];
  const parsed = feature.schema.safeParse(value);
  if (!parsed.success) {
    return {
      ok: false,
      code: 'invalid_value',
      message: `value does not match the ${feature.version} schema for ${key}`,
    };
  }
  return {
    ok: true,
    key: feature.key,
    version: feature.version,
    value: parsed.data,
  };
}
