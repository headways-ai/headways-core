import { randomBytes, randomUUID, scrypt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createLocalAuth,
  isEligibleForLocalSignup,
  type CreateLocalAuthOptions,
} from '../../packages/auth/src/local-auth.js';
import { PrismaClient } from '../../packages/db/src/index.js';

const databaseUrl = process.env.CORE_LOCAL_SIGNIN_URL;
const strictDatabaseRun = process.env.CORE_LOCAL_SIGNIN_ACCEPTANCE === '1';

if (strictDatabaseRun && !databaseUrl) {
  throw new Error('CORE_LOCAL_SIGNIN_URL is required when CORE_LOCAL_SIGNIN_ACCEPTANCE=1');
}

function assertDisposableLocalTarget(value: string): string {
  const url = new URL(value);
  const database = url.pathname.replace(/^\//, '');
  if (
    url.protocol !== 'postgresql:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    !database.startsWith('headways_core_local_signin')
  ) {
    throw new Error(
      'CORE_LOCAL_SIGNIN_URL must name an isolated loopback headways_core_local_signin database',
    );
  }
  return value;
}

const disposableUrl = databaseUrl ? assertDisposableLocalTarget(databaseUrl) : undefined;
const runtimeDescribe = disposableUrl ? describe : describe.skip;

const prismaRoot = new URL('../../packages/db/prisma/', import.meta.url);

function prismaModel(name: string): string {
  const schema = readFileSync(new URL('schema.prisma', prismaRoot), 'utf8');
  const block = schema.match(new RegExp(`^model ${name} \\{[\\s\\S]*?^\\}`, 'm'));
  if (!block) throw new Error(`missing Prisma model ${name}`);
  return block[0];
}

describe('local sign-in boundary over the shipping Core schema', () => {
  it('ships the Better Auth local credential, session, MFA, passkey, and verification tables without hosted models', () => {
    expect(prismaModel('User')).toMatch(/twoFactorEnabled\s+Boolean\s+@default\(false\)/);
    expect(prismaModel('User')).toMatch(/isServiceAccount\s+Boolean\s+@default\(false\)/);
    expect(prismaModel('Account')).toMatch(/password\s+String\?/);
    expect(prismaModel('Session')).toContain('token');
    expect(prismaModel('Session')).toContain('expiresAt');
    expect(prismaModel('Session')).toContain('activeOrganizationId');
    expect(prismaModel('TwoFactor')).toContain('failedVerificationCount');
    expect(prismaModel('TwoFactor')).toContain('lockedUntil');
    expect(prismaModel('Passkey')).toContain('credentialID');
    expect(prismaModel('Verification')).toContain('identifier');
    const schema = readFileSync(new URL('schema.prisma', prismaRoot), 'utf8');
    for (const hosted of [
      'ScimUser',
      'OrganizationDomain',
      'EnterpriseIdentity',
      'SsoProvider',
      'TeamsRegistration',
    ]) {
      expect(schema).not.toMatch(new RegExp(`^model ${hosted} \\{`, 'm'));
    }
  });

  it('composes local auth without importing identity adapter, enterprise, or hosted modules', () => {
    const source = readFileSync(
      new URL('../../packages/auth/src/local-auth.ts', import.meta.url),
      'utf8',
    );
    expect(source).not.toMatch(/from\s+['"][^'"]*identity-adapter/);
    expect(source).not.toMatch(/from\s+['"][^'"]*enterprise/);
    expect(source).not.toMatch(/from\s+['"]\.\/index\.js['"]/);
    expect(source).not.toMatch(/@headways\/enterprise-identity/);
  });
});

const baseURL = 'http://localhost:5173';
const authSecret = 'local-signin-acceptance-secret-0123456789abcdef';
const cookiePrefix = 'headways-local';
const password = 'local-signin-acceptance-password';

function decodeBase32(value: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = value.replace(/=+$/, '').toUpperCase();
  let bits = 0;
  let accumulator = 0;
  const bytes: number[] = [];
  for (const character of clean) {
    const index = alphabet.indexOf(character);
    if (index < 0) throw new Error(`invalid base32 character ${character}`);
    accumulator = (accumulator << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((accumulator >> bits) & 0xff);
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

type LocalAuth = ReturnType<typeof createLocalAuth>;
type MagicLinkRecord = { email: string; url: string; token: string };

runtimeDescribe('local sign-in: real Better Auth composition over the Core Prisma schema', () => {
  let prisma: PrismaClient;
  let magicLinks: MagicLinkRecord[] = [];

  function makeAuth(overrides: Partial<CreateLocalAuthOptions> = {}): LocalAuth {
    return createLocalAuth({
      prisma,
      baseURL,
      secret: authSecret,
      cookiePrefix,
      emailPasswordLoginEnabled: true,
      sendMagicLink: async ({ email, url, token }) => {
        magicLinks.push({ email, url, token });
      },
      ...overrides,
    });
  }

  function http(
    auth: LocalAuth,
    path: string,
    options: { method?: string; body?: unknown; cookie?: string } = {},
  ): Promise<Response> {
    const headers = new Headers({ origin: baseURL });
    if (options.cookie) headers.set('cookie', options.cookie);
    if (options.body !== undefined) headers.set('content-type', 'application/json');
    return auth.handler(
      new Request(`${baseURL}/api/auth${path}`, {
        method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
      }),
    );
  }

  function mergeCookies(previous: string, response: Response): string {
    const jar = new Map<string, string>();
    for (const pair of previous.split(';')) {
      const trimmed = pair.trim();
      if (!trimmed) continue;
      const index = trimmed.indexOf('=');
      jar.set(trimmed.slice(0, index), trimmed.slice(index + 1));
    }
    for (const setCookie of response.headers.getSetCookie()) {
      const [pair = '', ...attributes] = setCookie.split(';');
      const index = pair.indexOf('=');
      const name = pair.slice(0, index);
      const value = pair.slice(index + 1);
      if (attributes.some((attribute) => /^\s*max-age=0\s*$/i.test(attribute)) || value === '') {
        jar.delete(name);
      } else {
        jar.set(name, value);
      }
    }
    return [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  async function getSession(auth: LocalAuth, cookie: string) {
    const response = await http(auth, '/get-session', { method: 'GET', cookie });
    expect(response.status).toBe(200);
    return (await response.json()) as {
      user?: { email: string; emailVerified: boolean };
      session?: { id: string; userId: string };
    } | null;
  }

  async function clean() {
    await prisma.session.deleteMany();
    await prisma.account.deleteMany();
    await prisma.twoFactor.deleteMany();
    await prisma.passkey.deleteMany();
    await prisma.verification.deleteMany();
    await prisma.invitation.deleteMany();
    await prisma.orgMember.deleteMany();
    await prisma.identityDirectorySubject.deleteMany();
    await prisma.identityAdapterAudit.deleteMany();
    await prisma.identityAdapterReplay.deleteMany();
    await prisma.bootstrapClaim.deleteMany();
    await prisma.organization.deleteMany();
    await prisma.installation.deleteMany();
    await prisma.user.deleteMany();
  }

  const SCRYPT = { N: 16384, r: 16, p: 1, dkLen: 64 };

  // Mirrors the pinned dev seed's credential rows, whose hash verifies through signInEmail.
  function hashPassword(value: string): Promise<string> {
    const salt = randomBytes(16).toString('hex');
    return new Promise((resolve, reject) => {
      scrypt(
        value.normalize('NFKC'),
        salt,
        SCRYPT.dkLen,
        { ...SCRYPT, maxmem: 128 * SCRYPT.N * SCRYPT.r * 2 },
        (error, key) => {
          if (error) reject(error);
          else resolve(`${salt}:${key.toString('hex')}`);
        },
      );
    });
  }

  async function seedCredentialUser(email: string, options: { isServiceAccount?: boolean } = {}) {
    const user = await prisma.user.create({
      data: {
        email,
        name: 'Local Sign-in Synthetic',
        emailVerified: true,
        isServiceAccount: options.isServiceAccount ?? false,
      },
    });
    await prisma.account.create({
      data: {
        userId: user.id,
        providerId: 'credential',
        accountId: user.id,
        password: await hashPassword(password),
      },
    });
    return user;
  }

  async function seedOrganization(label: string) {
    const owner = await prisma.user.create({
      data: { email: `owner-${label}-${randomUUID()}@example.test`, name: `${label} owner` },
    });
    const organization = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('headways.organization_provisioning', 'on', true)`;
      return tx.organization.create({
        data: {
          ownerId: owner.id,
          slug: `local-signin-${label}-${randomUUID()}`,
          name: `Local Sign-in ${label}`,
        },
      });
    });
    return { organization, owner };
  }

  async function enrollTotp(auth: LocalAuth, email: string, user: { id: string }) {
    const signIn = await http(auth, '/sign-in/email', { body: { email, password } });
    expect(signIn.status).toBe(200);
    const jar = mergeCookies('', signIn);
    const enable = await http(auth, '/two-factor/enable', {
      body: { password },
      cookie: jar,
    });
    expect(enable.status).toBe(200);
    const enabled = (await enable.json()) as {
      method: string;
      totpURI: string;
      backupCodes: string[];
    };
    expect(enabled.method).toBe('totp');
    const encodedSecret = new URL(enabled.totpURI).searchParams.get('secret');
    expect(encodedSecret).toBeTruthy();
    const totpSecret = decodeBase32(encodedSecret!);
    const pending = await prisma.twoFactor.findFirstOrThrow({ where: { userId: user.id } });
    expect(pending.verified).toBe(false);
    const { code } = (await auth.api.generateTOTP({
      body: { secret: totpSecret },
    })) as { code: string };
    const verify = await http(auth, '/two-factor/verify-totp', {
      body: { code },
      cookie: jar,
    });
    expect(verify.status).toBe(200);
    return {
      backupCodes: enabled.backupCodes,
      totpSecret,
      jar: mergeCookies(jar, verify),
    };
  }

  beforeAll(async () => {
    prisma = new PrismaClient({ datasourceUrl: disposableUrl });
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    magicLinks = [];
    await clean();
    await prisma.installation.create({
      data: {
        mode: 'managed_shared',
        releaseVersion: '0.0.0',
        schemaVersion: '2026.12.0',
        deploymentContractVersion: '1.0.0',
        controlPlaneContractVersion: '1.0.0',
        archiveFormatVersion: '1.0.0',
      },
    });
  });

  afterEach(clean);

  it('signs an ordinary account in with its seeded credential, issues one server-side session, and revokes it on sign-out', async () => {
    const email = 'local-member@example.test';
    const user = await seedCredentialUser(email);
    const auth = makeAuth();

    expect(await prisma.session.count()).toBe(0);
    const response = await http(auth, '/sign-in/email', {
      body: { email: email.toUpperCase(), password },
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { user: { email: string } };
    expect(body.user.email).toBe(email);

    const cookie = mergeCookies('', response);
    expect(cookie).toContain(`${cookiePrefix}.session_token=`);
    const sessions = await prisma.session.findMany({ where: { userId: user.id } });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(await prisma.session.count()).toBe(1);

    const serverSession = await auth.api.getSession({ headers: new Headers({ cookie }) });
    expect(serverSession?.user.email).toBe(email);
    const httpSession = await getSession(auth, cookie);
    expect(httpSession?.user?.email).toBe(email);
    expect(httpSession?.session?.id).toBe(sessions[0]!.id);
    expect(httpSession?.session?.userId).toBe(user.id);

    const signOut = await http(auth, '/sign-out', { body: {}, cookie });
    expect(signOut.status).toBe(200);
    expect(await prisma.session.count()).toBe(0);
    expect(await getSession(auth, cookie)).toBeNull();
  });

  it('denies password sign-in without the explicit operator gate, denies unknown addresses, and refuses public sign-up', async () => {
    const email = 'local-gated@example.test';
    const user = await seedCredentialUser(email);
    const gateOff = makeAuth({ emailPasswordLoginEnabled: false });
    const denied = await http(gateOff, '/sign-in/email', { body: { email, password } });
    expect(denied.status).toBe(403);
    expect((await denied.json()) as { code?: string }).toMatchObject({
      code: 'EMAIL_LOGIN_DISABLED',
    });
    expect(await prisma.session.count()).toBe(0);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).email).toBe(email);

    const auth = makeAuth({ emailPasswordLoginEnabled: true });
    const allowed = await http(auth, '/sign-in/email', { body: { email, password } });
    expect(allowed.status).toBe(200);
    expect(await prisma.session.count()).toBe(1);
    await prisma.session.deleteMany();

    const wrong = await http(auth, '/sign-in/email', {
      body: { email, password: 'not-the-local-password' },
    });
    expect(wrong.status).toBe(401);
    expect((await wrong.json()) as { code?: string }).toMatchObject({
      code: 'INVALID_EMAIL_OR_PASSWORD',
    });
    expect(await prisma.session.count()).toBe(0);

    const unknown = await http(auth, '/sign-in/email', {
      body: { email: 'ordinary-unknown@example.test', password },
    });
    expect(unknown.status).toBe(401);
    expect((await unknown.json()) as { code?: string }).toMatchObject({
      code: 'INVALID_EMAIL_OR_PASSWORD',
    });
    expect(await prisma.user.count({ where: { email: 'ordinary-unknown@example.test' } })).toBe(0);

    const signup = await http(auth, '/sign-up/email', {
      body: { email: 'public-signup@example.test', password, name: 'Public Signup' },
    });
    expect(signup.status).toBe(400);
    expect((await signup.json()) as { code?: string }).toMatchObject({
      code: 'EMAIL_PASSWORD_SIGN_UP_DISABLED',
    });
    expect(await prisma.user.count({ where: { email: 'public-signup@example.test' } })).toBe(0);
    expect(await prisma.account.count()).toBe(1);
    expect(await prisma.session.count()).toBe(0);
  });

  it('sends magic links only for eligible invitations and returning humans, with one public response for suppressed service-account and uninvited addresses', async () => {
    const { organization, owner } = await seedOrganization('invite');
    const invitedEmail = 'local-invited@example.test';
    expect(await isEligibleForLocalSignup(prisma, invitedEmail)).toEqual({ eligible: false });
    const invitation = await prisma.invitation.create({
      data: {
        organizationId: organization.id,
        email: invitedEmail,
        role: 'member',
        tokenHash: randomUUID(),
        expiresAt: new Date(Date.now() + 600_000),
        inviterId: owner.id,
      },
    });
    expect(await isEligibleForLocalSignup(prisma, invitedEmail)).toEqual({
      eligible: true,
      orgId: organization.id,
    });

    const auth = makeAuth();
    const publicResponse = { status: true };

    const uninvitedEmail = 'local-uninvited@example.test';
    const uninvitedSent = await http(auth, '/sign-in/magic-link', {
      body: { email: uninvitedEmail, callbackURL: '/' },
    });
    expect(uninvitedSent.status).toBe(200);
    expect(await uninvitedSent.json()).toEqual(publicResponse);
    expect(magicLinks).toHaveLength(0);
    expect(await prisma.user.count({ where: { email: uninvitedEmail } })).toBe(0);

    const serviceEmail = 'local-service@example.test';
    const serviceAccount = await prisma.user.create({
      data: {
        email: serviceEmail,
        name: 'Local Synthetic Service',
        emailVerified: true,
        isServiceAccount: true,
      },
    });
    await prisma.invitation.create({
      data: {
        organizationId: organization.id,
        email: serviceEmail,
        role: 'member',
        tokenHash: randomUUID(),
        expiresAt: new Date(Date.now() + 600_000),
        inviterId: owner.id,
      },
    });
    const serviceSent = await http(auth, '/sign-in/magic-link', {
      body: { email: serviceEmail, callbackURL: '/' },
    });
    expect(serviceSent.status).toBe(200);
    expect(await serviceSent.json()).toEqual(publicResponse);
    expect(magicLinks).toHaveLength(0);
    expect(await prisma.session.count()).toBe(0);

    const sent = await http(auth, '/sign-in/magic-link', {
      body: { email: invitedEmail, callbackURL: '/' },
    });
    expect(sent.status).toBe(200);
    expect(await sent.json()).toEqual(publicResponse);
    expect(magicLinks).toHaveLength(1);
    expect(magicLinks[0]!.email).toBe(invitedEmail);
    expect(magicLinks[0]!.url.startsWith(`${baseURL}/api/auth/magic-link/verify?`)).toBe(true);

    const verified = await auth.handler(
      new Request(magicLinks[0]!.url, { method: 'GET', headers: { origin: baseURL } }),
    );
    expect(verified.status).toBeGreaterThanOrEqual(300);
    expect(verified.status).toBeLessThan(400);
    const cookie = mergeCookies('', verified);
    const session = await getSession(auth, cookie);
    expect(session?.user?.email).toBe(invitedEmail);
    expect(session?.user?.emailVerified).toBe(true);

    const created = await prisma.user.findUniqueOrThrow({ where: { email: invitedEmail } });
    expect(created.emailVerified).toBe(true);
    expect(await prisma.session.count()).toBe(1);
    expect(
      (await prisma.invitation.findUniqueOrThrow({ where: { id: invitation.id } })).status,
    ).toBe('pending');
    expect(await prisma.orgMember.count({ where: { organizationId: organization.id } })).toBe(0);
    expect(await prisma.account.count()).toBe(0);

    const returning = await http(auth, '/sign-in/magic-link', {
      body: { email: invitedEmail, callbackURL: '/' },
    });
    expect(returning.status).toBe(200);
    expect(await returning.json()).toEqual(publicResponse);
    expect(magicLinks).toHaveLength(2);
    const returningVerified = await auth.handler(
      new Request(magicLinks[1]!.url, { method: 'GET', headers: { origin: baseURL } }),
    );
    expect(returningVerified.status).toBeGreaterThanOrEqual(300);
    expect(returningVerified.status).toBeLessThan(400);
    const returningSession = await getSession(auth, mergeCookies('', returningVerified));
    expect(returningSession?.user?.email).toBe(invitedEmail);
    expect(await prisma.session.count()).toBe(2);
    expect(await prisma.user.count({ where: { email: invitedEmail } })).toBe(1);
    expect(await prisma.session.count({ where: { userId: serviceAccount.id } })).toBe(0);
  });

  it('refuses an uninvited user creation at the invite gate even when email sign-up is explicitly enabled', async () => {
    const auth = makeAuth({ disablePublicSignUp: false });
    const signup = await http(auth, '/sign-up/email', {
      body: { email: 'local-open-uninvited@example.test', password, name: 'Uninvited Signup' },
    });
    expect(signup.status).toBe(400);
    expect((await signup.json()) as { code?: string }).toMatchObject({
      code: 'FAILED_TO_CREATE_USER',
    });
    expect(await prisma.user.count({ where: { email: 'local-open-uninvited@example.test' } })).toBe(
      0,
    );
    expect(await prisma.account.count()).toBe(0);
    expect(await prisma.session.count()).toBe(0);
  });

  it('refuses a real session for a service account with a valid credential or a magic link issued before reclassification', async () => {
    const credentialEmail = 'local-service-credential@example.test';
    const serviceAccount = await seedCredentialUser(credentialEmail, { isServiceAccount: true });
    const auth = makeAuth();
    const denied = await http(auth, '/sign-in/email', {
      body: { email: credentialEmail, password },
    });
    expect(denied.status).toBe(403);
    expect((await denied.json()) as { code?: string }).toMatchObject({
      code: 'SERVICE_ACCOUNT_SIGN_IN_FORBIDDEN',
    });
    expect(await prisma.session.count()).toBe(0);
    expect(await prisma.session.count({ where: { userId: serviceAccount.id } })).toBe(0);

    const reclassifiedEmail = 'local-reclassified@example.test';
    const human = await prisma.user.create({
      data: { email: reclassifiedEmail, name: 'Local Reclassified Human', emailVerified: true },
    });
    const sent = await http(auth, '/sign-in/magic-link', {
      body: { email: reclassifiedEmail, callbackURL: '/' },
    });
    expect(sent.status).toBe(200);
    expect(magicLinks).toHaveLength(1);
    await prisma.user.update({ where: { id: human.id }, data: { isServiceAccount: true } });
    const verified = await auth.handler(
      new Request(magicLinks[0]!.url, { method: 'GET', headers: { origin: baseURL } }),
    );
    expect(verified.status).toBe(403);
    expect((await verified.json()) as { code?: string }).toMatchObject({
      code: 'SERVICE_ACCOUNT_SIGN_IN_FORBIDDEN',
    });
    expect(await prisma.session.count()).toBe(0);
    expect(mergeCookies('', verified)).not.toContain('session_token=');

    const after = await http(auth, '/sign-in/magic-link', {
      body: { email: reclassifiedEmail, callbackURL: '/' },
    });
    expect(after.status).toBe(200);
    expect(await after.json()).toEqual({ status: true });
    expect(magicLinks).toHaveLength(1);
  });

  it('requires the existing TOTP challenge for a two-factor account and issues a session only after the correct code', async () => {
    const email = 'local-mfa@example.test';
    const user = await seedCredentialUser(email);
    const auth = makeAuth();
    const { totpSecret } = await enrollTotp(auth, email, user);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).twoFactorEnabled).toBe(
      true,
    );
    expect((await prisma.twoFactor.findFirstOrThrow({ where: { userId: user.id } })).verified).toBe(
      true,
    );
    await prisma.session.deleteMany();

    const signIn = await http(auth, '/sign-in/email', { body: { email, password } });
    expect(signIn.status).toBe(200);
    const challenge = (await signIn.json()) as {
      twoFactorRedirect?: boolean;
      twoFactorMethods?: string[];
    };
    expect(challenge.twoFactorRedirect).toBe(true);
    expect(challenge.twoFactorMethods).toContain('totp');
    expect(await prisma.session.count()).toBe(0);
    const pendingCookie = mergeCookies('', signIn);
    expect(pendingCookie).toContain('two_factor=');
    expect(await getSession(auth, pendingCookie)).toBeNull();

    const invalidCode = (
      (await auth.api.generateTOTP({ body: { secret: totpSecret } })) as { code: string }
    ).code;
    const wrong = await http(auth, '/two-factor/verify-totp', {
      body: { code: invalidCode === '000000' ? '111111' : '000000' },
      cookie: pendingCookie,
    });
    expect(wrong.status).toBe(401);
    expect((await wrong.json()) as { code?: string }).toMatchObject({ code: 'INVALID_CODE' });
    expect(await prisma.session.count()).toBe(0);

    const { code } = (await auth.api.generateTOTP({ body: { secret: totpSecret } })) as {
      code: string;
    };
    const verified = await http(auth, '/two-factor/verify-totp', {
      body: { code },
      cookie: pendingCookie,
    });
    expect(verified.status).toBe(200);
    const cookie = mergeCookies(pendingCookie, verified);
    expect((await getSession(auth, cookie))?.user?.email).toBe(email);
    const sessions = await prisma.session.findMany({ where: { userId: user.id } });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.userId).toBe(user.id);
  });

  it('redeems an existing backup code exactly once through the two-factor recovery endpoint', async () => {
    const email = 'local-recovery@example.test';
    const user = await seedCredentialUser(email);
    const auth = makeAuth();
    const { backupCodes } = await enrollTotp(auth, email, user);
    expect(backupCodes.length).toBeGreaterThan(0);
    await prisma.session.deleteMany();

    const signIn = await http(auth, '/sign-in/email', { body: { email, password } });
    const challenge = (await signIn.json()) as { twoFactorRedirect?: boolean };
    expect(challenge.twoFactorRedirect).toBe(true);
    const pendingCookie = mergeCookies('', signIn);
    const recovered = await http(auth, '/two-factor/verify-backup-code', {
      body: { code: backupCodes[0] },
      cookie: pendingCookie,
    });
    expect(recovered.status).toBe(200);
    const cookie = mergeCookies(pendingCookie, recovered);
    expect((await getSession(auth, cookie))?.user?.email).toBe(email);
    expect(await prisma.session.count()).toBe(1);

    await prisma.session.deleteMany();
    const secondSignIn = await http(auth, '/sign-in/email', { body: { email, password } });
    const secondChallenge = (await secondSignIn.json()) as { twoFactorRedirect?: boolean };
    expect(secondChallenge.twoFactorRedirect).toBe(true);
    const reuse = await http(auth, '/two-factor/verify-backup-code', {
      body: { code: backupCodes[0] },
      cookie: mergeCookies('', secondSignIn),
    });
    expect(reuse.status).toBe(401);
    expect(await prisma.session.count()).toBe(0);
  });

  it('keeps the pinned password-change hook that revokes every other session', async () => {
    const email = 'local-change-password@example.test';
    const newPassword = 'local-signin-new-password';
    await seedCredentialUser(email);
    const auth = makeAuth();

    const first = await http(auth, '/sign-in/email', { body: { email, password } });
    const firstCookie = mergeCookies('', first);
    const second = await http(auth, '/sign-in/email', { body: { email, password } });
    const secondCookie = mergeCookies('', second);
    expect(await prisma.session.count()).toBe(2);

    const changed = await http(auth, '/change-password', {
      body: { currentPassword: password, newPassword },
      cookie: secondCookie,
    });
    expect(changed.status).toBe(200);
    expect(await prisma.session.count()).toBe(1);
    expect(await getSession(auth, firstCookie)).toBeNull();
    const changedCookie = mergeCookies(secondCookie, changed);
    expect((await getSession(auth, changedCookie))?.user?.email).toBe(email);

    const oldPassword = await http(auth, '/sign-in/email', { body: { email, password } });
    expect(oldPassword.status).toBe(401);
    const newLogin = await http(auth, '/sign-in/email', {
      body: { email, password: newPassword },
    });
    expect(newLogin.status).toBe(200);
  });
});
