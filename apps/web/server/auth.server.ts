import { createLocalAuth } from '@headways/auth/local-auth';
import { PrismaClient } from '@headways/db/schema';
import { emailPasswordLoginEnabled, serverEnv } from './env.server.js';

export const prisma = new PrismaClient();

export const auth = createLocalAuth({
  prisma,
  appName: 'Headways',
  baseURL: serverEnv.APP_URL,
  secret: serverEnv.BETTER_AUTH_SECRET,
  emailPasswordLoginEnabled,
});
