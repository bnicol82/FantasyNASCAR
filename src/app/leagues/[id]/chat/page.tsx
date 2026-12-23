import type { Metadata, Viewport } from "next";
import { Chat } from "@/components/chat/chat";
import { getChat } from "@/lib/services/chat";
import { hasKlipy } from "@/lib/services/klipy";
import { requireMember } from "@/lib/services/leagues";
import { pushKey } from "@/lib/services/push";
import { teamNames } from "@/lib/services/view";

export const metadata: Metadata = { title: "Chat" };
/** Makes room for the keyboard on Android, so messages stay in view above it. */
export const viewport: Viewport = { interactiveWidget: "resizes-content" };

export default async function ChatPage({ params }: { params: Promise<{ id: string }> }) {
  const { league, team, teams, isCommissioner } = await requireMember((await params).id);
  const [initial, publicKey] = await Promise.all([getChat(league.id, 50), pushKey()]);
  return (
    <div className="mx-auto max-w-3xl sm:px-4 sm:py-6">
      <h2 className="display mb-3 text-3xl uppercase max-sm:sr-only">League chat</h2>
      <Chat leagueId={league.id} myTeamId={team.id} isCommissioner={isCommissioner} teams={teamNames(teams)} initial={initial} seenBefore={team.chatSeen} gifs={hasKlipy()} alerts={team.chatAlerts} publicKey={publicKey} />
    </div>
  );
}
