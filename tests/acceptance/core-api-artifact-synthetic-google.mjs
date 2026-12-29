import { registerHooks } from 'node:module';

const audience = 'https://core-api.example.test/internal/control-plane/v1';
const token = 'synthetic-core-api-artifact-id-token';
const subject = 'synthetic-core-api-artifact-sender';
const email = 'core-api-artifact-sender@example.test';

export class OAuth2Client {
  async verifyIdToken(input) {
    if (input?.idToken !== token || input?.audience !== audience) {
      throw new Error('synthetic verifier rejected the token');
    }
    return { getPayload: () => ({ sub: subject, email, email_verified: true }) };
  }
}

if (process.env.CORE_API_ARTIFACT_SYNTHETIC_GOOGLE === '1') {
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === 'google-auth-library') {
        return { url: import.meta.url, shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
  });
}
