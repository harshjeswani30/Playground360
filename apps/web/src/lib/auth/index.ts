import NextAuth, { type DefaultSession, type NextAuthResult } from 'next-auth';
import Google from 'next-auth/providers/google';
import { createId, presenceColorFor } from '@playground/shared';
import { supabase } from '@playground/db';
import { supabaseAdapter } from './supabase-adapter';

/**
 * Authentication (§4).
 *
 * Sessions are database-backed rather than stateless JWTs, because revocation
 * has to be immediate: removing a participant, suspending a member or disabling
 * an account must take effect on the next request, not whenever a token happens
 * to expire. Every request reads the session row, which is also what makes
 * "sign out everywhere" possible.
 *
 * Auth.js handles Google here. Credential sign-in is implemented in
 * `credentials.ts` instead, because the Credentials provider cannot issue a
 * database session — see `session.ts` for the full reasoning.
 */

declare module 'next-auth' {
  interface Session {
    user: {
      id: string;
      color: string;
      emailVerified: Date | null;
    } & DefaultSession['user'];
  }

  interface User {
    color?: string;
    emailVerified?: Date | null;
  }
}

/**
 * Explicitly annotated rather than destructured directly.
 *
 * Under pnpm's isolated node_modules, TypeScript cannot name NextAuth's
 * inferred return types from this path (TS2742). Naming them through
 * `NextAuthResult` keeps the declarations portable without flattening the
 * dependency tree.
 */
const nextAuth = NextAuth({
  adapter: supabaseAdapter(),

  // Read explicitly rather than relying on ambient discovery: the value lives
  // in the repository-root .env, which next.config.ts loads at startup.
  secret: process.env.AUTH_SECRET,

  session: {
    strategy: 'database',
    maxAge: 30 * 24 * 60 * 60,
    updateAge: 24 * 60 * 60,
  },

  pages: {
    signIn: '/sign-in',
    error: '/sign-in',
    verifyRequest: '/verify-email',
    newUser: '/onboarding',
  },

  trustHost: true,

  providers: [
    Google({
      allowDangerousEmailAccountLinking: false,
      profile(profile) {
        const id = createId('user');
        return {
          id,
          name: profile.name ?? profile.email,
          email: profile.email,
          image: profile.picture,
          // Google has already verified the address.
          emailVerified: new Date(),
          color: presenceColorFor(id),
        };
      },
    }),

  ],

  callbacks: {
    async signIn({ user }) {
      // A disabled account must not be able to sign back in through OAuth.
      if (!user.id) return true;
      const { data: record } = await supabase
        .from('users')
        .select('disabledAt, deletedAt')
        .eq('id', user.id)
        .maybeSingle();
      return !record?.disabledAt && !record?.deletedAt;
    },

    async session({ session, user }) {
      if (session.user) {
        session.user.id = user.id;
        session.user.color = (user as { color?: string }).color ?? presenceColorFor(user.id);
        session.user.emailVerified = (user as { emailVerified?: Date | null }).emailVerified ?? null;
      }
      return session;
    },
  },

  events: {
    async signIn({ user }) {
      if (!user.id) return;
      await supabase
        .from('users')
        .update({ lastSeenAt: new Date().toISOString() })
        .eq('id', user.id)
        .then(undefined, () => undefined);
    },

    async createUser({ user }) {
      if (!user.id) return;
      // The adapter does not know about our presence colour, so assign it here.
      await supabase
        .from('users')
        .update({ color: presenceColorFor(user.id) })
        .eq('id', user.id)
        .then(undefined, () => undefined);
    },
  },
});

/**
 * Returns the signed-in user id, or null.
 *
 * Every server action and route handler starts here; a client-supplied user id
 * is never accepted anywhere in the application (§48).
 */
export const handlers: NextAuthResult['handlers'] = nextAuth.handlers;
export const auth: NextAuthResult['auth'] = nextAuth.auth;
export const signIn: NextAuthResult['signIn'] = nextAuth.signIn;
export const signOut: NextAuthResult['signOut'] = nextAuth.signOut;

export async function currentUserId(): Promise<string | null> {
  const session = await auth();
  return session?.user?.id ?? null;
}

export async function requireUserId(): Promise<string> {
  const userId = await currentUserId();
  if (!userId) throw new Error('UNAUTHENTICATED');
  return userId;
}
