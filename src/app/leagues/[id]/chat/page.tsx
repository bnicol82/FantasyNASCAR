import type { Metadata, Viewport } from "next";
import { Chat } from "@/components/chat/chat";
import { ChatSwitch } from "@/components/chat/chat-link";
import { countUnread, getChat, leagueRoom } from "@/lib/services/chat";
import { hasKlipy } from "@/lib/services/klipy";
import { requireMember } from "@/lib/services/leagues";
import { pushKey } from "@/lib/services/push";
import { teamNames } from "@/lib/services/view";

export const metadata: Metadata = { title: "Chat" };
/** Makes room for the keyboard on Android, so messages stay in view above it. */
export const viewport: Viewport = { interactiveWidget: "resizes-content" };

export default async function ChatPage({ params }: { params: Promise<{ id: string }> }) {
  const { league, team, teams, isCommissioner } = await requireMember((await params).id);
  const [initial, publicKey, unread] = await Promise.all([getChat(leagueRoom(league), 50), pushKey(), countUnread(team)]);
  return (
    <div className="mx-auto max-w-3xl sm:px-4 sm:py-6">
      <div className="flex items-center justify-between gap-4 max-sm:border-b max-sm:border-line max-sm:bg-panel max-sm:p-2 sm:mb-3">
        <h2 className="display text-3xl uppercase max-sm:sr-only">League chat</h2>
        <div className="flex-1 sm:max-w-64"><ChatSwitch leagueId={league.id} open="league" initial={unread} /></div>
      </div>
      <Chat leagueId={league.id} myTeamId={team.id} isCommissioner={isCommissioner} teams={teamNames(teams)} initial={initial} seenBefore={team.chatSeen} gifs={hasKlipy()} alerts={team.chatAlerts} publicKey={publicKey} />
    </div>
  );
}
