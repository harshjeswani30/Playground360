import { randomUUID } from 'node:crypto';
import type {
  Adapter,
  AdapterAccount,
  AdapterSession,
  AdapterUser,
  VerificationToken,
} from 'next-auth/adapters';
import { createId, presenceColorFor } from '@playground/shared';
import { supabase } from '@playground/db';

/**
 * Auth.js adapter backed by supabase-js.
 *
 * Replaces `@auth/prisma-adapter`. Auth.js runs on a *database* session
 * strategy (see `session.ts` for why), which means `auth()` on every request
 * calls `getSessionAndUser` here — so this adapter is on the hot path, not just
 * the OAuth flow.
 *
 * Two schema details it has to bridge:
 *
 *   • our `users.image` column is named `avatar_url` (Auth.js expects `image`),
 *     so every read/write maps between them;
 *   • PostgREST returns timestamps as ISO strings, but Auth.js expects real
 *     `Date` objects for `emailVerified` and session `expires`, so they are
 *     parsed on the way out.
 *
 * The service key bypasses RLS, which is what lets these system-level writes
 * (creating users/sessions) happen while the tables stay deny-all to everyone
 * else.
 */

interface UserRow {
  id: string;
  email: string;
  emailVerified: string | null;
  name: string | null;
  avatar_url: string | null;
  color: string | null;
}

const USER_COLUMNS = 'id, email, emailVerified, name, avatar_url, color';

function rowToUser(row: UserRow): AdapterUser {
  return {
    id: row.id,
    email: row.email,
    emailVerified: row.emailVerified ? new Date(row.emailVerified) : null,
    name: row.name ?? undefined,
    image: row.avatar_url ?? undefined,
    // Non-standard field the app reads off the session.
    color: row.color ?? undefined,
  } as AdapterUser;
}

export function supabaseAdapter(): Adapter {
  return {
    async createUser(user) {
      const id = (user as { id?: string }).id || createId('user');
      const { data, error } = await supabase
        .from('users')
        .insert({
          id,
          email: user.email,
          emailVerified: user.emailVerified ? new Date(user.emailVerified).toISOString() : null,
          name: user.name ?? user.email,
          avatar_url: user.image ?? null,
          color: (user as { color?: string }).color ?? presenceColorFor(id),
        })
        .select(USER_COLUMNS)
        .single();

      if (error) throw error;
      return rowToUser(data as UserRow);
    },

    async getUser(id) {
      const { data, error } = await supabase
        .from('users')
        .select(USER_COLUMNS)
        .eq('id', id)
        .is('deletedAt', null)
        .maybeSingle();
      if (error) throw error;
      return data ? rowToUser(data as UserRow) : null;
    },

    async getUserByEmail(email) {
      const { data, error } = await supabase
        .from('users')
        .select(USER_COLUMNS)
        .eq('email', email)
        .is('deletedAt', null)
        .maybeSingle();
      if (error) throw error;
      return data ? rowToUser(data as UserRow) : null;
    },

    async getUserByAccount({ provider, providerAccountId }) {
      const { data: account, error } = await supabase
        .from('accounts')
        .select('userId')
        .eq('provider', provider)
        .eq('providerAccountId', providerAccountId)
        .maybeSingle();
      if (error) throw error;
      if (!account) return null;

      const { data: user, error: userError } = await supabase
        .from('users')
        .select(USER_COLUMNS)
        .eq('id', account.userId as string)
        .is('deletedAt', null)
        .maybeSingle();
      if (userError) throw userError;
      return user ? rowToUser(user as UserRow) : null;
    },

    async updateUser(user) {
      const patch: Record<string, unknown> = {};
      if (user.email !== undefined) patch.email = user.email;
      if (user.name !== undefined) patch.name = user.name;
      if (user.image !== undefined) patch.avatar_url = user.image;
      if (user.emailVerified !== undefined) {
        patch.emailVerified = user.emailVerified
          ? new Date(user.emailVerified).toISOString()
          : null;
      }

      const { data, error } = await supabase
        .from('users')
        .update(patch)
        .eq('id', user.id)
        .select(USER_COLUMNS)
        .single();
      if (error) throw error;
      return rowToUser(data as UserRow);
    },

    async deleteUser(userId) {
      // Soft delete, consistent with the rest of the app.
      await supabase.from('users').update({ deletedAt: new Date().toISOString() }).eq('id', userId);
    },

    async linkAccount(account) {
      // Our accounts table stores only the identity link, not the provider
      // tokens — this app never calls a provider API on the user's behalf.
      const { error } = await supabase.from('accounts').insert({
        id: randomUUID(),
        userId: account.userId,
        type: account.type,
        provider: account.provider,
        providerAccountId: account.providerAccountId,
        scope: account.scope ?? null,
      });
      if (error) throw error;
      return account as AdapterAccount;
    },

    async unlinkAccount({ provider, providerAccountId }) {
      await supabase
        .from('accounts')
        .delete()
        .eq('provider', provider)
        .eq('providerAccountId', providerAccountId);
    },

    async createSession(session) {
      const { data, error } = await supabase
        .from('sessions')
        .insert({
          id: createId('session'),
          sessionToken: session.sessionToken,
          userId: session.userId,
          expires: new Date(session.expires).toISOString(),
        })
        .select('sessionToken, userId, expires')
        .single();
      if (error) throw error;
      return {
        sessionToken: data.sessionToken as string,
        userId: data.userId as string,
        expires: new Date(data.expires as string),
      };
    },

    async getSessionAndUser(sessionToken) {
      const { data: session, error } = await supabase
        .from('sessions')
        .select('sessionToken, userId, expires')
        .eq('sessionToken', sessionToken)
        .maybeSingle();
      if (error) throw error;
      if (!session) return null;

      const { data: user, error: userError } = await supabase
        .from('users')
        .select(USER_COLUMNS)
        .eq('id', session.userId as string)
        .is('deletedAt', null)
        .maybeSingle();
      if (userError) throw userError;
      if (!user) return null;

      return {
        session: {
          sessionToken: session.sessionToken as string,
          userId: session.userId as string,
          expires: new Date(session.expires as string),
        } satisfies AdapterSession,
        user: rowToUser(user as UserRow),
      };
    },

    async updateSession(session) {
      const patch: Record<string, unknown> = {};
      if (session.expires) patch.expires = new Date(session.expires).toISOString();
      if (session.userId) patch.userId = session.userId;

      const { data, error } = await supabase
        .from('sessions')
        .update(patch)
        .eq('sessionToken', session.sessionToken)
        .select('sessionToken, userId, expires')
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return {
        sessionToken: data.sessionToken as string,
        userId: data.userId as string,
        expires: new Date(data.expires as string),
      };
    },

    async deleteSession(sessionToken) {
      await supabase.from('sessions').delete().eq('sessionToken', sessionToken);
    },

    async createVerificationToken(token) {
      const { error } = await supabase.from('verification_tokens').insert({
        identifier: token.identifier,
        token: token.token,
        expires: new Date(token.expires).toISOString(),
      });
      if (error) throw error;
      return token;
    },

    async useVerificationToken({ identifier, token }) {
      // Consume atomically-ish: read then delete. A verification token is
      // single-use, so a delete that returns the row is the intent.
      const { data, error } = await supabase
        .from('verification_tokens')
        .delete()
        .eq('identifier', identifier)
        .eq('token', token)
        .select('identifier, token, expires')
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return {
        identifier: data.identifier as string,
        token: data.token as string,
        expires: new Date(data.expires as string),
      } satisfies VerificationToken;
    },
  };
}
