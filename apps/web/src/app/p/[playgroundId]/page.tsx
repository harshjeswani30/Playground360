import { notFound, redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { currentUserId } from '@/lib/auth';
import { getPlaygroundAccess, supabase } from '@playground/db';
import { DEFAULT_PLAYGROUND_SETTINGS, type PlaygroundRole, type PlaygroundSettings } from '@playground/shared';
import { PlaygroundShell } from '@/components/playground/playground-shell';

export const metadata: Metadata = { title: 'Playground' };

/**
 * The playground route.
 *
 * Resolves access server-side and hands the client shell a minimal, already
 * authorised bootstrap. A non-member gets 404 rather than 403 so a private
 * playground's existence is not confirmable by probing (§7, §49).
 */
export default async function PlaygroundPage({
  params,
}: {
  params: Promise<{ playgroundId: string }>;
}) {
  const { playgroundId } = await params;
  const userId = await currentUserId();
  if (!userId) redirect(`/sign-in?redirectTo=/p/${playgroundId}`);

  let context;
  try {
    context = await getPlaygroundAccess(userId, playgroundId);
  } catch {
    notFound();
  }

  if (!context.access.isMember) notFound();

  // Viewer profile + room roster. `getPlaygroundAccess` already established
  // membership, so these reads are plain fetches — no further checks needed.
  const { data: user } = await supabase
    .from('users')
    .select('id, name, avatar_url, color')
    .eq('id', userId)
    .maybeSingle();

  const { data: memberRows } = await supabase
    .from('playground_members')
    .select('role, userId')
    .eq('playgroundId', playgroundId)
    .is('suspendedAt', null);

  // One users read for the whole roster rather than one per member: the roster
  // is small, but a room of N people should not cost N+1 round-trips.
  const memberUserIds = (memberRows ?? []).map((row) => row.userId as string);
  const { data: userRows } = await supabase
    .from('users')
    .select('id, name, avatar_url, color')
    .in('id', memberUserIds.length > 0 ? memberUserIds : ['__none__']);

  const usersById = new Map((userRows ?? []).map((row) => [row.id as string, row]));

  if (!user) notFound();

  const settings: PlaygroundSettings = {
    ...DEFAULT_PLAYGROUND_SETTINGS,
    ...((context.playground.settings ?? {}) as Partial<PlaygroundSettings>),
  };

  const members = (memberRows ?? [])
    .map((member) => {
      const u = usersById.get(member.userId as string);
      if (!u) return null;
      return {
        id: u.id as string,
        name: u.name as string,
        image: (u.avatar_url as string | null) ?? null,
        color: u.color as string,
        role: member.role as PlaygroundRole,
      };
    })
    .filter((m): m is NonNullable<typeof m> => m !== null);

  return (
    <PlaygroundShell
      playground={{
        id: context.playground.id,
        name: context.playground.name,
        kind: context.playground.kind,
        workspaceId: context.playground.workspaceId,
        archived: context.playground.archivedAt !== null,
        aiSupervisionEnabled: context.playground.aiSupervisionEnabled,
        showSupervisionNotice: settings.showSupervisionNotice,
      }}
      settings={settings}
      viewer={{
        id: user.id as string,
        name: user.name as string,
        image: (user.avatar_url as string | null) ?? null,
        color: user.color as string,
        role: context.access.role ?? 'VIEWER',
      }}
      members={members}
      initialCapabilities={[...context.access.capabilities]}
    />
  );
}
