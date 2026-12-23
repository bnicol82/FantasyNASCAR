import type { ReactNode } from "react";
import { PrivateShell } from "@/components/chat/conversations";
import { countUnread, getConversations } from "@/lib/services/chat";
import { requireMember } from "@/lib/services/leagues";
import { teamNames } from "@/lib/services/view";

export default async function PrivateLayout({ children, params }: { children: ReactNode; params: Promise<{ id: string }> }) {
  const { league, team, teams } = await requireMember((await params).id);
  const [conversations, unread] = await Promise.all([getConversations(league, team.id), countUnread(team)]);
  return <PrivateShell leagueId={league.id} conversations={conversations} teams={teamNames(teams)} unread={unread}>{children}</PrivateShell>;
}
