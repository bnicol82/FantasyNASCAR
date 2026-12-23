import type { Metadata } from "next";
import { Chat } from "@/components/chat";
import { getMessages, MESSAGE_LIMIT } from "@/lib/services/chat";
import { requireMember } from "@/lib/services/leagues";
import { teamNames } from "@/lib/services/view";

export const metadata: Metadata = { title: "Chat" };

export default async function ChatPage({ params }: { params: Promise<{ id: string }> }) {
  const { league, team, teams, isCommissioner } = await requireMember((await params).id);
  return (
    <div className="mx-auto max-w-3xl px-4 py-6">
      <h2 className="display mb-3 text-3xl uppercase">League chat</h2>
      <Chat leagueId={league.id} myTeamId={team.id} isCommissioner={isCommissioner} teams={teamNames(teams)} initial={await getMessages(league.id, 50)} limit={MESSAGE_LIMIT} />
    </div>
  );
}
